import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, explain, type Channel, type Message } from './api'

const pageSize = 100
export type History = {
  messages: Message[]
  through: number
  earlier: boolean
}

export function initialHistory(messages: Message[]): History {
  return {
    messages,
    through: messages.at(-1)?.seq ?? 0,
    earlier: messages.length === pageSize && messages[0].seq > 1,
  }
}

// A POST or a socket event may overtake the response for an earlier range.
// Only advance the recovery cursor across consecutive sequence numbers.
export function merge(
  history: History,
  channel: string,
  incoming: Message[],
  older = false,
): History {
  // REST pages usually extend one end without overlapping any events.
  // Only an explicit before_seq request may move the pagination boundary.
  const first = history.messages[0]?.seq
  const start = older ? first - incoming.length : history.through + 1
  if (
    incoming.length &&
    (older || (history.messages.at(-1)?.seq ?? 0) === history.through) &&
    incoming.every(
      (item, i) => item.channel_id === channel && item.seq === start + i,
    )
  ) {
    return older
      ? {
          messages: [...incoming, ...history.messages],
          through: history.through,
          earlier: incoming.length === pageSize && start > 1,
        }
      : {
          ...history,
          messages: [...history.messages, ...incoming],
          through: history.through + incoming.length,
        }
  }
  const bySeq = new Map(history.messages.map((m) => [m.seq, m]))
  let changed = false
  const updates = new Map<string, Message>()
  for (const message of incoming) {
    if (message.channel_id !== channel) continue
    const old = bySeq.get(message.seq)
    if ((message.revision ?? 0) > 1) updates.set(message.id, message)
    if (!old && !older && message.seq <= history.through) continue
    if (!old || (message.revision ?? 0) > (old.revision ?? 0)) {
      bySeq.set(message.seq, message)
      changed = true
    } else if (
      message.quote &&
      message.quote.revision > (old.quote?.revision ?? 0) &&
      !old.deleted
    ) {
      bySeq.set(message.seq, { ...old, quote: message.quote })
      changed = true
    }
  }
  // An edit can affect replies even when the quoted message predates the loaded page.
  if (updates.size)
    for (const m of bySeq.values()) {
      const source = m.reply_to && updates.get(m.reply_to)
      if (source && source.revision! > (m.quote?.revision ?? 0)) {
        bySeq.set(m.seq, {
          ...m,
          quote: {
            author_id: source.author_id,
            text: Array.from(source.text || source.file_name || '')
              .slice(0, 160)
              .join(''),
            deleted: source.deleted,
            revision: source.revision!,
          },
        })
        changed = true
      }
    }
  if (!changed && !older) return history
  let through = history.through
  while (bySeq.has(through + 1)) through++
  const messages = [...bySeq.values()].sort((a, b) => a.seq - b.seq)
  const earlier = older
    ? incoming.length === pageSize && messages[0]?.seq > 1
    : history.earlier
  return { messages, through, earlier }
}

type Status =
  'connecting' | 'syncing' | 'live' | 'retrying' | 'offline' | 'denied'
export type ChannelOnline = { id: string; count: number }
type EventData = {
  online?: number
  type: string
  channel_id?: string
  message?: Message
  error?: string
}

export function useHistory(
  userId: string,
  channel: Channel,
  endSession: () => void,
  onOnline: (value: ChannelOnline | undefined) => void,
) {
  const { id, space_id } = channel
  const client = useQueryClient()
  const key = useMemo(
    () => [userId, space_id, id, 'messages'],
    [userId, space_id, id],
  )
  const path = 'channels/' + id + '/messages'
  const [status, setStatus] = useState<Status>('connecting')
  const denied = status === 'denied'
  const initial = useQuery({
    enabled: !denied,
    queryKey: key,
    // A focus refetch of the latest page would discard previously loaded history.
    staleTime: Infinity,
    queryFn: async ({ signal }) =>
      initialHistory(await api<Message[]>(path, undefined, 'GET', signal)),
  })
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const previous = useRef<AbortController | null>(null)
  const [attempt, setAttempt] = useState(0)
  const receive = useCallback(
    (message: Message) => {
      if (message.revision && message.revision > 1)
        void client.invalidateQueries({ queryKey: [userId, id, 'filtered'] })
      client.setQueryData<History>(
        key,
        (old) => old && merge(old, id, [message]),
      )
    },
    [client, key, id, userId],
  )
  useEffect(() => {
    if (!initial.isSuccess || denied) return
    let stopped = false
    let failures = 0
    let retry: number | undefined
    let deadline: number | undefined
    let socket: WebSocket | undefined
    let controller: AbortController | undefined
    function disconnect() {
      onOnline(undefined)
      window.clearTimeout(retry)
      window.clearTimeout(deadline)
      controller?.abort()
      if (socket) {
        socket.onopen =
          socket.onmessage =
          socket.onclose =
          socket.onerror =
            null
        socket.close()
        socket = undefined
      }
    }
    function reconnect() {
      disconnect()
      if (stopped) return
      if (!navigator.onLine) {
        setStatus('offline')
        return
      }
      setStatus('retrying')
      retry = window.setTimeout(connect, Math.min(15000, 500 * 2 ** failures++))
    }
    function connect() {
      disconnect()
      if (stopped) return
      if (!navigator.onLine) {
        setStatus('offline')
        return
      }
      if (!failures) setStatus('connecting')
      const url = new URL('/v1/events', window.location.href)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const ws = new WebSocket(url)
      socket = ws
      controller = new AbortController()
      const { signal } = controller
      let subscribed = false
      let syncing = false
      const read = () => client.getQueryData<History>(key)
      function deny() {
        disconnect()
        setStatus('denied')
      }
      async function sync(refresh = false) {
        if (syncing || signal.aborted) return
        syncing = true
        setStatus('syncing')
        try {
          const first = read()?.messages[0]
          if (refresh && first?.revision) {
            let after = first.seq - 1
            const through = read()?.through ?? 0
            while (after < through) {
              const changes = await api<Message[]>(
                path + '?after_seq=' + after + '&changes=1',
                undefined,
                'GET',
                AbortSignal.any([signal, AbortSignal.timeout(15000)]),
              )
              if (signal.aborted) return
              if (changes.length)
                client.setQueryData<History>(
                  key,
                  (old) => old && merge(old, id, changes),
                )
              if (changes.length < pageSize || changes.at(-1)!.seq <= after)
                break
              after = changes.at(-1)!.seq
            }
          }
          for (;;) {
            const cursor = read()?.through ?? 0
            const batch = await api<Message[]>(
              path + '?after_seq=' + cursor,
              undefined,
              'GET',
              AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            )
            if (signal.aborted) return
            if (batch.length)
              client.setQueryData<History>(
                key,
                (old) => old && merge(old, id, batch),
              )
            const data = read()
            if (!data) return
            if (
              batch.length < pageSize &&
              (data.messages.at(-1)?.seq ?? 0) <= data.through
            )
              break
            if (data.through <= cursor) {
              reconnect()
              return
            }
          }
          if (refresh)
            void client.invalidateQueries({
              queryKey: [userId, id, 'filtered'],
            })
          failures = 0
          setStatus('live')
        } catch (error) {
          if (signal.aborted) return
          if (error instanceof ApiError && error.code === 'invalid_session')
            endSession()
          else if (
            error instanceof ApiError &&
            error.code === 'channel_not_found'
          )
            deny()
          else reconnect()
        } finally {
          syncing = false
        }
      }
      deadline = window.setTimeout(reconnect, 10000)
      ws.onopen = () =>
        ws.send(
          JSON.stringify({ type: 'subscribe', channel_id: id, presence: true }),
        )
      ws.onclose = ws.onerror = reconnect
      ws.onmessage = (e) => {
        let event: EventData
        try {
          event = JSON.parse(e.data)
        } catch {
          reconnect()
          return
        }
        if (event.type === 'error') {
          deny()
          return
        }
        if (event.channel_id !== id) return
        if (
          subscribed &&
          event.type === 'channel.presence' &&
          typeof event.online === 'number' &&
          Number.isSafeInteger(event.online) &&
          event.online > 0
        ) {
          onOnline({ id, count: event.online })
        } else if (event.type === 'subscribed' && !subscribed) {
          subscribed = true
          window.clearTimeout(deadline)
          void sync(true)
        } else if (
          subscribed &&
          (event.type === 'message.created' ||
            event.type === 'message.updated') &&
          event.message?.channel_id === id
        ) {
          if (event.type === 'message.updated')
            void client.invalidateQueries({
              queryKey: [userId, id, 'filtered'],
            })
          const message = event.message
          client.setQueryData<History>(
            key,
            (old) => old && merge(old, id, [message]),
          )
          if (message.seq > (read()?.through ?? 0)) void sync()
        }
      }
    }
    connect()
    window.addEventListener('online', connect)
    window.addEventListener('offline', reconnect)
    return () => {
      stopped = true
      window.removeEventListener('online', connect)
      window.removeEventListener('offline', reconnect)
      disconnect()
    }
  }, [
    client,
    key,
    id,
    path,
    userId,
    space_id,
    initial.isSuccess,
    endSession,
    onOnline,
    attempt,
    denied,
  ])

  useEffect(() => {
    if (!denied) return
    previous.current?.abort()
    client.removeQueries({ queryKey: key, exact: true })
    void client.invalidateQueries({
      queryKey: [userId, 'spaces/' + space_id + '/channels'],
    })
  }, [denied, client, key, userId, space_id])
  useEffect(() => () => previous.current?.abort(), [])
  async function earlier(anchor: () => void) {
    const first = initial.data?.messages[0]
    if (!first || previous.current) return
    const request = new AbortController()
    previous.current = request
    setLoading(true)
    setLoadError('')
    try {
      const batch = await api<Message[]>(
        path + '?before_seq=' + first.seq,
        undefined,
        'GET',
        request.signal,
      )
      if (request.signal.aborted) return
      anchor()
      client.setQueryData<History>(
        key,
        (old) => old && merge(old, id, batch, true),
      )
    } catch (error) {
      if (request.signal.aborted) return
      if (error instanceof ApiError && error.code === 'invalid_session')
        endSession()
      else if (error instanceof ApiError && error.code === 'channel_not_found')
        setStatus('denied')
      else setLoadError(explain(error))
    } finally {
      previous.current = null
      setLoading(false)
    }
  }
  return {
    initial,
    status,
    loading,
    loadError,
    earlier,
    receive,
    path,
    retry: () => setAttempt((n) => n + 1),
  }
}
