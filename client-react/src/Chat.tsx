import { useHistory } from './history'
import { useLayoutEffect, useRef, useState } from 'react'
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
export type Draft = {
  text: string
  sending?: boolean
  retry?: { id: string; text: string }
}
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
  const {
    initial: history,
    status,
    loading,
    loadError,
    earlier,
    receive,
    path,
    retry: retryConnection,
  } = useHistory(user.id, channel, endSession)
  const items = filterMessages(history.data?.messages ?? [], query)
  const busy = draft.sending
  const bottom = useRef(true)
  const anchor = useRef<{ node: HTMLElement; top: number } | null>(null)
  function rememberPosition() {
    const list = feed.current
    if (!list) return
    const top = list.getBoundingClientRect().top
    const node = Array.from(
      list.querySelectorAll<HTMLElement>('.message'),
    ).find((row) => row.getBoundingClientRect().bottom > top)
    if (node) anchor.current = { node, top: node.getBoundingClientRect().top }
  }
  const [error, setError] = useState('')
  const authors = new Map(members.map((m) => [m.id, m]))
  useLayoutEffect(() => {
    const list = feed.current
    if (!list) return
    const saved = anchor.current
    anchor.current = null
    if (saved?.node.isConnected) {
      list.scrollTop += saved.node.getBoundingClientRect().top - saved.top
    } else if (bottom.current && !query) {
      list.scrollTop = list.scrollHeight
    }
  }, [history.data, query, status])
  useLayoutEffect(() => {
    if (feed.current && query) feed.current.scrollTop = 0
  }, [query])
  async function send() {
    const text = draft.text.trim()
    if (busy || !text || !history.isSuccess || status === 'denied') return
    const retry =
      draft.retry?.text === text
        ? draft.retry
        : { id: crypto.randomUUID(), text }
    change({ ...draft, retry, sending: true })
    setError('')
    try {
      const saved = await api<Message>(path, {
        client_message_id: retry.id,
        text,
      })
      bottom.current = true
      receive(saved)
      change({ text: '' })
      if (feed.current) clearSearch()
      requestAnimationFrame(() => {
        if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
      })
    } catch (err) {
      change({ ...draft, retry, sending: false })
      if (err instanceof ApiError && err.code === 'invalid_session')
        endSession()
      else setError(explain(err))
    }
  }
  if (status === 'denied') return <p role="alert">Канал недоступен.</p>
  return (
    <>
      {history.isSuccess && status !== 'live' && (
        <div role="status" className="connection">
          {
            {
              connecting: 'Подключение…',
              syncing: 'Загружаем пропущенные сообщения…',
              offline: 'Нет сети',
              retrying: 'Восстанавливаем соединение…',
            }[status]
          }
          {status === 'retrying' && (
            <button onClick={retryConnection}>Повторить сейчас</button>
          )}
        </div>
      )}
      <ol
        ref={feed}
        aria-label="Переписка"
        onScroll={(e) => {
          const list = e.currentTarget
          bottom.current =
            list.scrollHeight - list.clientHeight - list.scrollTop < 48
        }}
      >
        {history.data?.earlier && (
          <li className="older">
            <button
              disabled={loading}
              onClick={() => earlier(rememberPosition)}
            >
              {loading ? 'Загрузка…' : 'Загрузить предыдущие сообщения'}
            </button>
            {loadError && <p role="alert">{loadError}</p>}
          </li>
        )}
        {history.isPending && (
          <li className="empty">
            {history.isPaused
              ? 'Нет сети. Ожидаем подключения…'
              : 'Загрузка сообщений…'}
          </li>
        )}
        {history.error && (
          <li role="alert">
            {explain(history.error)}{' '}
            <button onClick={() => history.refetch()}>Повторить</button>
          </li>
        )}
        {query && <li className="date">Найдено сообщений · {items.length}</li>}
        {items.map((m, i) => {
          const date = new Date(m.created_at)
          const member = authors.get(m.author_id)
          const author =
            member?.display_name ??
            (m.author_id === user.id ? user.display_name : 'Участник')
          return (
            <li key={m.seq} data-seq={m.seq}>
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
                  <b style={{ color: member?.color }}>{author}</b>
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
          disabled={history.isPending}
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
          disabled={busy || !draft.text.trim() || !history.isSuccess}
          onClick={send}
        >
          <HugeiconsIcon icon={ArrowUp02Icon} size={20} />
        </button>
      </div>
    </>
  )
}
