import { useState, useRef, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Cancel01Icon,
  ArrowDown01Icon,
  Link01Icon,
  Copy01Icon,
} from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { api, ApiError, explain, type Space } from './api'
import type { Role } from './Roles'
import './invites.css'

export function inviteFromHash(hash: string) {
  const params = new URLSearchParams(hash.slice(1))
  return params.get('i') || params.get('invite')
}
export function inviteFromInput(value: string) {
  try {
    const url = new URL(value)
    if (url.origin === location.origin) return inviteFromHash(url.hash) || value
  } catch {
    /* A bare code. */
  }
  return value
}

// Stay connected even when the guest has no visible text channels.
export function useTemporaryPresence(active: boolean, user: string) {
  useEffect(() => {
    if (!active) return
    let socket: WebSocket
    let retry: number
    function connect() {
      const url = new URL('/v1/events?temporary=1', location.href)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      socket = new WebSocket(url)
      socket.onclose = () => {
        retry = window.setTimeout(connect, 2000)
      }
    }
    connect()
    return () => {
      clearTimeout(retry)
      socket.onclose = null
      socket.close()
    }
  }, [active, user])
}

type Options = {
  expires_minutes: number
  max_uses: number
  role_ids: string[]
  temporary: boolean
}
export type Invite = Options & {
  id: string
  expires_at: string | null
  uses: number
}
type Generated = Invite & { code: string }
const durations = [
  ['30', '30 минут'],
  ['60', '1 час'],
  ['360', '6 часов'],
  ['720', '12 часов'],
  ['1440', '1 день'],
  ['10080', '7 дней'],
  ['43200', '30 дней'],
  ['0', 'Бессрочно'],
]
const limits = [
  ['0', 'Без ограничений'],
  ['1', '1 раз'],
  ['5', '5 раз'],
  ['10', '10 раз'],
  ['25', '25 раз'],
  ['50', '50 раз'],
  ['100', '100 раз'],
]
const defaults: Options = {
  expires_minutes: 43200,
  max_uses: 0,
  role_ids: [],
  temporary: false,
}
export function inviteSummary(invite: Invite) {
  const expiry = invite.expires_at
    ? 'До ' +
      new Date(invite.expires_at).toLocaleString('ru', {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : 'Бессрочно'
  const usage = invite.max_uses
    ? 'Вступили ' + invite.uses + ' из ' + invite.max_uses
    : 'Без лимита'
  return [
    expiry,
    usage,
    invite.temporary ? 'Временный доступ' : '',
    invite.role_ids?.length
      ? 'Ролей при входе · ' + invite.role_ids.length
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function CopyField({
  label,
  value,
  code = false,
}: {
  label: string
  value: string
  code?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [manual, setManual] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div>
      <div className={code ? 'inviteCode' : 'inviteAddress'}>
        <input
          ref={input}
          aria-label={label}
          value={value}
          readOnly
          onFocus={(e) => e.target.select()}
        />
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              setCopied(true)
              setManual(false)
            } catch {
              input.current?.select()
              setManual(true)
            }
          }}
        >
          {copied ? 'Скопировано' : code ? 'Копировать код' : 'Копировать'}
        </button>
      </div>
      {manual && <p role="status">Нажмите Ctrl+C или ⌘C, чтобы скопировать.</p>}
    </div>
  )
}

function inviteURL(code: string) {
  return location.origin + '/#i=' + code
}

export function InviteCopyActions({
  path,
  disabled,
  endSession,
}: {
  path: string
  disabled: boolean
  endSession: () => void
}) {
  const [pending, setPending] = useState(false)
  const [copied, setCopied] = useState('')
  const [manual, setManual] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(''), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  async function copy(kind: 'Ссылка' | 'Код') {
    if (pending) return
    setPending(true)
    setError('')
    setManual('')
    setCopied('')
    try {
      const { code } = await api<{ code: string }>(path + '/copy', {})
      const value = kind === 'Ссылка' ? inviteURL(code) : code
      try {
        await navigator.clipboard.writeText(value)
        setCopied(kind)
      } catch {
        setManual(value)
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_session')
        endSession()
      else setError(explain(err))
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="inviteCopyActions">
      {(['Ссылка', 'Код'] as const).map((kind) => {
        const label = kind === 'Ссылка' ? 'Копировать ссылку' : 'Копировать код'
        return (
          <button
            type="button"
            key={kind}
            data-copied={copied === kind || undefined}
            aria-label={label}
            title={label}
            disabled={disabled || pending}
            onClick={() => void copy(kind)}
          >
            <HugeiconsIcon
              icon={kind === 'Ссылка' ? Link01Icon : Copy01Icon}
              size={16}
              aria-hidden
            />
            {copied === kind ? 'Готово' : kind}
          </button>
        )
      })}
      {copied && (
        <span className="sr-only" role="status">
          {copied === 'Ссылка' ? 'Ссылка скопирована' : 'Код скопирован'}
        </span>
      )}
      {manual && (
        <input
          aria-label="Скопируйте вручную"
          className="settingsText"
          readOnly
          autoFocus
          value={manual}
          onFocus={(e) => e.target.select()}
        />
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  )
}

export function InviteDialog({
  space,
  glass,
  initial,
  quick = false,
  close,
  endSession,
  onCreated,
}: {
  space: Space
  glass: boolean
  initial?: Invite | null
  quick?: boolean
  close: () => void
  endSession: () => void
  onCreated?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [options, setOptions] = useState<Options>(() =>
    initial
      ? {
          expires_minutes: initial.expires_minutes,
          max_uses: initial.max_uses,
          temporary: initial.temporary,
          role_ids: initial.role_ids,
        }
      : defaults,
  )
  const [result, setResult] = useState<Generated>()
  const [editing, setEditing] = useState(!quick)
  const requested = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const owner = space.role === 'owner'
  const path = 'spaces/' + space.id
  const roles = useQuery({
    queryKey: [path + '/roles'],
    enabled: owner && editing,
    queryFn: ({ signal }) =>
      api<Role[]>(path + '/roles', undefined, 'GET', signal),
  })
  const replace = result?.id ?? initial?.id
  useEffect(() => {
    dialog.current?.showModal()
    if (quick && !requested.current) {
      requested.current = true
      void generate()
    }
  }, [])
  function cancel() {
    if (busy && editing) return
    if (editing && result) {
      setOptions({
        expires_minutes: result.expires_minutes,
        max_uses: result.max_uses,
        temporary: result.temporary,
        role_ids: result.role_ids,
      })
      setError('')
      setEditing(false)
    } else close()
  }
  async function generate() {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const next = await api<Pick<Generated, 'code' | 'id' | 'expires_at'>>(
        path + '/invites',
        {
          ...options,
          replace_id: replace,
          quick: quick && !replace ? true : undefined,
        },
      )
      setResult({ ...options, ...next, uses: 0 })
      setEditing(false)
      onCreated?.()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_session')
        endSession()
      else setError(explain(err))
    } finally {
      setBusy(false)
    }
  }
  function choice(
    key: 'expires_minutes' | 'max_uses',
    label: string,
    values: string[][],
  ) {
    const value = String(options[key])
    function change(v: string | null) {
      if (v !== null) setOptions({ ...options, [key]: Number(v) })
    }
    return glass ? (
      <GlassSelect
        label={label}
        disabled={busy}
        value={value}
        options={values.map(([value, label]) => ({ value, label }))}
        onValueChange={change}
        tempo="quick"
        className="w-full! min-w-0"
      />
    ) : (
      <label className="grid gap-2">
        {label}
        <select
          disabled={busy}
          value={value}
          onChange={(e) => change(e.target.value)}
        >
          {values.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
    )
  }
  const selected = options.role_ids
  const toggle = (temporary: boolean) => setOptions({ ...options, temporary })
  const action = busy
    ? 'Создаём…'
    : replace
      ? 'Создать новую ссылку'
      : 'Создать ссылку'
  return (
    <dialog
      className="serverDialog inviteDialog"
      ref={dialog}
      aria-labelledby="invite-title"
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }}
    >
      <div className="line">
        <b id="invite-title">
          {editing ? 'Параметры приглашения' : 'Приглашение на сервер'}
        </b>
        <button
          className="tool"
          aria-label="Закрыть"
          type="button"
          disabled={busy && editing}
          onClick={close}
        >
          <HugeiconsIcon icon={Cancel01Icon} size={19} aria-hidden />
        </button>
      </div>
      <p className="inviteServer">
        <HugeiconsIcon icon={Link01Icon} size={15} aria-hidden />
        {space.name}
      </p>
      {editing ? (
        <form
          className="settingsStack"
          onSubmit={(e) => {
            e.preventDefault()
            void generate()
          }}
        >
          <div className="inviteChoices">
            {choice('expires_minutes', 'Срок действия', durations)}
            {choice('max_uses', 'Число использований', limits)}
          </div>
          {owner && (
            <div>
              <b>Роли при вступлении</b>{' '}
              <span className="hint">· необязательно</span>
              {roles.isError ? (
                <p role="alert">
                  Не удалось загрузить роли.{' '}
                  <button
                    type="button"
                    className="settingsLink"
                    onClick={() => void roles.refetch()}
                  >
                    Повторить
                  </button>
                </p>
              ) : !roles.data?.length ? (
                <p>
                  {roles.isPending
                    ? 'Загружаем роли…'
                    : 'На сервере пока нет ролей.'}
                </p>
              ) : (
                <details className="inviteRoles">
                  <summary>
                    <span>
                      {selected.length
                        ? roles.data
                            .filter((r) => selected.includes(r.id))
                            .map((r) => r.name)
                            .join(', ')
                        : 'Выберите роли'}
                    </span>
                    <HugeiconsIcon
                      icon={ArrowDown01Icon}
                      size={16}
                      aria-hidden
                    />
                  </summary>
                  <div>
                    {roles.data.map((r) => (
                      <label key={r.id}>
                        <input
                          type="checkbox"
                          checked={selected.includes(r.id)}
                          disabled={busy}
                          onChange={(e) =>
                            setOptions({
                              ...options,
                              temporary: false,
                              role_ids: e.target.checked
                                ? [...selected, r.id]
                                : selected.filter((id) => id !== r.id),
                            })
                          }
                        />
                        <span style={{ color: r.color }}>{r.name}</span>
                      </label>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}
          <div className="inviteTemporary">
            {glass ? (
              <Switch
                theme="dark"
                labelSide="left"
                label="Временное членство"
                checked={options.temporary}
                disabled={busy || selected.length > 0}
                onChange={toggle}
              />
            ) : (
              <label>
                Временное членство
                <input
                  type="checkbox"
                  role="switch"
                  checked={options.temporary}
                  disabled={busy || selected.length > 0}
                  onChange={(e) => toggle(e.target.checked)}
                />
              </label>
            )}
            <p>
              {selected.length
                ? 'Выбранные роли сразу сделают членство постоянным.'
                : 'Гости без роли покинут сервер примерно через минуту после отключения. Назначение роли сохранит доступ.'}
            </p>
          </div>
          {replace && (
            <p>
              После создания новой ссылки предыдущая ссылка и код перестанут
              действовать.
            </p>
          )}
          {error && <div role="alert">{error}</div>}
          <div className="settingsFooter" data-glass-skip="">
            <button
              type="button"
              className="settingsSecondary"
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
                disabled={busy}
              >
                {action}
              </GlassButton>
            ) : (
              <button className="settingsPrimary" disabled={busy}>
                {action}
              </button>
            )}
          </div>
        </form>
      ) : !result ? (
        error ? (
          <div className="settingsStack">
            <p role="alert">{error}</p>
            <button className="settingsLink" onClick={() => void generate()}>
              Повторить
            </button>
          </div>
        ) : (
          <p role="status">Получаем ссылку…</p>
        )
      ) : (
        <div key={result.id} className="settingsStack">
          <div>
            <b>Ссылка-приглашение</b>
            <CopyField
              label="Ссылка-приглашение"
              value={inviteURL(result.code)}
            />
            <p>{inviteSummary(result)}</p>
          </div>
          <div>
            <b>Код приглашения</b>
            <CopyField label="Код приглашения" value={result.code} code />
          </div>
          <button
            type="button"
            className="settingsLink self-start"
            onClick={() => setEditing(true)}
          >
            Изменить ссылку-приглашение
          </button>
        </div>
      )}
    </dialog>
  )
}
