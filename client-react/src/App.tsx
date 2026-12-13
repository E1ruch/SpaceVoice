import { useEffect, useRef, useState, type ReactNode } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowDown01Icon,
  Add01Icon,
  Cancel01Icon,
  Search01Icon,
  UserGroupIcon,
  Notification02Icon,
  PinIcon,
  Settings02Icon,
  UserAdd01Icon,
  HashtagIcon,
  VolumeHighIcon,
  Menu01Icon,
  ArrowUp02Icon,
  Layers01Icon,
  Moon02Icon,
  SaturnIcon,
  GameController01Icon,
  LockKeyIcon,
} from '@hugeicons/core-free-icons'
import { Header, Search, ServerMenu, useGlass } from './glass'
import { people, spaces, messages, filterMessages, type Message } from './demo'

function icon(shape: typeof Add01Icon, size = 20) {
  return (
    <HugeiconsIcon icon={shape} size={size} strokeWidth={1.7} aria-hidden />
  )
}
function action(
  label: string,
  shape: typeof Add01Icon,
  run: () => void,
  cls = '',
) {
  return (
    <button
      className={'tool ' + cls}
      title={label}
      aria-label={label}
      onClick={run}
    >
      {icon(shape)}
    </button>
  )
}
function avatar(id: number) {
  return (
    <span aria-hidden className={'avatar a' + id}>
      {people[id]
        .split(' ')
        .map((word) => word[0])
        .join('')}
    </span>
  )
}

const initialChannels = ['общий', 'новости', 'игры', 'музыка', 'для своих']
const create = 'Создать канал'
const invite = 'Пригласить на сервер'
const mobile = () => matchMedia('(max-width:739px)').matches

export function App() {
  const { glass, toggle, reason } = useGlass()
  const [space, setSpace] = useState(0)
  const [channel, setChannel] = useState(initialChannels[0])
  const [extra, setExtra] = useState<Record<number, string[]>>({})
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [navigation, setNavigation] = useState(false)
  const [members, setMembers] = useState(false)
  const [search, setSearch] = useState(() => !mobile())
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState('')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [history, setHistory] = useState<Record<string, Message[]>>({
    '0/общий': messages,
  })
  const modal = useRef<HTMLDialogElement>(null)
  const feed = useRef<HTMLOListElement>(null)
  const searchButton = useRef<HTMLDivElement>(null)
  const key = space + '/' + channel
  const draft = drafts[key] ?? ''
  const items = filterMessages(history[key] ?? [], query)
  const channels = [...initialChannels, ...(extra[space] ?? [])]
  const privateChannel = channel === 'для своих'
  function closeSearch() {
    setSearch(false)
    setQuery('')
    requestAnimationFrame(() =>
      searchButton.current?.querySelector('button')?.focus(),
    )
  }
  function select(name: string) {
    setChannel(name)
    setQuery('')
    setNavigation(false)
  }
  function send() {
    if (!draft.trim()) return
    const time = new Date().toLocaleTimeString('ru', {
      hour: '2-digit',
      minute: '2-digit',
    })
    setHistory({
      ...history,
      [key]: [...(history[key] ?? []), [4, time, draft.trim()]],
    })
    setDrafts({ ...drafts, [key]: '' })
    setQuery('')
  }
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [key, history])
  useEffect(() => {
    if (dialog) modal.current?.showModal()
  }, [dialog])
  function group(label: string, children: ReactNode) {
    const id = space + label
    return (
      <section>
        <div className="line">
          <button
            className="section"
            aria-expanded={!collapsed[id]}
            onClick={() => setCollapsed({ ...collapsed, [id]: !collapsed[id] })}
          >
            {icon(ArrowDown01Icon, 15)}
            {label}
          </button>
          {action(create, Add01Icon, () => setDialog(create))}
        </div>
        {!collapsed[id] && children}
      </section>
    )
  }
  const actions = [
    { label: invite, icon: icon(UserAdd01Icon), run: () => setDialog(invite) },
    { label: create, icon: icon(Add01Icon), run: () => setDialog(create) },
    { label: 'Настройки сервера', icon: icon(Settings02Icon) },
    { label: 'Создать категорию', icon: icon(Layers01Icon) },
  ]
  return (
    <div
      className={'app ' + (glass ? 'glass' : 'flat')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || dialog || e.defaultPrevented) return
        if (navigation) setNavigation(false)
        else if (search) closeSearch()
        else setMembers(false)
      }}
    >
      <header>
        <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden>
          <path
            d="M3 14v4m5-9v14m5-19v24m5-18v12m5-15v18m5-12v6"
            stroke="white"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
        <strong>SpaceVoice</strong>
        <small>Прототип</small>
        <button
          role="switch"
          aria-checked={glass}
          disabled={!!reason}
          title={reason || 'Переключить эффект стекла'}
          onClick={toggle}
        >
          Стекло
          <i />
        </button>
        <button aria-label="Профиль" onClick={() => setDialog('Профиль')}>
          {avatar(4)}
        </button>
      </header>
      <div className="layout">
        {navigation && (
          <button
            className="veil"
            aria-label="Закрыть навигацию"
            onClick={() => setNavigation(false)}
          />
        )}
        <nav className={navigation ? 'shown' : ''}>
          <div className="rail">
            {spaces.map((name, i) => (
              <button
                key={name}
                title={name}
                aria-label={name}
                aria-current={space === i}
                onClick={() => {
                  setSpace(i)
                  select('общий')
                }}
              >
                {icon([SaturnIcon, Moon02Icon, GameController01Icon][i], 26)}
              </button>
            ))}
            <hr />
            {action('Добавить сервер', Add01Icon, () =>
              setDialog('Добавить сервер'),
            )}
          </div>
          <aside>
            <div className="line top">
              <ServerMenu glass={glass} initial={!mobile()} actions={actions}>
                {spaces[space]}
                {icon(ArrowDown01Icon)}
              </ServerMenu>
              {action(invite, UserAdd01Icon, () => setDialog(invite))}
            </div>
            {group(
              'Текстовые каналы',
              channels.map((name) => (
                <button
                  key={name}
                  className="channel"
                  aria-current={channel === name}
                  onClick={() => select(name)}
                >
                  {icon(name === 'для своих' ? LockKeyIcon : HashtagIcon)}
                  <span>{name}</span>
                </button>
              )),
            )}
            {group(
              'Голосовые каналы',
              ['Лобби', 'Команда 1', 'Команда 2'].map((name) => (
                <button
                  className="channel"
                  key={name}
                  onClick={() => setDialog('Голосовая связь')}
                >
                  {icon(VolumeHighIcon)}
                  {name}
                </button>
              )),
            )}
          </aside>
        </nav>
        <main>
          <Header glass={glass}>
            {action(
              'Навигация',
              Menu01Icon,
              () => setNavigation(true),
              'mobile',
            )}
            <h1>
              {icon(privateChannel ? LockKeyIcon : HashtagIcon)}
              <span>{channel}</span>
            </h1>
            {action(
              'Уведомления',
              Notification02Icon,
              () => setDialog('Уведомления'),
              'secondary',
            )}
            {action(
              'Закреплённые сообщения',
              PinIcon,
              () => setDialog('Закреплённые сообщения'),
              'secondary',
            )}
            {action(
              'Участники',
              UserGroupIcon,
              () => setMembers(!members),
              members ? 'active' : '',
            )}
            <div ref={searchButton} className="search">
              {search ? (
                <>
                  <Search glass={glass} value={query} change={setQuery} />
                  {action('Закрыть поиск', Cancel01Icon, closeSearch)}
                </>
              ) : (
                action('Поиск', Search01Icon, () => {
                  setSearch(true)
                  requestAnimationFrame(() =>
                    searchButton.current?.querySelector('input')?.focus(),
                  )
                })
              )}
            </div>
          </Header>
          <ol ref={feed}>
            <li className="date">
              {query ? 'Найдено сообщений · ' + items.length : 'Сегодня'}
            </li>
            {items.map(([id, time, text], index) => (
              <li className="message" key={index}>
                {avatar(id)}
                <div>
                  <b>{people[id]}</b>
                  <time>{time}</time>
                  <p>{text}</p>
                </div>
              </li>
            ))}
            {!items.length && (
              <li className="empty">
                {query ? 'Ничего не найдено' : 'Здесь пока нет сообщений'}
              </li>
            )}
          </ol>
          <div className="composer">
            <textarea
              rows={1}
              placeholder={'Написать в #' + channel}
              aria-label="Сообщение"
              value={draft}
              onChange={(e) => setDrafts({ ...drafts, [key]: e.target.value })}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault()
                  send()
                }
              }}
            />
            <button
              aria-label="Отправить"
              disabled={!draft.trim()}
              onClick={send}
            >
              {icon(ArrowUp02Icon)}
            </button>
          </div>
        </main>
        {members && (
          <aside className="members">
            <div className="line">
              <b>Участники · {people.length}</b>
              {action('Закрыть участников', Cancel01Icon, () =>
                setMembers(false),
              )}
            </div>
            {people.map((name, id) => (
              <div className="person" key={name}>
                {avatar(id)}
                {name}
              </div>
            ))}
          </aside>
        )}
      </div>
      <dialog ref={modal} onClose={() => setDialog('')}>
        <div className="line">
          <b>{dialog}</b>
          {action('Закрыть', Cancel01Icon, () => modal.current?.close())}
        </div>
        {dialog === create ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const input = e.currentTarget.elements.namedItem(
                'channel',
              ) as HTMLInputElement
              const name = input.value.trim()
              if (!name || channels.includes(name)) {
                input.setCustomValidity('Введите уникальное имя')
                input.reportValidity()
                return
              }
              setExtra({ ...extra, [space]: [...(extra[space] ?? []), name] })
              select(name)
              modal.current?.close()
            }}
          >
            <label>
              Название текстового канала
              <input
                name="channel"
                required
                maxLength={60}
                onChange={(e) => e.target.setCustomValidity('')}
              />
            </label>
            <button>Создать</button>
          </form>
        ) : dialog === invite ? (
          <p>
            Демонстрационный код для сервера «{spaces[space]}» · ORBIT-0
            {space + 1}. Действует только как пример.
          </p>
        ) : dialog === 'Профиль' ? (
          <p>{people[4]} · Демо-аккаунт</p>
        ) : (
          <p>Эта функция пока недоступна в прототипе.</p>
        )}
      </dialog>
    </div>
  )
}
