import { useHistory } from './history'
import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import type { Drafts } from './drafts'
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

export function Avatar({ name, avatar }: { name: string; avatar?: string }) {
  if (avatar)
    return (
      <img className="avatar" alt="" src={'data:image/png;base64,' + avatar} />
    )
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
  if (!needle) return items
  return items.filter((m) => m.text.toLocaleLowerCase('ru').includes(needle))
}
const timeFormat = new Intl.DateTimeFormat('ru', {
  hour: '2-digit',
  minute: '2-digit',
})

const MessageRow = memo(function MessageRow({
  message,
  previous,
  member,
  user,
  today,
}: {
  message: Message
  previous?: string
  member?: Member
  user: User
  today: string
}) {
  const date = new Date(message.created_at)
  const day = date.toDateString()
  const author =
    member?.display_name ??
    (message.author_id === user.id ? user.display_name : 'Участник')
  return (
    <li data-seq={message.seq}>
      {(!previous || new Date(previous).toDateString() !== day) && (
        <div className="date">
          {day === today ? 'Сегодня' : date.toLocaleDateString('ru')}
        </div>
      )}
      <div className="message">
        <Avatar
          name={author}
          avatar={message.author_id === user.id ? user.avatar : member?.avatar}
        />
        <div>
          <b style={{ color: member?.color }}>{author}</b>
          <time dateTime={message.created_at}>{timeFormat.format(date)}</time>
          <p>{message.text}</p>
        </div>
      </div>
    </li>
  )
})

const MessageRows = memo(function MessageRows({
  items,
  members,
  user,
  today,
}: {
  items: Message[]
  members: Member[]
  user: User
  today: string
}) {
  const authors = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  )
  return items.map((message, i) => (
    <MessageRow
      key={message.seq}
      message={message}
      previous={items[i - 1]?.created_at}
      member={authors.get(message.author_id)}
      user={user}
      today={today}
    />
  ))
})

type Props = {
  user: User
  channel: Channel
  members: Member[]
  query: string
  drafts: Drafts
  clearSearch: () => void
  endSession: () => void
}
export function Chat({
  user,
  channel,
  members,
  query,
  drafts,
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
  const messages = history.data?.messages
  const items = useMemo(
    () => filterMessages(messages ?? [], query),
    [messages, query],
  )
  const draft = useSyncExternalStore(drafts.subscribe, () =>
    drafts.get(channel.id),
  )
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
    const pending = { text: draft.text, retry, sending: true }
    drafts.set(channel.id, pending)
    try {
      const saved = await api<Message>(path, {
        client_message_id: retry.id,
        text,
      })
      bottom.current = true
      receive(saved)
      if (drafts.get(channel.id) === pending) drafts.remove(channel.id)
      if (feed.current) clearSearch()
      requestAnimationFrame(() => {
        if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
      })
    } catch (err) {
      if (drafts.get(channel.id) === pending) {
        drafts.set(channel.id, { text: draft.text, retry, error: explain(err) })
      }
      if (err instanceof ApiError && err.code === 'invalid_session')
        endSession()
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
        <MessageRows
          items={items}
          members={members}
          user={user}
          today={new Date().toDateString()}
        />
        {history.isSuccess && !items.length && (
          <li className="empty">
            {query ? 'Ничего не найдено' : 'Здесь пока нет сообщений'}
          </li>
        )}
      </ol>
      {draft.error && <p role="alert">{draft.error}</p>}
      <div className="composer">
        <textarea
          rows={1}
          placeholder={'Написать в #' + channel.name}
          aria-label="Сообщение"
          value={draft.text}
          disabled={history.isPending}
          readOnly={busy}
          onChange={(e) =>
            drafts.set(channel.id, { ...draft, text: e.target.value })
          }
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
