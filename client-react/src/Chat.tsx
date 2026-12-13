import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import {
  api,
  ApiError,
  explain,
  type Channel,
  type Member,
  type Message,
  type User,
} from './api'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowUp02Icon } from '@hugeicons/core-free-icons'

export function Avatar({ name }: { name: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase()
  return (
    <span aria-hidden className={'avatar a' + (name.charCodeAt(0) % 5)}>
      {initials}
    </span>
  )
}
export function filterMessages(items: Message[], query: string) {
  const needle = query.trim().toLocaleLowerCase('ru')
  return items.filter((m) => m.text.toLocaleLowerCase('ru').includes(needle))
}
export type Draft = { text: string; retry?: { id: string; text: string } }
type Props = {
  user: User
  channel: Channel
  members: Member[]
  query: string
  draft: Draft
  change: (draft: Draft) => void
  clearSearch: () => void
  endSession: () => void
}
export function Chat({
  user,
  channel,
  members,
  query,
  draft,
  change,
  clearSearch,
  endSession,
}: Props) {
  const feed = useRef<HTMLOListElement>(null)
  const client = useQueryClient()
  const key = [user.id, channel.space_id, channel.id, 'messages']
  const path = 'channels/' + channel.id + '/messages'
  const history = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Message[]>(path, undefined, 'GET', signal),
  })
  const items = filterMessages(history.data ?? [], query)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const authors = new Map(members.map((m) => [m.id, m.display_name]))
  authors.set(user.id, user.display_name)
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [history.isSuccess])
  async function send() {
    const text = draft.text.trim()
    if (busy || !text) return
    const retry =
      draft.retry?.text === text
        ? draft.retry
        : { id: crypto.randomUUID(), text }
    change({ ...draft, retry })
    setBusy(true)
    setError('')
    try {
      const saved = await api<Message>(path, {
        client_message_id: retry.id,
        text,
      })
      await client.cancelQueries({ queryKey: key })
      client.setQueryData<Message[]>(key, (old = []) =>
        [...old.filter((m) => m.seq !== saved.seq), saved].sort(
          (a, b) => a.seq - b.seq,
        ),
      )
      change({ text: '' })
      if (feed.current) clearSearch()
      requestAnimationFrame(() => {
        if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
      })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_session')
        endSession()
      else setError(explain(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <ol ref={feed}>
        {history.isPending && <li className="empty">Загрузка сообщений…</li>}
        {history.error && (
          <li role="alert">
            {explain(history.error)}{' '}
            <button onClick={() => history.refetch()}>Повторить</button>
          </li>
        )}
        {query && <li className="date">Найдено сообщений · {items.length}</li>}
        {items.map((m, i) => {
          const date = new Date(m.created_at)
          const author = authors.get(m.author_id) ?? 'Участник'
          return (
            <li key={m.id}>
              {(!i ||
                new Date(items[i - 1].created_at).toDateString() !==
                  date.toDateString()) && (
                <div className="date">
                  {date.toDateString() === new Date().toDateString()
                    ? 'Сегодня'
                    : date.toLocaleDateString('ru')}
                </div>
              )}
              <div className="message">
                <Avatar name={author} />
                <div>
                  <b>{author}</b>
                  <time dateTime={m.created_at}>
                    {date.toLocaleTimeString('ru', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                  <p>{m.text}</p>
                </div>
              </div>
            </li>
          )
        })}
        {history.isSuccess && !items.length && (
          <li className="empty">
            {query ? 'Ничего не найдено' : 'Здесь пока нет сообщений'}
          </li>
        )}
      </ol>
      {error && <p role="alert">{error}</p>}
      <div className="composer">
        <textarea
          rows={1}
          placeholder={'Написать в #' + channel.name}
          aria-label="Сообщение"
          value={draft.text}
          readOnly={busy}
          onChange={(e) => change({ ...draft, text: e.target.value })}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <button
          aria-label="Отправить"
          disabled={busy || !draft.text.trim() || history.isPending}
          onClick={send}
        >
          <HugeiconsIcon icon={ArrowUp02Icon} size={20} />
        </button>
      </div>
    </>
  )
}
