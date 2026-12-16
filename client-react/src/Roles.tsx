import { useState, type PointerEvent } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon,
  Message01Icon,
  DashboardSquare01Icon,
  ArrowRight01Icon,
  DragDropVerticalIcon,
  PencilEdit02Icon,
  Search01Icon,
  Shield01Icon,
  UserGroupIcon,
  UserIcon,
} from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassAccordionBasic } from './components/glass-accordion-basic'
import { GlassTabsBasic } from './components/glass-tabs-basic'
import { GlassMenuBasic } from './components/glass-menu-basic'
import { DialogInput } from './DialogInput'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import type { Member, accessFor } from './api'
import './roles.css'

export type Permissions = {
  can_view: boolean | null
  manage_channels?: boolean
  manage_roles?: boolean
  manage_invites?: boolean
  can_send: boolean | null
  can_voice: boolean | null
}
export type Role = Permissions & { id: string; name: string; color: string }
type Assign = (member: Member, roleID: string, checked: boolean) => void
const colors = [
  '#78A9FF',
  '#55D4D0',
  '#5CD891',
  '#E9CC56',
  '#FF985D',
  '#FF7083',
  '#F071C0',
  '#B491FF',
  '#ABB3C1',
]
function icon(shape: typeof Add01Icon, size = 18) {
  return (
    <HugeiconsIcon icon={shape} size={size} strokeWidth={1.8} aria-hidden />
  )
}
export function MemberRoles({
  roles,
  member,
  busy,
  assign,
}: {
  roles: Role[]
  member: Member
  busy: boolean
  assign: Assign
}) {
  const selected = roles.filter((r) => member.role_ids?.includes(r.id))
  return roles.length ? (
    <details className="memberRoles">
      <summary aria-label={'Роли · ' + member.display_name}>
        {selected.map((r) => r.name).join(', ') || 'Участник'}
      </summary>
      {roles.map((r) => (
        <label key={r.id}>
          <input
            type="checkbox"
            disabled={busy}
            checked={member.role_ids?.includes(r.id) ?? false}
            onChange={(e) => assign(member, r.id, e.target.checked)}
          />
          <span style={{ color: r.color }}>{r.name}</span>
        </label>
      ))}
    </details>
  ) : (
    <p>Участник</p>
  )
}

function copyOf(role: Role, roles: Role[]) {
  const names = new Set(roles.map((r) => r.name.toLowerCase()))
  const { name, id: _id, ...settings } = role
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' (копия)' : ' (копия ' + i + ')'
    const next =
      [...name]
        .slice(0, 40 - suffix.length)
        .join('')
        .trimEnd() + suffix
    if (!names.has(next.toLowerCase())) return { name: next, ...settings }
  }
}

type ListProps = {
  owner: boolean
  highestID?: string
  roles: Role[]
  members: Member[]
  defaults: Permissions
  glass: boolean
  busy: boolean
  search: string
  setSearch: (value: string) => void
  edit: (role: Role) => void
  duplicate: (body: Omit<Role, 'id'>) => void
  remove: (role: Role) => void
  reorder: (ids: string[]) => void
  assign: Assign
}
export function RoleList({
  owner,
  highestID,
  roles,
  members,
  defaults,
  glass,
  busy,
  search,
  setSearch,
  edit,
  remove,
  duplicate,
  reorder,
  assign,
}: ListProps) {
  const [expanded, setExpanded] = useState('')
  const [drag, setDrag] = useState<{ from: number; to: number }>()
  const matches = roles.filter((r) =>
    r.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  const counts = new Map<string, number>()
  for (const m of members)
    for (const id of m.role_ids ?? []) counts.set(id, (counts.get(id) ?? 0) + 1)
  const highest = roles.findIndex((r) => r.id === highestID)
  const canMove = owner && !busy && !search.trim() && roles.length > 1
  function move(from: number, to: number) {
    setDrag(undefined)
    if (!canMove || from === to || to < 0 || to >= roles.length) return
    const ids = roles.map((r) => r.id)
    ids.splice(to, 0, ids.splice(from, 1)[0])
    reorder(ids)
  }
  function track(e: PointerEvent<HTMLButtonElement>) {
    if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const list = e.currentTarget.closest('.roleRows')!
    const bounds = list.getBoundingClientRect()
    if (e.clientY < bounds.top + 22) list.scrollTop -= 14
    if (e.clientY > bounds.bottom - 22) list.scrollTop += 14
    const rows = Array.from(list.querySelectorAll('.roleRow'))
    const target = rows.findIndex(
      (row) => row.getBoundingClientRect().bottom > e.clientY,
    )
    setDrag({ ...drag, to: target < 0 ? rows.length - 1 : target })
  }
  const create = () =>
    edit({
      id: '',
      name: '',
      color: colors[roles.length % colors.length],
      can_view: null,
      manage_channels: false,
      manage_roles: false,
      manage_invites: false,
      can_send: null,
      can_voice: null,
    })
  const searchProps = {
    'aria-label': 'Поиск роли',
    placeholder: 'Поиск роли',
    value: search,
  }
  return (
    <div className="rolePane">
      <div>
        <h3>Роли</h3>
        <p>Объединяйте участников в группы и настраивайте их права.</p>
      </div>
      <button
        className="defaultRole"
        disabled={busy || !owner}
        onClick={() =>
          edit({
            ...defaults,
            id: 'defaults',
            name: '@everyone',
            color: colors[8],
          })
        }
      >
        <span className="everyoneIcon">{icon(UserGroupIcon, 21)}</span>
        <span>
          <b>Права по умолчанию</b>
          <small>@everyone · для всех участников сервера</small>
        </span>
        {icon(ArrowRight01Icon)}
      </button>
      <div className="roleTools">
        {glass ? (
          <GlassInput
            {...searchProps}
            className="w-full min-w-0"
            start={icon(Search01Icon)}
            clearLabel="Очистить поиск"
            onValueChange={setSearch}
          />
        ) : (
          <input
            type="search"
            {...searchProps}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        {glass ? (
          <GlassButton
            material="tinted"
            className="bg-[#0A84FF] text-white"
            disabled={busy}
            onClick={create}
          >
            Создать роль
          </GlassButton>
        ) : (
          <button className="settingsPrimary" disabled={busy} onClick={create}>
            Создать роль
          </button>
        )}
      </div>
      <p>
        {!owner
          ? 'Можно изменять и удалять роли ниже вашей высшей роли.'
          : search.trim()
            ? 'Очистите поиск, чтобы менять порядок ролей.'
            : 'Цвет имени задаёт верхняя роль участника. Перетаскивайте роли, чтобы изменить их приоритет.'}
      </p>
      <div className="roleHeader">
        <b>Роли · {matches.length}</b>
        <span>Участники</span>
      </div>
      <div className="roleRows">
        {matches.map((role, index) => {
          const locked =
            busy || (!owner && (highest < 0 || roles.indexOf(role) <= highest))
          const open = expanded === role.id
          const count = counts.get(role.id) ?? 0
          return (
            <div key={role.id} className="roleEntry">
              <div
                className="roleRow"
                data-dragging={drag?.from === index || undefined}
                data-drop={
                  drag && drag.to === index && drag.from !== index
                    ? drag.from > index
                      ? 'before'
                      : 'after'
                    : undefined
                }
              >
                <button
                  className="roleGrip"
                  aria-label={'Переместить роль · ' + role.name}
                  title="Перетащите или нажмите ↑ и ↓"
                  disabled={!canMove}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault()
                      move(index, index + (e.key === 'ArrowUp' ? -1 : 1))
                    } else if (e.key === 'Escape') setDrag(undefined)
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    setExpanded('')
                    setDrag({ from: index, to: index })
                  }}
                  onPointerMove={track}
                  onPointerUp={() => {
                    if (drag) move(drag.from, drag.to)
                  }}
                  onLostPointerCapture={() => setDrag(undefined)}
                >
                  {icon(DragDropVerticalIcon, 16)}
                </button>
                <button
                  className="roleName"
                  disabled={locked}
                  onClick={() => edit(role)}
                  title={role.name}
                >
                  <span style={{ color: role.color }}>
                    {icon(Shield01Icon, 20)}
                  </span>
                  <b>{role.name}</b>
                </button>
                <button
                  className="roleCount"
                  aria-expanded={open}
                  aria-label={'Участники роли · ' + role.name + ' · ' + count}
                  onClick={() => setExpanded(open ? '' : role.id)}
                >
                  {count}
                  {icon(UserIcon, 16)}
                </button>
                <button
                  className="tool"
                  aria-label={'Изменить роль · ' + role.name}
                  disabled={locked}
                  onClick={() => edit(role)}
                >
                  {icon(PencilEdit02Icon, 17)}
                </button>
                <GlassMenuBasic
                  glass={glass}
                  disabled={locked}
                  label={'Действия с ролью · ' + role.name}
                  duplicateLabel="Дублировать роль"
                  copy={() => duplicate(copyOf(role, roles))}
                  remove={() => remove(role)}
                />
              </div>
              {open && (
                <div
                  className="roleMembers"
                  role="group"
                  aria-label={'Состав роли · ' + role.name}
                >
                  {members
                    .filter((m) => m.role === 'member')
                    .map((m) => (
                      <label key={m.id}>
                        <input
                          type="checkbox"
                          checked={m.role_ids?.includes(role.id) ?? false}
                          disabled={busy || !owner}
                          onChange={(e) => assign(m, role.id, e.target.checked)}
                        />
                        {m.display_name}
                      </label>
                    ))}
                  {!members.some((m) => m.role === 'member') && (
                    <p>На сервере пока нет других участников.</p>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {!matches.length && (
          <p className="roleEmpty">
            {roles.length
              ? 'Ролей с таким названием нет.'
              : 'Создайте первую роль, чтобы назначить её участникам.'}
          </p>
        )}
      </div>
    </div>
  )
}

const choices = [
  { value: 'inherit', label: 'Наследовать' },
  { value: 'yes', label: 'Разрешить' },
  { value: 'no', label: 'Запретить' },
] as const
const permissions = {
  server: [
    [
      'can_view',
      'Просматривать каналы',
      'Открывает обычные каналы. Для приватных нужен отдельный доступ.',
    ],
    [
      'manage_channels',
      'Управление каналами',
      'Позволяет создавать каналы, а также изменять и удалять доступные каналы.',
    ],
  ],
  members: [
    [
      'manage_roles',
      'Управлять ролями',
      'Позволяет создавать роли, изменять и удалять роли ниже своей высшей роли, а также настраивать права доступа к видимым каналам.',
    ],
    [
      'manage_invites',
      'Управлять приглашениями',
      'Позволяет создавать и отзывать ссылки-приглашения на сервер.',
    ],
  ],
} as const

export function RoleEditor({
  access,
  defaultView,
  role,
  glass,
  busy,
  change,
  save,
  cancel,
}: {
  access: ReturnType<typeof accessFor>
  defaultView: boolean
  role: Role
  glass: boolean
  busy: boolean
  change: (role: Role) => void
  save: () => void
  cancel: () => void
}) {
  const base = role.id === 'defaults'
  const disabled = busy || !role.name.trim()
  function renderPermissions(group: keyof typeof permissions) {
    return (
      <div className="rolePermissions">
        {permissions[group].map(([key, label, description]) => {
          if (base && key !== 'can_view') return null
          const checked = role[key] ?? (key === 'can_view' && defaultView)
          const disabled =
            busy ||
            (key === 'manage_channels' && !access.channels) ||
            (key === 'manage_invites' && !access.invites)
          const toggle = (value: boolean) => change({ ...role, [key]: value })
          return (
            <div key={key} className="rolePermission">
              {glass ? (
                <Switch
                  theme="dark"
                  labelSide="left"
                  label={label}
                  checked={checked}
                  disabled={disabled}
                  onChange={toggle}
                />
              ) : (
                <label>
                  {label}
                  <input
                    type="checkbox"
                    role="switch"
                    checked={checked}
                    disabled={disabled}
                    onChange={(e) => toggle(e.target.checked)}
                  />
                </label>
              )}
              <p>{description}</p>
              {key === 'can_view' &&
                !base &&
                (role.can_view == null ? (
                  <small>Наследуется от @everyone</small>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => change({ ...role, can_view: null })}
                  >
                    Наследовать от @everyone
                  </button>
                ))}
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <form
      className="settingsStack roleEditor"
      onSubmit={(e) => {
        e.preventDefault()
        if (!disabled) save()
      }}
    >
      <div>
        <h3>
          {base
            ? 'Права по умолчанию'
            : role.id
              ? 'Изменить роль'
              : 'Новая роль'}
        </h3>
        <p>
          {base
            ? '@everyone · эти права действуют, если у участника нет исключений в других ролях. Владелец сохраняет все права.'
            : 'Права управления суммируются. Остальные права определяет высшая роль с явным правилом.'}
        </p>
      </div>
      <div className="settingsStack roleEditorScroll">
        {!base && (
          <div className="roleIdentity">
            <DialogInput
              glass={glass}
              name="role"
              label="Название роли"
              clearLabel="Очистить название"
              placeholder="Например, Модератор"
              value={role.name}
              maxLength={40}
              onValueChange={(name) => change({ ...role, name })}
              disabled={busy}
              required
            />
            <div>
              <div className="flex items-center justify-between gap-3">
                <b className="shrink-0">Цвет роли</b>
                <span
                  className="truncate font-semibold"
                  style={{ color: role.color }}
                >
                  {role.name || 'Пример имени'}
                </span>
              </div>
              <div className="roleColors">
                {colors.map((color) => (
                  <button
                    type="button"
                    key={color}
                    disabled={busy}
                    style={{ backgroundColor: color }}
                    aria-label={'Цвет ' + color}
                    aria-pressed={role.color.toUpperCase() === color}
                    onClick={() => change({ ...role, color })}
                  />
                ))}
                <input
                  aria-label="Свой цвет"
                  type="color"
                  disabled={busy}
                  value={role.color}
                  onChange={(e) => change({ ...role, color: e.target.value })}
                />
              </div>
            </div>
          </div>
        )}
        <div className="permissionGroups">
          <GlassAccordionBasic
            glass={glass}
            sections={[
              {
                value: 'server',
                title: 'Сервер',
                hint: base
                  ? 'Просмотр каналов'
                  : 'Просмотр и управление каналами',
                icon: icon(DashboardSquare01Icon),
                content: renderPermissions('server'),
              },
              ...(base
                ? []
                : [
                    {
                      value: 'members',
                      title: 'Участники',
                      hint: 'Роли и приглашения',
                      icon: icon(UserGroupIcon),
                      content: renderPermissions('members'),
                    },
                  ]),
              {
                value: 'communication',
                title: 'Общение',
                hint: 'Сообщения и голосовые каналы',
                icon: icon(Message01Icon),
                content: (
                  <div className="roleCommunication">
                    {(['can_send', 'can_voice'] as const).map((key) => {
                      const label =
                        key === 'can_send'
                          ? 'Отправлять сообщения'
                          : 'Входить в голосовые каналы'
                      return (
                        <div key={key}>
                          <b>{label}</b>
                          <GlassTabsBasic
                            glass={glass}
                            disabled={busy}
                            label={label}
                            name={key}
                            options={base ? choices.slice(1) : choices}
                            value={
                              role[key] === null
                                ? 'inherit'
                                : role[key]
                                  ? 'yes'
                                  : 'no'
                            }
                            onValueChange={(v) =>
                              change({
                                ...role,
                                [key]: v === 'inherit' ? null : v === 'yes',
                              })
                            }
                          />
                        </div>
                      )
                    })}
                  </div>
                ),
              },
            ]}
          />
        </div>
      </div>
      {/* Keep the moving actions out of the accordion's cached backdrop. */}
      <div className="settingsFooter" data-glass-skip="">
        <button
          className="settingsSecondary"
          type="button"
          disabled={busy}
          onClick={cancel}
        >
          Отмена
        </button>
        {glass ? (
          <GlassButton
            type="submit"
            material="tinted"
            className="bg-[#0A84FF] text-white"
            disabled={disabled}
          >
            Сохранить
          </GlassButton>
        ) : (
          <button disabled={disabled} className="settingsPrimary">
            Сохранить
          </button>
        )}
      </div>
    </form>
  )
}
