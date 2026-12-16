import { useEffect, useRef, useState } from 'react'
import {
  api,
  accessFor,
  ApiError,
  explain,
  type Channel,
  type Member,
  type Space,
  type User,
} from './api'
import { LogoField, useLogoField } from './LogoField'
import { GlassActionButton } from '@/components/liquid-glass'
import { DialogInput } from './DialogInput'
import { GlassMenuBasic } from './components/glass-menu-basic'
import { InviteLink } from './InviteLink'
import { ChannelFields } from './ChannelFields'
import { GlassTabsBasic, serverModes } from './components/glass-tabs-basic'
import { HugeiconsIcon } from '@hugeicons/react'
import { Cancel01Icon } from '@hugeicons/core-free-icons'
import './server-dialog.css'

const sections = [
  { value: 'overview', label: 'Обзор' },
  { value: 'permissions', label: 'Права доступа' },
] as const

export const invite = 'Пригласить на сервер'
export const create = 'Создать канал'
export const add = 'Добавить сервер'
export const channelSettings = 'Настройки канала'
export const grant = 'Выдать доступ'
export type Dialog = {
  title: string
  inviteCode?: string
  target?: Channel
  kind?: Channel['kind']
}
type Props = {
  glass: boolean
  dialog: Dialog
  user: User
  space?: Space
  members: Member[]
  close: () => void
  selectSpace: (id: string) => void
  removeChannel: (channel: Channel) => void
  saveChannel: (channel: Channel, created: boolean) => void
  endSession: () => void
}
export function Dialogs({
  glass,
  dialog: { title, target, kind, inviteCode },
  user,
  space,
  members,
  close,
  selectSpace,
  removeChannel,
  saveChannel,
  endSession,
}: Props) {
  const confirmation = useRef<HTMLDialogElement>(null)
  const [copyError, setCopyError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [shareLink, setShareLink] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const access = accessFor(space)
  const [section, setSection] = useState<'overview' | 'permissions'>(
    access.channels ? 'overview' : 'permissions',
  )
  const [join, setJoin] = useState(!!inviteCode)
  const [serverName, setServerName] = useState('')
  const [code, setCode] = useState(inviteCode ?? '')
  const [added, setAdded] = useState(false)
  const addedId = useRef('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const logoField = useLogoField()
  const { logo, processing, logoError } = logoField
  const [result, setResult] = useState<{ code: string; expires_at: string }>()
  const [notice, setNotice] = useState('')
  const candidates = members.filter((m) => m.role === 'member')
  const path = 'spaces/' + space?.id
  useEffect(() => {
    modal.current?.showModal()
  }, [])
  useEffect(() => {
    if (!added) return
    const dismiss = () => modal.current?.close()
    // The view transition ends when the ring clears the screen. Its canvas
    // stays mounted for the trailing particles, which can fade over the chat.
    const root = document.documentElement
    if (!root.hasAttribute('data-sweep')) {
      // No sweep (reduced motion or unsupported browser). Show the check.
      const timer = window.setTimeout(dismiss, 1100)
      return () => window.clearTimeout(timer)
    }
    const observer = new MutationObserver(() => {
      if (!root.hasAttribute('data-sweep')) {
        observer.disconnect()
        dismiss()
      }
    })
    observer.observe(root, { attributeFilter: ['data-sweep'] })
    return () => observer.disconnect()
  }, [added])
  async function addServer() {
    setBusy(true)
    setError('')
    const id = join
      ? (
          await api<{ space_id: string }>('invites/accept', {
            code: code.trim(),
          })
        ).space_id
      : (await api<Space>('spaces', { name: serverName.trim(), logo })).id
    addedId.current = id
    if (!glass) revealServer()
  }
  function revealServer() {
    selectSpace(addedId.current)
    setAdded(true)
  }
  function showError(err: unknown) {
    if (err instanceof ApiError && err.code === 'invalid_session') endSession()
    else setError(explain(err))
    setBusy(false)
  }
  const channelForm =
    title === create || title === channelSettings || title === grant
  const buttons: Record<string, string> = {
    [add]: join ? 'Присоединиться' : 'Создать сервер',
    [invite]: 'Создать код',
    Профиль: 'Выйти',
  }
  async function channelAction(channel: Channel, action: 'copy' | 'delete') {
    const path = 'channels/' + channel.id
    setBusy(true)
    setCopyError('')
    try {
      if (action === 'copy') {
        saveChannel(await api<Channel>(path + '/copy', {}), true)
      } else {
        await api(path, undefined, 'DELETE')
        removeChannel(channel)
      }
      close()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_session')
        endSession()
      else if (action === 'delete') setDeleteError(explain(err))
      else setCopyError(explain(err))
    } finally {
      setBusy(false)
    }
  }
  async function shareChannel(channel: Channel) {
    const url = new URL('/', location.origin)
    url.searchParams.set('space', channel.space_id)
    url.searchParams.set('channel', channel.id)
    setCopyError('')
    setShareLink('')
    setNotice('')
    if (navigator.share) {
      try {
        await navigator.share({ title: channel.name, url: url.href })
        return
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url.href)
      setNotice('Ссылка на канал скопирована.')
    } catch {
      setShareLink(url.href)
    }
  }
  async function submit(data: FormData) {
    const value = (key: string) => String(data.get(key) ?? '').trim()
    switch (title) {
      case 'Профиль':
        await api('auth/logout', {})
        endSession()
        return
      case invite:
        setResult(await api(path + '/invites', {}))
        return
      case create: {
        const name = value('name')
        const privateChannel = data.has('private')
        if (!name || [...name].length > 80)
          throw new ApiError('invalid_channel')
        const channel = await api<Channel>(path + '/channels', {
          name,
          kind: value('kind'),
          private: privateChannel,
          allow_members: false,
          member_ids: privateChannel ? data.getAll('member') : [],
        })
        saveChannel(channel, true)
        break
      }
      case channelSettings:
        if (!access.channels && !data.has('privacy')) break
        saveChannel(
          await api<Channel>(
            'channels/' + target!.id,
            {
              ...(access.channels && {
                name: value('name'),
                topic: data.get('topic'),
                slow_mode_seconds: Number(data.get('slow_mode_seconds')),
              }),
              permissions: data.has('privacy')
                ? {
                    private: value('privacy') === 'true',
                    member_ids: data.getAll('member'),
                  }
                : undefined,
            },
            'PATCH',
          ),
          false,
        )
        break
      case grant:
        if (!candidates.some((m) => m.id === value('member'))) return
        await api('channels/' + target!.id + '/members', {
          member_id: value('member'),
        })
        setNotice('Доступ выдан.')
        return
    }
    close()
  }
  return (
    <dialog
      ref={modal}
      aria-labelledby="dialog-title"
      className={title === add || channelForm ? 'serverDialog' : undefined}
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClose={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className="line">
        <b id="dialog-title" className="mr-auto">
          {title}
        </b>
        {title === channelSettings && access.channels && target && (
          <GlassMenuBasic
            glass={glass}
            disabled={busy}
            copy={() => channelAction(target, 'copy')}
            remove={() => {
              setCopyError('')
              confirmation.current?.showModal()
            }}
            share={() => shareChannel(target)}
          />
        )}
        <button
          type="button"
          className="tool"
          aria-label="Закрыть"
          disabled={busy}
          onClick={close}
        >
          <HugeiconsIcon icon={Cancel01Icon} size={19} aria-hidden />
        </button>
      </div>
      {title === channelSettings && target && (
        <>
          <dialog
            ref={confirmation}
            className="serverDialog"
            aria-labelledby="delete-title"
            onCancel={(event) => {
              if (busy) event.preventDefault()
            }}
            onClose={() => setDeleteError('')}
          >
            <b id="delete-title" className="text-xl">
              Удалить канал?
            </b>
            <p className="my-4 wrap-anywhere">
              Канал «{target.name}»
              {target.kind === 'text'
                ? ' и все сообщения в нём будут удалены'
                : ' будет удалён'}{' '}
              без возможности восстановления.
            </p>
            {deleteError && <p role="alert">{deleteError}</p>}
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                className="h-11 flex-1 rounded-full bg-white/10"
                disabled={busy}
                onClick={() => confirmation.current?.close()}
              >
                Отмена
              </button>
              <button
                type="button"
                className="h-11 flex-1 rounded-full bg-red-600 font-semibold"
                disabled={busy}
                onClick={() => channelAction(target, 'delete')}
              >
                Удалить
              </button>
            </div>
          </dialog>
          {copyError && <div role="alert">{copyError}</div>}
          {shareLink && (
            <input
              className="mt-3 w-full rounded-xl bg-white/10 p-3"
              aria-label="Ссылка на канал"
              readOnly
              value={shareLink}
              onFocus={(e) => e.target.select()}
            />
          )}
        </>
      )}
      {title === add && (
        <GlassTabsBasic
          label="Способ добавления сервера"
          name="serverMode"
          options={serverModes}
          glass={glass}
          disabled={busy}
          value={join ? 'join' : 'create'}
          onValueChange={(mode) => {
            setJoin(mode === 'join')
            setError('')
          }}
        />
      )}
      {title === channelSettings && access.roles && access.channels && (
        <GlassTabsBasic
          label="Раздел настроек"
          name="section"
          options={sections}
          glass={glass}
          disabled={busy}
          value={section}
          onValueChange={setSection}
        />
      )}
      <form
        className={channelForm || title === add ? undefined : 'standardForm'}
        id={title === add ? 'add-server-form' : undefined}
        onSubmit={async (e) => {
          e.preventDefault()
          // The associated GlassActionButton handles both clicks and implicit Enter.
          if (title === add || busy) return
          setBusy(true)
          setError('')
          try {
            await submit(new FormData(e.currentTarget))
          } catch (err) {
            showError(err)
          } finally {
            setBusy(false)
          }
        }}
      >
        <fieldset disabled={busy}>
          {title === 'Профиль' && (
            <>
              <p>{user.display_name}</p>
              <p className="hint">{user.email}</p>
            </>
          )}
          {title === add && (
            <>
              <div className="serverPane" hidden={join}>
                <DialogInput
                  glass={glass}
                  label="Название сервера"
                  clearLabel="Очистить название"
                  name="name"
                  disabled={join}
                  required
                  maxLength={80}
                  value={serverName}
                  onValueChange={setServerName}
                  placeholder="Например, Орбита"
                />
                <LogoField {...logoField} disabled={join} />
              </div>
              <div className="serverPane" hidden={!join}>
                <DialogInput
                  glass={glass}
                  label="Код приглашения"
                  clearLabel="Очистить код"
                  name="code"
                  disabled={!join}
                  required
                  autoCapitalize="none"
                  spellCheck={false}
                  value={code}
                  onValueChange={setCode}
                  placeholder="Вставьте код"
                />
                <p className="hint">
                  Для входа нужен одноразовый код приглашения.
                </p>
              </div>
            </>
          )}
          {title === invite &&
            (result ? (
              <>
                <label>
                  Одноразовый код
                  <input
                    readOnly
                    value={result.code}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
                <p className="hint">
                  Действует до{' '}
                  {new Date(result.expires_at).toLocaleString('ru')}
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(result.code)
                      setNotice('Код скопирован.')
                    } catch {
                      setError('Выделите и скопируйте код вручную.')
                    }
                  }}
                >
                  Скопировать код
                </button>
                <InviteLink code={result.code} />
              </>
            ) : (
              <p>Создайте одноразовое приглашение на сервер «{space?.name}».</p>
            ))}
          {title === create && (
            <ChannelFields
              mode="create"
              canSetAccess={access.roles}
              glass={glass}
              busy={busy}
              initialKind={kind ?? 'text'}
              members={candidates}
              error={error}
            />
          )}
          {title === channelSettings && target && (
            <ChannelFields
              mode="channelSettings"
              user={user}
              permissions={section === 'permissions'}
              glass={glass}
              busy={busy}
              channel={target}
              error={error}
            />
          )}
          {title === grant && target && !notice && (
            <ChannelFields
              mode="grant"
              glass={glass}
              busy={busy}
              channelName={target.name}
              members={candidates}
              error={error}
            />
          )}
          {!channelForm && !buttons[title] && (
            <p>Эта функция пока недоступна.</p>
          )}
          {!channelForm && error && <p role="alert">{error}</p>}

          {title !== add && buttons[title] && !result && !notice && (
            <button type="submit" disabled={busy}>
              {busy ? 'Подождите…' : buttons[title]}
            </button>
          )}
        </fieldset>
      </form>
      {notice && <p role="status">{notice}</p>}
      {title === add && (
        <div className="mt-6 flex justify-center">
          <GlassActionButton
            type="submit"
            form="add-server-form"
            material="tinted"
            size="lg"
            className="bg-[#0A84FF] text-white"
            resetKey={join}
            disabled={
              join
                ? !code.trim()
                : !serverName.trim() || processing || !!logoError
            }
            pendingLabel={join ? 'Вступаем…' : 'Создаём…'}
            successLabel={join ? 'Вы на сервере' : 'Сервер создан'}
            sweep={
              glass && {
                from: 'center',
                colors: ['#0b3fb8', '#0a6cff', '#5aa9ff', '#d6e9ff'],
                tune: { beat: 1400 },
                change: revealServer,
              }
            }
            onAction={addServer}
            onActionError={showError}
          >
            {buttons[title]}
          </GlassActionButton>
        </div>
      )}
    </dialog>
  )
}
