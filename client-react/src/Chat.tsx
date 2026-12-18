import { GlassButton } from '@/components/liquid-glass/glass-button'
import { useRead } from './Activity'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Bubble, MessageControls, MessageDialog } from './MessageActions'
import { MessageInput } from './glass-input-basic'
import { useHistory, type ChannelOnline } from './history'
import {
  memo,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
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
import {
  ArrowUp02Icon,
  Attachment01Icon,
  Cancel01Icon,
  Download04Icon,
  Tick02Icon,
} from '@hugeicons/core-free-icons'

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
  return items.filter((m) =>
    (m.text + ' ' + (m.file_name ?? ''))
      .toLocaleLowerCase('ru')
      .includes(needle),
  )
}
const timeFormat = new Intl.DateTimeFormat('ru', {
  hour: '2-digit',
  minute: '2-digit',
})

const maxBytes = 20 * 1024 * 1024
function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' Б'
  const mb = bytes >= 1024 * 1024
  return (
    (bytes / (mb ? 1048576 : 1024)).toLocaleString('ru', {
      maximumFractionDigits: 1,
    }) + (mb ? ' МБ' : ' КБ')
  )
}

const MessageRow = memo(function MessageRow({
  message,
  previous,
  member,
  quotedAuthor,
  user,
  today,
}: {
  message: Message
  previous?: string
  member?: Member
  quotedAuthor?: string
  user: User
  today: string
}) {
  const mine = message.author_id === user.id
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
      <div className={mine ? 'message mine' : 'message'}>
        {!mine && <Avatar name={author} avatar={member?.avatar} />}
        <Bubble message={message}>
          {!mine && <b style={{ color: member?.color }}>{author}</b>}
          {message.pinned && <span className="pinLabel">Закреплено</span>}
          {message.forwarded_author && (
            <div className="forwarded">
              Переслано от {message.forwarded_author}
            </div>
          )}
          {message.quote && (
            <div className="quote">
              <b>{quotedAuthor ?? 'Участник'}</b>
              <span>
                {message.quote.deleted
                  ? 'Сообщение удалено'
                  : message.quote.text}
              </span>
            </div>
          )}
          {message.file_name && (
            <a
              className="chatFile"
              href={'/v1/messages/' + message.id + '/file'}
              download={message.file_name}
            >
              <HugeiconsIcon icon={Download04Icon} size={21} />
              <span>{message.file_name}</span>
              <span>{fileSize(message.file_size ?? 0)}</span>
            </a>
          )}
          <p>
            <span>{message.text}</span>
            <time dateTime={message.created_at}>
              {message.edited && 'изм. '}
              {timeFormat.format(date)}
              {mine && (
                <HugeiconsIcon
                  aria-label="Отправлено"
                  icon={Tick02Icon}
                  size={15}
                />
              )}
            </time>
          </p>
        </Bubble>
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
      quotedAuthor={
        message.quote &&
        (message.quote.author_id === user.id
          ? user.display_name
          : authors.get(message.quote.author_id)?.display_name)
      }
      user={user}
      today={today}
    />
  ))
})

type Props = {
  manage: boolean
  pinned: boolean
  closePins: () => void
  onOnline: (value: ChannelOnline | undefined) => void
  channels: Channel[]
  glass: boolean
  user: User
  channel: Channel
  members: Member[]
  query: string
  drafts: Drafts
  clearSearch: () => void
  endSession: () => void
}
export function Chat({
  manage,
  pinned,
  closePins,
  onOnline,
  channels,
  glass,
  user,
  channel,
  members,
  query,
  drafts,
  clearSearch,
  endSession,
}: Props) {
  const [dialog, setDialog] = useState<{
    action: 'edit' | 'forward' | 'remove'
    message: Message
  }>()
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2800)
    return () => clearTimeout(timer)
  }, [notice])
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
  } = useHistory(user.id, channel, endSession, onOnline)
  const messages = history.data?.messages
  // Keep filtered pages separate so a sparse match cannot advance the chat cursor.
  const first = messages?.[0]?.seq ?? 0
  const filter = pinned
    ? 'pinned=1'
    : query.trim()
      ? 'q=' + encodeURIComponent(query.trim())
      : ''
  const older = useInfiniteQuery({
    queryKey: [user.id, channel.id, 'filtered', filter, first],
    enabled: !!filter && first > 1 && status !== 'denied',
    initialPageParam: first,
    gcTime: 0,
    queryFn: ({ signal, pageParam }) =>
      api<Message[]>(
        path + '?' + filter + '&before_seq=' + pageParam,
        undefined,
        'GET',
        signal,
      ),
    getNextPageParam: (page) => (page.length === 100 ? page[0].seq : undefined),
  })
  const items = useMemo(() => {
    const local = pinned
      ? (messages ?? []).filter((m) => m.pinned)
      : filterMessages(messages ?? [], query)
    return older.data
      ? [...older.data.pages.slice().reverse().flat(), ...local]
      : local
  }, [messages, pinned, query, older.data])
  const draft = useSyncExternalStore(drafts.subscribe, () =>
    drafts.get(channel.id),
  )
  const picker = useRef<HTMLInputElement>(null)
  const [fileAttempt, setFileAttempt] = useState(0)
  const lastSeq = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    const previous = lastSeq.current
    lastSeq.current = messages ? (messages.at(-1)?.seq ?? 0) : undefined
    if (
      previous === undefined ||
      query ||
      !feed.current ||
      !messages ||
      (lastSeq.current ?? 0) <= previous ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    // Animate only the new tail, never search results or older history.
    for (const message of messages.slice(-4)) {
      if (message.seq <= previous) continue
      const bubble = feed.current.querySelector(
        '[data-seq="' + message.seq + '"] .bubble',
      )
      const own = message.author_id === user.id
      bubble?.animate(
        [
          {
            opacity: 0,
            transform: own
              ? 'translateY(22px) scale(.91)'
              : 'translate(-12px, 6px) scale(.96)',
          },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 310, easing: 'cubic-bezier(.18,.85,.25,1.12)' },
      )
    }
  }, [messages, query])
  const busy = draft.sending
  const bottom = useRef(true)
  const [atEnd, setAtEnd] = useState(true)
  useRead(
    user.id,
    channel.id,
    !filter && atEnd && status === 'live' ? (history.data?.through ?? 0) : 0,
  )
  const feedWidth = useRef(0)
  const anchor = useRef<{ node: HTMLElement; top: number } | null>(null)
  useLayoutEffect(() => {
    const list = feed.current
    if (!list) return
    const resize = new ResizeObserver(() => {
      feedWidth.current = list.clientWidth
      if (bottom.current && !filter) list.scrollTop = list.scrollHeight
    })
    resize.observe(list)
    return () => resize.disconnect()
  }, [filter])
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
    } else if (bottom.current && !filter) {
      list.scrollTop = list.scrollHeight
    }
  }, [history.data, filter, status, draft.file, draft.reply])
  useLayoutEffect(() => {
    if (feed.current && filter) feed.current.scrollTop = 0
  }, [filter])
  async function send() {
    const text = draft.text.trim()
    if (
      busy ||
      (!text && !draft.file) ||
      !history.isSuccess ||
      status === 'denied'
    )
      return
    const retry =
      draft.retry?.text === text
        ? draft.retry
        : { id: crypto.randomUUID(), text }
    const pending = { ...draft, error: undefined, retry, sending: true }
    drafts.set(channel.id, pending)
    try {
      const payload = {
        client_message_id: retry.id,
        text,
        reply_to: draft.reply?.id,
      }
      let upload: FormData | undefined
      if (draft.file) {
        upload = new FormData()
        upload.set('client_message_id', retry.id)
        upload.set('text', text)
        if (draft.reply) upload.set('reply_to', draft.reply.id)
        upload.set('file', draft.file)
      }
      const saved = await api<Message>(path, upload ?? payload)
      bottom.current = true
      receive(saved)
      if (drafts.get(channel.id) === pending) drafts.remove(channel.id)
      if (feed.current) {
        setAtEnd(true)
        closePins()
        clearSearch()
      }
      requestAnimationFrame(() => {
        if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
      })
    } catch (err) {
      if (drafts.get(channel.id) === pending) {
        drafts.set(channel.id, { ...draft, retry, error: explain(err) })
      }
      if (err instanceof ApiError && err.code === 'invalid_session')
        endSession()
    }
  }
  const sendProps = {
    'aria-label': 'Отправить',
    disabled: busy || (!draft.text.trim() && !draft.file) || !history.isSuccess,
    onClick: send,
  }
  const arrow = <HugeiconsIcon icon={ArrowUp02Icon} size={21} />
  const controls = useMemo<React.ContextType<typeof MessageControls>>(
    () => ({
      manage,
      glass,
      userID: user.id,
      receive,
      report: (err) => setNotice(explain(err)),
      open: (action, message) => setDialog({ action, message }),
      reply: (message) => {
        const draft = drafts.get(channel.id)
        if (draft.sending) return
        const author =
          message.author_id === user.id
            ? user.display_name
            : (members.find((m) => m.id === message.author_id)?.display_name ??
              'Участник')
        drafts.set(channel.id, {
          ...draft,
          retry: undefined,
          error: undefined,
          reply: {
            id: message.id,
            author,
            preview: message.text || message.file_name || '',
          },
        })
        feed.current?.parentElement
          ?.querySelector<HTMLElement>('.composer [aria-label="Сообщение"]')
          ?.focus({ preventScroll: true })
      },
    }),
    [
      manage,
      glass,
      user.id,
      user.display_name,
      receive,
      members,
      drafts,
      channel.id,
    ],
  )
  const replying =
    draft.reply && messages?.find((m) => m.id === draft.reply?.id)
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
      {pinned && (
        <div className="filterBar">
          Закреплённые сообщения
          <button onClick={closePins}>Вернуться в чат</button>
        </div>
      )}
      <MessageControls.Provider value={controls}>
        <ol
          ref={feed}
          aria-label="Переписка"
          onScroll={(e) => {
            const list = e.currentTarget
            // A pending scroll event can run after reflow but before ResizeObserver.
            if (list.clientWidth !== feedWidth.current) return
            if (filter) return
            bottom.current =
              list.scrollHeight - list.clientHeight - list.scrollTop < 48
            setAtEnd(bottom.current)
          }}
        >
          {filter && older.isFetching && <li className="date">Поиск…</li>}
          {filter && (older.hasNextPage || older.isError) && (
            <li className="older">
              <button
                disabled={older.isFetching}
                onClick={() =>
                  older.isError && !older.data
                    ? older.refetch()
                    : older.fetchNextPage()
                }
              >
                {older.isError ? 'Повторить поиск' : 'Ещё результаты'}
              </button>
            </li>
          )}
          {!pinned && history.data?.earlier && (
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
          {query && (
            <li className="date">Найдено сообщений · {items.length}</li>
          )}
          <MessageRows
            items={items}
            members={members}
            user={user}
            today={new Date().toDateString()}
          />
          {history.isSuccess &&
            !older.isFetching &&
            !older.isError &&
            !items.length && (
              <li className="empty">
                {pinned
                  ? 'Нет закреплённых сообщений'
                  : query
                    ? 'Ничего не найдено'
                    : 'Здесь пока нет сообщений'}
              </li>
            )}
        </ol>
      </MessageControls.Provider>
      {dialog && (
        <MessageDialog
          {...dialog}
          channels={channels}
          glass={glass}
          close={() => setDialog(undefined)}
          done={(m, target) => {
            if (m.channel_id === channel.id) receive(m)
            setDialog(undefined)
            if (target) setNotice('Переслано в #' + target.name)
          }}
        />
      )}
      {notice && (
        <div role="status" className="messageNotice">
          {notice}
        </div>
      )}
      {draft.reply && (
        <div className="replyDraft">
          <b>Ответ для {draft.reply.author}</b>
          <span>
            {replying?.deleted
              ? 'Сообщение удалено'
              : replying?.text || replying?.file_name || draft.reply.preview}
          </span>
          <button
            aria-label="Отменить ответ"
            disabled={busy}
            onClick={() =>
              drafts.set(channel.id, {
                ...draft,
                reply: undefined,
                retry: undefined,
                error: undefined,
              })
            }
          >
            <HugeiconsIcon icon={Cancel01Icon} size={18} />
          </button>
        </div>
      )}
      {draft.file && (
        <div className="chatFile selectedFile">
          <span>{draft.file.name}</span>
          <span>{fileSize(draft.file.size)}</span>
          <button
            aria-label="Убрать файл"
            disabled={busy}
            onClick={() =>
              drafts.set(channel.id, { text: draft.text, reply: draft.reply })
            }
          >
            <HugeiconsIcon icon={Cancel01Icon} size={18} />
          </button>
        </div>
      )}
      {!busy && /(?:^|\s)@[^\s@]*$/u.test(draft.text) && (
        <div className="mentionChoices">
          {members
            .filter(
              (m) =>
                m.id !== user.id &&
                m.display_name
                  .toLowerCase()
                  .startsWith(
                    draft.text
                      .slice(draft.text.lastIndexOf('@') + 1)
                      .toLowerCase(),
                  ),
            )
            .slice(0, 8)
            .map((m) => (
              <button
                key={m.id}
                onClick={() => {
                  drafts.set(channel.id, {
                    ...draft,
                    text:
                      draft.text.slice(0, draft.text.lastIndexOf('@') + 1) +
                      m.display_name +
                      ' ',
                  })
                  feed.current?.parentElement
                    ?.querySelector<HTMLElement>(
                      '.composer [aria-label="Сообщение"]',
                    )
                    ?.focus()
                }}
              >
                @{m.display_name}
              </button>
            ))}
        </div>
      )}
      <div className="composer" aria-busy={busy}>
        <input
          hidden
          type="file"
          ref={picker}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            setFileAttempt((attempt) => attempt + 1)
            drafts.set(
              channel.id,
              file.size > maxBytes
                ? {
                    text: draft.text,
                    reply: draft.reply,
                    error: 'Файл больше 20 МБ. Выберите файл поменьше.',
                  }
                : { text: draft.text, reply: draft.reply, file },
            )
          }}
        />
        <MessageInput
          glass={glass}
          start={
            <button
              className="attach"
              aria-label="Прикрепить файл"
              title="Прикрепить файл до 20 МБ"
              disabled={busy || !history.isSuccess}
              onClick={() => picker.current?.click()}
            >
              <HugeiconsIcon icon={Attachment01Icon} size={23} />
            </button>
          }
          error={draft.error}
          fileAttempt={fileAttempt}
          placeholder={'Написать в #' + channel.name}
          value={draft.text}
          disabled={history.isPending}
          readOnly={!!busy}
          onValueChange={(text) =>
            drafts.set(channel.id, { ...draft, text, error: undefined })
          }
          send={send}
        />
        {glass ? (
          <GlassButton
            {...sendProps}
            size="lg"
            material="tinted"
            className="send bg-[#0A84FF] text-white"
          >
            {arrow}
          </GlassButton>
        ) : (
          <button {...sendProps} className="send">
            {arrow}
          </button>
        )}
      </div>
    </>
  )
}
