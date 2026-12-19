import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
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
  Layers01Icon,
  LockKeyIcon,
} from '@hugeicons/core-free-icons'
import {
  InviteDialog,
  inviteFromHash,
  useTemporaryPresence,
} from './InviteLink'
import { ServerSettings, serverSettings } from './ServerSettings'
import { HeaderActions } from './HeaderActions'
import type { ChannelOnline } from './history'
import { ChannelTools, Search, ActionMenu, useGlass } from './glass'
import { VoiceRoster, type VoicePerson } from './VoiceRoster'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  api,
  accessFor,
  useList,
  explain,
  type Space,
  type User,
  type Member,
  type Channel,
} from './api'
import { useVoicePreferences } from './voicePreferences'
import { Notifications, ReadBadge, useActivity } from './Activity'
import { Avatar, Chat } from './Chat'
import { createDrafts } from './drafts'
import {
  Dialogs,
  create,
  add,
  channelSettings,
  grant,
  invite,
  type Dialog,
} from './Dialogs'

const Profile = lazy(() =>
  import('./Profile').then(({ Profile }) => ({ default: Profile })),
)
const VoiceRoom = lazy(() =>
  import('./VoiceRoom').then(({ VoiceRoom }) => ({ default: VoiceRoom })),
)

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
export function App({
  user,
  profileSaved,
  endSession,
}: {
  user: User
  profileSaved: (user: User) => void
  endSession: () => void
}) {
  const { glass, toggle, reason } = useGlass()
  const client = useQueryClient()
  const [link] = useState(() => new URLSearchParams(location.search))
  const [selected, setSelected] = useState(link.get('space') ?? '')
  const [channelsBySpace, setChannels] = useState<Record<string, string>>(
    () => ({
      [link.get('space') ?? '']: link.get('channel') ?? '',
    }),
  )
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [navigation, setNavigation] = useState(false)
  const [members, setMembers] = useState(false)
  const [voiceDock, setVoiceDock] = useState<HTMLDivElement | null>(null)
  const [voiceRoster, setVoiceRoster] = useState<HTMLDivElement | null>(null)
  const preferences = useVoicePreferences(user.id)
  const [voiceSpace, setVoiceSpace] = useState<string>()
  const [watchOnJoin, setWatchOnJoin] = useState<string>()
  const [voiceChannel, setVoiceChannel] = useState<Channel>()
  const [online, setOnline] = useState<ChannelOnline>()
  const activity = useActivity(user.id, glass)
  const [pinned, setPinned] = useState(false)
  const [search, setSearch] = useState(false)
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<Dialog | undefined>(() => {
    const inviteCode = inviteFromHash(location.hash)
    return inviteCode ? { title: add, inviteCode } : undefined
  })
  useEffect(() => {
    function openInvitation() {
      const inviteCode = inviteFromHash(location.hash)
      if (inviteCode) setDialog({ title: add, inviteCode })
    }
    window.addEventListener('hashchange', openInvitation)
    return () => window.removeEventListener('hashchange', openInvitation)
  }, [])
  useEffect(() => {
    if (dialog?.inviteCode)
      history.replaceState(
        history.state,
        '',
        location.pathname + location.search,
      )
  }, [dialog?.inviteCode])
  const [drafts] = useState(createDrafts)
  const searchButton = useRef<HTMLDivElement>(null)
  const spaces = useList<Space>(user, 'spaces')
  useTemporaryPresence(!!spaces.data?.some((s) => s.temporary), user.id)
  const space = spaces.data?.find((s) => s.id === selected) ?? spaces.data?.[0]
  const access = accessFor(space)
  const settings = access.roles || access.invites
  const channels = useList<Channel>(
    user,
    space ? 'spaces/' + space.id + '/channels' : '',
  )
  const presence = useQuery({
    queryKey: [user.id, 'voice-presence', space?.id],
    enabled: !!space && !!channels.data?.some((c) => c.kind === 'voice'),
    queryFn: ({ signal }) =>
      api<Record<string, VoicePerson[]>>(
        'spaces/' + space!.id + '/voice-presence',
        undefined,
        'GET',
        signal,
      ),
    refetchInterval: 3000,
    retry: false,
    gcTime: 0,
  })
  const previews = presence.isError ? undefined : presence.data
  const people = useList<Member>(
    user,
    space ? 'spaces/' + space.id + '/members' : '',
  )
  const profiles = useMemo(() => {
    const map = new Map<string, Pick<User, 'display_name' | 'avatar'>>()
    for (const member of people.data ?? []) map.set(member.id, member)
    map.set(user.id, user)
    return map
  }, [people.data, user])
  const text = channels.data?.filter((c) => c.kind === 'text') ?? []
  const channel =
    text.find((c) => c.id === channelsBySpace[space?.id ?? '']) ?? text[0]
  const linkedVoice = channels.data?.find(
    (c) => c.kind === 'voice' && c.id === channelsBySpace[c.space_id],
  )
  const revealVoice = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return
    if (window.matchMedia('(max-width: 739px)').matches) setNavigation(true)
    button.scrollIntoView({ block: 'nearest' })
  }, [])
  function open(title: string, target?: Channel, kind?: Channel['kind']) {
    setDialog({ title, target, kind })
  }
  function selectSpace(id: string) {
    setPinned(false)
    setSelected(id)
    setNavigation(false)
    setQuery('')
  }
  function select(c: Channel) {
    if (c.kind === 'voice') {
      setWatchOnJoin(undefined)
      setVoiceChannel(c)
      setNavigation(false)
      return
    }
    setPinned(false)
    setChannels({ ...channelsBySpace, [c.space_id]: c.id })
    setNavigation(false)
    setQuery('')
  }
  function closeSearch() {
    setSearch(false)
    setQuery('')
    requestAnimationFrame(() =>
      searchButton.current
        ?.querySelector<HTMLButtonElement>('button[aria-label="Поиск"]')
        ?.focus(),
    )
  }
  const actions = [
    { label: invite, icon: icon(UserAdd01Icon), run: () => open(invite) },
    { label: create, icon: icon(Add01Icon), run: () => open(create) },
    {
      label: serverSettings,
      icon: icon(Settings02Icon),
      run: () => open(serverSettings),
    },
    { label: 'Создать категорию', icon: icon(Layers01Icon) },
  ].filter(({ label }) => {
    if (label === invite) return access.invites
    if (label === create) return access.channels
    if (label === serverSettings) return settings
    return access.owner
  })
  function group(label: string, kind: Channel['kind']) {
    const id = space?.id + label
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
          {access.channels &&
            action(create, Add01Icon, () => open(create, undefined, kind))}
        </div>
        {!collapsed[id] &&
          channels.data
            ?.filter((c) => c.kind === kind)
            .map((c) => (
              <Fragment key={c.id}>
                <div className="channelRow">
                  <button
                    className="channel"
                    ref={c.id === linkedVoice?.id ? revealVoice : undefined}
                    data-linked={c.id === linkedVoice?.id || undefined}
                    title={c.name}
                    aria-current={
                      c.id ===
                      (kind === 'voice' ? voiceChannel?.id : channel?.id)
                    }
                    onClick={() => select(c)}
                  >
                    {icon(
                      c.private
                        ? LockKeyIcon
                        : kind === 'voice'
                          ? VolumeHighIcon
                          : HashtagIcon,
                    )}
                    <span>{c.name}</span>
                    <ReadBadge
                      count={activity.channels.get(c.id)?.count}
                      mention={activity.channels.get(c.id)?.mention}
                    />
                  </button>
                  {(access.channels ||
                    access.roles ||
                    (!c.private && access.invites)) && (
                    <div className="channelTools">
                      {(c.private ? access.roles : access.invites) &&
                        action(
                          (c.private ? grant : invite) + ' · ' + c.name,
                          UserAdd01Icon,
                          () => open(c.private ? grant : invite, c),
                        )}
                      {(access.channels || access.roles) &&
                        action(
                          channelSettings + ' · ' + c.name,
                          Settings02Icon,
                          () => open(channelSettings, c),
                        )}
                    </div>
                  )}
                </div>
                {kind === 'voice' &&
                  (voiceChannel?.id === c.id ? (
                    <div ref={setVoiceRoster} />
                  ) : (
                    <VoiceRoster
                      people={previews?.[c.id]}
                      join
                      onWatch={(id) => {
                        setWatchOnJoin(id)
                        setVoiceChannel(c)
                        setNavigation(false)
                      }}
                      profiles={profiles}
                    />
                  ))}
              </Fragment>
            ))}
      </section>
    )
  }
  function failure(error: Error | null, retry: () => void) {
    return (
      error && (
        <div role="alert">
          {explain(error)} <button onClick={retry}>Повторить</button>
        </div>
      )
    )
  }
  return (
    <div
      className={'app ' + (glass ? 'glass' : 'flat')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || dialog || e.defaultPrevented) return
        if (navigation) setNavigation(false)
        else if (pinned) setPinned(false)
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
        <HeaderActions
          user={user}
          glass={glass}
          settings={() => open('Профиль')}
          endSession={endSession}
        />
      </header>
      {failure(spaces.error, () => spaces.refetch())}
      {!space ? (
        <div className="center">
          {spaces.isPending
            ? 'Загрузка серверов…'
            : !spaces.error && (
                <div className="panel">
                  <h1>Ваш первый сервер</h1>
                  <p>
                    Создайте свой сервер или присоединитесь по коду приглашения.
                  </p>
                  <button className="primary" onClick={() => open(add)}>
                    {add}
                  </button>
                </div>
              )}
        </div>
      ) : (
        <div className="layout">
          {navigation && (
            <button
              className="veil"
              aria-label="Закрыть навигацию"
              onClick={() => setNavigation(false)}
            />
          )}
          <div className="server-column">
            <nav className={navigation ? 'shown' : ''}>
              <div className="rail">
                {spaces.data?.map((s) => (
                  <button
                    key={s.id}
                    title={
                      voiceSpace === s.id
                        ? s.name + ' · Вы в голосовой комнате'
                        : s.name
                    }
                    aria-label={s.name}
                    aria-description={
                      voiceSpace === s.id ? 'Вы в голосовой комнате' : undefined
                    }
                    aria-current={space.id === s.id}
                    onClick={() => selectSpace(s.id)}
                  >
                    {s.logo ? (
                      <img src={'data:image/png;base64,' + s.logo} alt="" />
                    ) : (
                      Array.from(s.name).slice(0, 2).join('').toUpperCase()
                    )}
                    <ReadBadge count={activity.spaces.get(s.id)} />
                    {voiceSpace === s.id && (
                      <span className="voice-badge" aria-hidden>
                        <HugeiconsIcon
                          icon={VolumeHighIcon}
                          size={14}
                          strokeWidth={2.2}
                        />
                      </span>
                    )}
                  </button>
                ))}
                <hr />
                {action(add, Add01Icon, () => open(add))}
              </div>
              <aside>
                <div className="line top">
                  {actions.length > 0 ? (
                    <>
                      <ActionMenu
                        key={space.id}
                        glass={glass}
                        initial={false}
                        actions={actions}
                      >
                        <span title={space.name}>{space.name}</span>
                        {icon(ArrowDown01Icon)}
                      </ActionMenu>
                      {access.invites &&
                        action(invite, UserAdd01Icon, () => open(invite))}
                    </>
                  ) : (
                    <b className="spaceName" title={space.name}>
                      {space.name}
                    </b>
                  )}
                </div>
                {failure(channels.error, () => channels.refetch())}
                {group('Текстовые каналы', 'text')}
                {group('Голосовые каналы', 'voice')}
              </aside>
            </nav>
            <div ref={setVoiceDock} />
          </div>
          <main>
            <div className="bar">
              {action(
                'Навигация',
                Menu01Icon,
                () => setNavigation(true),
                'mobile',
              )}
              <div className="channelIdentity">
                <h1>
                  {channel &&
                    icon(channel.private ? LockKeyIcon : HashtagIcon, 22)}
                  <span>{channel?.name ?? space.name}</span>
                </h1>
                {channel && (
                  <div
                    className="channelOnline"
                    data-live={online?.id === channel.id}
                    title="Участники, у которых открыт этот канал"
                  >
                    {online?.id === channel.id
                      ? online.count + ' в сети'
                      : '— в сети'}
                  </div>
                )}
              </div>
              <div className="search" ref={searchButton}>
                {channel && search && (
                  <Search glass={glass} value={query} change={setQuery} />
                )}
                <ChannelTools
                  glass={glass}
                  tools={[
                    {
                      label: 'Уведомления',
                      icon: icon(Notification02Icon),
                      run: () => open('Уведомления'),
                      secondary: true,
                    },
                    {
                      label: 'Закреплённые сообщения',
                      icon: icon(PinIcon),
                      run: () => {
                        if (channel) {
                          closeSearch()
                          setPinned(!pinned)
                        }
                      },
                      pressed: pinned,
                      secondary: true,
                    },
                    {
                      label: 'Участники',
                      icon: icon(UserGroupIcon),
                      run: () => setMembers(!members),
                      pressed: members,
                    },
                    ...(channel
                      ? [
                          search
                            ? {
                                label: 'Закрыть поиск',
                                icon: icon(Cancel01Icon),
                                run: closeSearch,
                              }
                            : {
                                label: 'Поиск',
                                icon: icon(Search01Icon),
                                run: () => {
                                  setPinned(false)
                                  setSearch(true)
                                  requestAnimationFrame(() =>
                                    searchButton.current
                                      ?.querySelector('input')
                                      ?.focus(),
                                  )
                                },
                              },
                        ]
                      : []),
                  ]}
                />
              </div>
            </div>
            {voiceChannel && (
              <Suspense
                fallback={<div role="status">Загрузка голосовой комнаты…</div>}
              >
                <VoiceRoom
                  key={voiceChannel.id}
                  chatID={channel?.id ?? space.id}
                  watchOnJoin={watchOnJoin}
                  onWatch={() => setNavigation(false)}
                  channel={
                    channels.data?.find((c) => c.id === voiceChannel.id) ??
                    voiceChannel
                  }
                  server={
                    spaces.data?.find((s) => s.id === voiceChannel.space_id)
                      ?.name
                  }
                  preferences={preferences.values}
                  onVoiceSpace={setVoiceSpace}
                  dock={voiceDock}
                  roster={voiceRoster}
                  preview={previews?.[voiceChannel.id]}
                  glass={glass}
                  profiles={profiles}
                  profile={() => open('Профиль')}
                  voiceSettings={() =>
                    setDialog({ title: 'Профиль', voiceSettings: true })
                  }
                  close={() => setVoiceChannel(undefined)}
                />
              </Suspense>
            )}
            {channel ? (
              <Chat
                pinned={pinned}
                closePins={() => setPinned(false)}
                manage={access.channels}
                onOnline={setOnline}
                channels={channels.data ?? []}
                glass={glass}
                key={channel.id}
                user={user}
                channel={channel}
                members={people.data ?? []}
                query={query}
                clearSearch={() => setQuery('')}
                endSession={endSession}
                drafts={drafts}
              />
            ) : (
              <div className="empty">
                {channels.isPending
                  ? 'Загрузка каналов…'
                  : channels.error
                    ? failure(channels.error, () => channels.refetch())
                    : 'Нет доступных текстовых каналов'}
              </div>
            )}
          </main>
          {members && (
            <aside className="members">
              <div className="line">
                <b>Участники · {people.data?.length ?? 0}</b>
                {action('Обновить участников', ArrowDown01Icon, () =>
                  people.refetch(),
                )}
                {action('Закрыть участников', Cancel01Icon, () =>
                  setMembers(false),
                )}
              </div>
              {failure(people.error, () => people.refetch())}
              {people.data?.map((m) => (
                <div className="person" key={m.id}>
                  <Avatar name={m.display_name} avatar={m.avatar} />
                  <div>
                    <span style={{ color: m.color }}>{m.display_name}</span>
                    {m.role === 'owner' && <div className="hint">Владелец</div>}
                  </div>
                </div>
              ))}
            </aside>
          )}
        </div>
      )}
      {dialog?.title === serverSettings && space && settings && (
        <ServerSettings
          key={space.id}
          space={space}
          glass={glass}
          user={user}
          endSession={endSession}
          close={() => setDialog(undefined)}
          onDeleted={() => {
            setDialog(undefined)
            selectSpace('')
            for (const c of channels.data ?? []) drafts.remove(c.id)
            void client.cancelQueries({ queryKey: [user.id, 'spaces'] })
            client.setQueryData<Space[]>([user.id, 'spaces'], (old = []) =>
              old.filter((s) => s.id !== space.id),
            )
            void spaces.refetch()
          }}
        />
      )}
      {dialog?.title === invite && space && access.invites && (
        <InviteDialog
          quick
          key={space.id}
          space={space}
          glass={glass}
          close={() => setDialog(undefined)}
          endSession={endSession}
        />
      )}
      {dialog?.title === 'Профиль' && (
        <Suspense fallback={null}>
          <Profile
            user={user}
            initialVoice={dialog.voiceSettings}
            toggleGlass={toggle}
            glassReason={reason}
            profileSaved={profileSaved}
            preferences={preferences}
            glass={glass}
            close={() => setDialog(undefined)}
            endSession={endSession}
          />
        </Suspense>
      )}
      {activity.toaster}
      {dialog?.title === 'Уведомления' && (
        <Notifications
          activity={activity}
          spaces={spaces.data ?? []}
          close={() => setDialog(undefined)}
          select={(row) => {
            setDialog(undefined)
            selectSpace(row.space_id)
            setChannels((old) => ({ ...old, [row.space_id]: row.channel_id }))
          }}
        />
      )}
      {dialog &&
        dialog.title !== 'Уведомления' &&
        dialog.title !== 'Профиль' &&
        dialog.title !== serverSettings &&
        dialog.title !== invite && (
          <Dialogs
            key={dialog.inviteCode}
            glass={glass}
            dialog={dialog}
            user={user}
            space={space}
            members={people.data ?? []}
            close={() => setDialog(undefined)}
            endSession={endSession}
            selectSpace={(id) => {
              selectSpace(id)
              void spaces.refetch()
            }}
            removeChannel={(c) => {
              const key = [user.id, 'spaces/' + c.space_id + '/channels']
              void client.cancelQueries({ queryKey: key })
              client.setQueryData<Channel[]>(key, (old = []) =>
                old.filter((item) => item.id !== c.id),
              )
              drafts.remove(c.id)
              if (channel?.id === c.id) setQuery('')
              void channels.refetch()
            }}
            saveChannel={(c, created) => {
              const key = [user.id, 'spaces/' + c.space_id + '/channels']
              void client.cancelQueries({ queryKey: key })
              client.setQueryData<Channel[]>(key, (old = []) =>
                old.some((item) => item.id === c.id)
                  ? old.map((item) => (item.id === c.id ? c : item))
                  : [...old, c],
              )
              if (created) {
                setCollapsed({
                  ...collapsed,
                  [c.space_id +
                  (c.kind === 'text'
                    ? 'Текстовые каналы'
                    : 'Голосовые каналы')]: false,
                })
                if (c.kind === 'text') select(c)
              }
              void channels.refetch()
            }}
          />
        )}
    </div>
  )
}
