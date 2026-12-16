import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  DashboardSquare01Icon,
  UserGroupIcon,
  Shield01Icon,
  Link01Icon,
  SecurityCheckIcon,
  Delete02Icon,
  Cancel01Icon,
  Add01Icon,
} from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import {
  RoleList,
  RoleEditor,
  MemberRoles,
  type Role,
  type Permissions,
} from './Roles'
import {
  api,
  accessFor,
  ApiError,
  explain,
  useList,
  type Space,
  type User,
  type Member,
} from './api'
import { LogoField, useLogoField } from './LogoField'
import { DialogInput } from './DialogInput'
import { InviteLink } from './InviteLink'
import { Avatar } from './Chat'
import './server-settings.css'

export const serverSettings = 'Настройки сервера'
const pages = [
  ['Обзор', DashboardSquare01Icon],
  ['Участники', UserGroupIcon],
  ['Роли', Shield01Icon],
  ['Приглашения', Link01Icon],
  ['Модерация', SecurityCheckIcon],
  ['Удалить сервер', Delete02Icon],
] as const
type Page = (typeof pages)[number][0]
type Invite = { id: string; expires_at: string }
type Ban = Pick<User, 'id' | 'display_name'>
type Action = { label: string; description: string; run: () => Promise<void> }

function icon(shape: typeof Add01Icon, size = 18) {
  return (
    <HugeiconsIcon icon={shape} size={size} strokeWidth={1.7} aria-hidden />
  )
}
function Submit({
  glass,
  disabled,
  children,
}: {
  glass: boolean
  disabled: boolean
  children: ReactNode
}) {
  return (
    <div className="settingsFooter">
      {glass ? (
        <GlassButton
          type="submit"
          material="tinted"
          size="lg"
          className="min-w-36 bg-[#0A84FF] text-white"
          disabled={disabled}
        >
          {children}
        </GlassButton>
      ) : (
        <button className="settingsPrimary" disabled={disabled}>
          {children}
        </button>
      )}
    </div>
  )
}
function useSettingsList<T>(path: string, enabled: boolean) {
  return useQuery({
    queryKey: [path],
    enabled,
    queryFn: ({ signal }) => api<T[]>(path, undefined, 'GET', signal),
    staleTime: 0,
  })
}
export function ServerSettings({
  space,
  glass,
  user,
  close,
  endSession,
  onDeleted,
}: {
  space: Space
  glass: boolean
  user: User
  close: () => void
  endSession: () => void
  onDeleted: () => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const client = useQueryClient()
  const access = accessFor(space)
  const availablePages = pages.filter(
    ([label]) =>
      access.owner ||
      (label === 'Роли' && access.roles) ||
      (label === 'Приглашения' && access.invites),
  )
  const [page, setPage] = useState<Page>(availablePages[0][0])
  const [name, setName] = useState(space.name)
  const [description, setDescription] = useState(space.description ?? '')
  const logo = useLogoField(space.logo)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [action, setAction] = useState<Action>()
  const [filter, setFilter] = useState('')
  const [roleSearch, setRoleSearch] = useState('')
  const [editRole, setEditing] = useState<Role>()
  const [newInvite, setNewInvite] = useState<Invite & { code: string }>()
  const path = 'spaces/' + space.id
  const members = useList<Member>(user, path + '/members')
  const roles = useSettingsList<Role>(
    path + '/roles',
    page === 'Роли' || page === 'Участники',
  )
  const defaults = useQuery({
    queryKey: [path + '/roles/defaults'],
    enabled: page === 'Роли',
    queryFn: ({ signal }) =>
      api<Permissions>(path + '/roles/defaults', undefined, 'GET', signal),
  })
  const invites = useSettingsList<Invite>(
    path + '/invites',
    page === 'Приглашения',
  )
  const bans = useSettingsList<Ban>(path + '/bans', page === 'Модерация')
  const resources =
    page === 'Участники'
      ? [members, roles]
      : page === 'Роли'
        ? [roles, members, defaults]
        : page === 'Приглашения'
          ? [invites]
          : page === 'Модерация'
            ? [bans]
            : []
  const failed = resources.find((q) => q.isError)
  useEffect(() => {
    modal.current?.showModal()
  }, [])
  function navigate(next: Page) {
    setPage(next)
    setAction(undefined)
    setError('')
    setNotice('')
    setConfirmation('')
    setEditing(undefined)
  }
  async function run(work: () => Promise<void>) {
    if (busy) return
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await work()
      setAction(undefined)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_session')
        endSession()
      else setError(explain(err))
    } finally {
      setBusy(false)
    }
  }
  async function update() {
    const updated = await api<Space>(
      path,
      {
        name: name.trim(),
        description,
        logo: logo.logo === space.logo ? undefined : (logo.logo ?? ''),
      },
      'PATCH',
    )
    const key = [user.id, 'spaces']
    await client.cancelQueries({ queryKey: key })
    client.setQueryData<Space[]>(key, (old = []) =>
      old.map((s) => (s.id === space.id ? updated : s)),
    )
    close()
  }
  function remove(m: Member, ban: boolean) {
    setAction({
      label: ban ? 'Заблокировать' : 'Исключить',
      description: ban
        ? 'Участник «' +
          m.display_name +
          '» потеряет доступ к серверу и не сможет вернуться по приглашению до разблокировки.'
        : 'Участник «' +
          m.display_name +
          '» потеряет доступ к серверу. Он сможет вернуться по новому приглашению.',
      run: async () => {
        await api(
          path + (ban ? '/bans/' : '/members/') + m.id,
          undefined,
          ban ? 'POST' : 'DELETE',
        )
        await members.refetch()
      },
    })
  }
  const matched =
    members.data?.filter((m) =>
      m.display_name.toLowerCase().includes(filter.trim().toLowerCase()),
    ) ?? []
  function assign(member: Member, role: string, checked: boolean) {
    const ids = new Set(member.role_ids)
    if (checked) ids.add(role)
    else ids.delete(role)
    return run(async () => {
      await api(path + '/members/' + member.id, { role_ids: [...ids] }, 'PATCH')
      await members.refetch()
    })
  }
  async function refreshRoles() {
    await Promise.all([roles.refetch(), members.refetch()])
  }
  function renderPage() {
    switch (page) {
      case 'Обзор':
        return overview()
      case 'Участники':
        return participants()
      case 'Роли':
        return roleSettings()
      case 'Приглашения':
        return invitations()
      case 'Модерация':
        return moderation()
      case 'Удалить сервер':
        return deletion()
    }
  }
  function overview() {
    return (
      <form
        className="settingsStack"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim() && !logo.processing && !logo.logoError)
            void run(update)
        }}
      >
        <LogoField {...logo} disabled={busy} />
        <DialogInput
          name="name"
          label="Название сервера"
          clearLabel="Очистить название"
          placeholder="Например, Орбита"
          glass={glass}
          value={name}
          onValueChange={setName}
          required
          maxLength={80}
          disabled={busy}
        />
        <label className="grid gap-2 font-medium">
          Описание сервера
          <textarea
            className="settingsDescription"
            value={description}
            placeholder="Расскажите о сервере"
            disabled={busy}
            onChange={(e) =>
              setDescription([...e.target.value].slice(0, 1024).join(''))
            }
          />
        </label>
        <Submit
          glass={glass}
          disabled={busy || !name.trim() || logo.processing || !!logo.logoError}
        >
          {busy ? 'Сохраняем…' : 'Сохранить'}
        </Submit>
      </form>
    )
  }
  function participants() {
    return (
      <div className="settingsStack">
        <h3>Участники</h3>
        <input
          type="search"
          aria-label="Поиск участников"
          placeholder="Поиск по имени"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className="settingsList">
          {matched.map((m) => (
            <div key={m.id} className="settingsPerson">
              <Avatar name={m.display_name} />
              <div className="min-w-0 flex-1 wrap-anywhere">
                <b style={{ color: m.color }}>{m.display_name}</b>
                {m.role === 'owner' ? (
                  <p>Владелец</p>
                ) : (
                  <>
                    <MemberRoles
                      roles={roles.data ?? []}
                      member={m}
                      busy={busy}
                      assign={assign}
                    />
                    <div className="flex flex-wrap gap-x-4 text-xs">
                      <button disabled={busy} onClick={() => remove(m, false)}>
                        Исключить
                      </button>
                      <button
                        className="danger"
                        disabled={busy}
                        onClick={() => remove(m, true)}
                      >
                        Заблокировать
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
          {!matched.length && <p>Никого не нашли</p>}
        </div>
      </div>
    )
  }
  function roleSettings() {
    if (editRole)
      return (
        <RoleEditor
          access={access}
          defaultView={defaults.data?.can_view ?? true}
          glass={glass}
          busy={busy}
          role={editRole}
          change={setEditing}
          cancel={() => {
            setEditing(undefined)
            setError('')
          }}
          save={() =>
            run(async () => {
              const { id, ...body } = editRole
              if (id === 'defaults') {
                await api(
                  path + '/roles/defaults',
                  {
                    can_send: body.can_send,
                    can_voice: body.can_voice,
                    can_view: body.can_view,
                  },
                  'PATCH',
                )
                await defaults.refetch()
              } else {
                await api(
                  path + '/roles' + (id ? '/' + id : ''),
                  body,
                  id ? 'PATCH' : 'POST',
                )
                await refreshRoles()
                setRoleSearch('')
              }
              setEditing(undefined)
            })
          }
        />
      )
    return (
      <RoleList
        owner={access.owner}
        highestID={members.data?.find((m) => m.id === user.id)?.role_ids?.[0]}
        glass={glass}
        busy={busy}
        roles={roles.data ?? []}
        members={members.data ?? []}
        defaults={defaults.data!}
        edit={setEditing}
        search={roleSearch}
        setSearch={setRoleSearch}
        assign={assign}
        reorder={(role_ids) =>
          run(async () => {
            await api(path + '/roles/order', { role_ids }, 'PUT')
            await refreshRoles()
          })
        }
        duplicate={(body) =>
          run(async () => {
            await api(path + '/roles', body)
            await roles.refetch()
            setRoleSearch('')
            setNotice('Создана роль «' + body.name + '».')
          })
        }
        remove={(role) =>
          setAction({
            label: 'Удалить роль',
            description:
              'Роль «' +
              role.name +
              '» будет снята со всех участников. Остальные роли сохранятся.',
            run: async () => {
              await api(path + '/roles/' + role.id, undefined, 'DELETE')
              await refreshRoles()
            },
          })
        }
      />
    )
  }
  function invitations() {
    return (
      <div className="settingsStack">
        <h3>Приглашения</h3>
        <button
          className="settingsSecondary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const next = await api<Invite & { code: string }>(
                path + '/invites',
                {},
              )
              setNewInvite(next)
              await invites.refetch()
            })
          }
        >
          Создать одноразовый код
        </button>
        {newInvite && invites.data?.some((i) => i.id === newInvite.id) && (
          <div>
            <div className="settingsRow">
              <input
                className="settingsText"
                aria-label="Код приглашения"
                readOnly
                value={newInvite.code}
                onFocus={(e) => e.target.select()}
              />
              <button
                className="settingsLink"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(newInvite.code)
                    setNotice('Код скопирован.')
                  } catch {
                    setError('Выделите и скопируйте код вручную.')
                  }
                }}
              >
                Копировать
              </button>
            </div>
            <InviteLink key={newInvite.id} code={newInvite.code} />
            <p>
              Скопируйте ссылку или код до закрытия настроек. Они действуют один
              раз.
            </p>
          </div>
        )}
        <div className="settingsList">
          {invites.data?.map((i) => (
            <div className="settingsRow" key={i.id}>
              <div>
                <b>
                  {newInvite?.id === i.id
                    ? 'Новый код'
                    : 'Код №' + i.id.slice(0, 6)}
                </b>
                <p>
                  До{' '}
                  {new Date(i.expires_at).toLocaleString('ru', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </p>
              </div>
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  setAction({
                    label: 'Отозвать',
                    description:
                      'По этому коду больше нельзя будет войти на сервер.',
                    run: async () => {
                      await api(path + '/invites/' + i.id, undefined, 'DELETE')
                      await invites.refetch()
                    },
                  })
                }
              >
                Отозвать
              </button>
            </div>
          ))}
          {!invites.data?.length && <p>Нет активных приглашений.</p>}
        </div>
      </div>
    )
  }
  function moderation() {
    return (
      <div className="settingsStack">
        <h3>Модерация</h3>
        <p>
          Заблокированные пользователи не могут вернуться на сервер по
          приглашению.
        </p>
        <div className="settingsList">
          {bans.data?.map((m) => (
            <div key={m.id} className="settingsRow">
              <b className="wrap-anywhere">{m.display_name}</b>
              <button
                className="settingsLink"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api(path + '/bans/' + m.id, undefined, 'DELETE')
                    await bans.refetch()
                  })
                }
              >
                Разблокировать
              </button>
            </div>
          ))}
          {!bans.data?.length && <p>Нет заблокированных пользователей.</p>}
        </div>
      </div>
    )
  }
  function deletion() {
    return (
      <form
        className="settingsStack"
        onSubmit={(e) => {
          e.preventDefault()
          if (confirmation === space.name)
            void run(async () => {
              await api(path, { name: confirmation }, 'DELETE')
              onDeleted()
            })
        }}
      >
        <h3>Удалить сервер</h3>
        <p>
          Все каналы, сообщения и приглашения будут удалены без возможности
          восстановления.
        </p>
        <label className="grid gap-3 wrap-anywhere">
          Для подтверждения введите «{space.name}»
          <input
            className="settingsText"
            autoComplete="off"
            disabled={busy}
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
        </label>
        <div className="settingsFooter">
          <button
            type="button"
            className="settingsSecondary"
            disabled={busy}
            onClick={() => navigate('Обзор')}
          >
            Отмена
          </button>
          <button
            type="submit"
            className="settingsDanger"
            disabled={busy || confirmation !== space.name}
          >
            {busy ? 'Удаляем…' : 'Удалить сервер'}
          </button>
        </div>
      </form>
    )
  }
  return (
    <dialog
      className="serverDialog serverSettings"
      ref={modal}
      aria-labelledby="server-title"
      onCancel={(e) => {
        if (busy || action || editRole) {
          e.preventDefault()
          if (!busy) {
            if (action) setAction(undefined)
            else setEditing(undefined)
            setError('')
          }
        }
      }}
      onClose={close}
    >
      <div className="line">
        <b id="server-title">{serverSettings}</b>
        <button
          type="button"
          className="tool"
          aria-label="Закрыть"
          onClick={close}
          disabled={busy}
        >
          {icon(Cancel01Icon, 19)}
        </button>
      </div>
      <div className="settingsColumns">
        <div
          role="group"
          aria-label="Разделы настроек сервера"
          className="settingsNav"
        >
          {availablePages.map(([label, shape]) => (
            <button
              type="button"
              key={label}
              aria-current={page === label ? 'page' : undefined}
              className={label === 'Удалить сервер' ? 'danger' : ''}
              disabled={busy}
              onClick={() => navigate(label)}
            >
              {icon(shape)}
              {label}
            </button>
          ))}
        </div>
        <div className="settingsBody">
          {action ? (
            <div className="settingsStack">
              <h3>{action.label}?</h3>
              <p>{action.description}</p>
              <div className="settingsFooter">
                <button
                  disabled={busy}
                  className="settingsSecondary"
                  onClick={() => {
                    setAction(undefined)
                    setError('')
                  }}
                >
                  Отмена
                </button>
                <button
                  className="settingsDanger"
                  disabled={busy}
                  onClick={() => run(action.run)}
                >
                  {action.label}
                </button>
              </div>
            </div>
          ) : failed ? (
            <div role="alert">
              {explain(failed.error)}{' '}
              <button className="underline" onClick={() => failed.refetch()}>
                Повторить
              </button>
            </div>
          ) : resources.some((q) => q.isPending) ? (
            <p role="status">Загрузка…</p>
          ) : (
            renderPage()
          )}
          {error && <div role="alert">{error}</div>}
          {notice && <p role="status">{notice}</p>}
        </div>
      </div>
    </dialog>
  )
}
