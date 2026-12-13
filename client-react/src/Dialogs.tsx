import { useEffect, useRef, useState } from 'react'
import {
  api,
  ApiError,
  explain,
  type Channel,
  type Member,
  type Space,
  type User,
} from './api'
import { thumbnail } from './logo'
import { GlassActionButton } from '@/components/liquid-glass'
import { GlassTabsBasic } from './components/glass-tabs-basic'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Cancel01Icon,
  Delete02Icon,
  ImageAdd01Icon,
} from '@hugeicons/core-free-icons'
import './server-dialog.css'

export const invite = 'Пригласить на сервер'
export const create = 'Создать канал'
export const add = 'Добавить сервер'
export const rename = 'Переименовать канал'
export const grant = 'Выдать доступ'
export type Dialog = { title: string; target?: Channel; kind?: Channel['kind'] }
type Props = {
  glass: boolean
  dialog: Dialog
  user: User
  space?: Space
  members: Member[]
  close: () => void
  selectSpace: (id: string) => void
  saveChannel: (channel: Channel, created: boolean) => void
  endSession: () => void
}
export function Dialogs({
  glass,
  dialog: { title, target, kind },
  user,
  space,
  members,
  close,
  selectSpace,
  saveChannel,
  endSession,
}: Props) {
  const modal = useRef<HTMLDialogElement>(null)
  const [join, setJoin] = useState(false)
  const [serverName, setServerName] = useState('')
  const [code, setCode] = useState('')
  const [added, setAdded] = useState(false)
  const addedId = useRef('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [logo, setLogo] = useState<string>()
  const fileInput = useRef<HTMLInputElement>(null)
  const [logoError, setLogoError] = useState('')
  const [processing, setProcessing] = useState(false)
  const [privateChannel, setPrivate] = useState(false)
  const [all, setAll] = useState(false)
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
  const buttons: Record<string, string> = {
    [add]: join ? 'Присоединиться' : 'Создать сервер',
    [invite]: 'Создать код',
    [create]: 'Создать',
    [rename]: 'Сохранить',
    [grant]: 'Выдать доступ',
    Профиль: 'Выйти',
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
        const name = [value('emoji'), value('name')].filter(Boolean).join(' ')
        if (!value('name')) throw new ApiError('invalid_channel')
        const channel = await api<Channel>(path + '/channels', {
          name,
          kind: value('kind'),
          private: privateChannel,
          allow_members: privateChannel && all,
          member_ids: privateChannel && !all ? data.getAll('member') : [],
        })
        saveChannel(channel, true)
        break
      }
      case rename:
        saveChannel(
          await api<Channel>(
            'channels/' + target!.id,
            { name: value('name') },
            'PATCH',
          ),
          false,
        )
        break
      case grant:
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
      className={title === add ? 'serverDialog' : undefined}
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClose={close}
    >
      <div className="line">
        <b id="dialog-title">{title}</b>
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
      {title === add && (
        <GlassTabsBasic
          glass={glass}
          disabled={busy}
          value={join ? 'join' : 'create'}
          onValueChange={(mode) => {
            setJoin(mode === 'join')
            setError('')
          }}
        />
      )}
      <form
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
                <label>
                  Название сервера
                  <input
                    name="name"
                    disabled={join}
                    required
                    maxLength={80}
                    value={serverName}
                    onChange={(e) => setServerName(e.target.value)}
                    placeholder="Например, Орбита"
                  />
                </label>
                <div className="logoRow">
                  <input
                    ref={fileInput}
                    type="file"
                    hidden
                    aria-label="Файл логотипа"
                    accept="image/png,image/jpeg"
                    disabled={processing || join}
                    onChange={async (e) => {
                      const file = e.target.files?.[0]
                      setLogo(undefined)
                      setLogoError('')
                      if (!file) return
                      setProcessing(true)
                      try {
                        setLogo(await thumbnail(file))
                      } catch (err) {
                        setLogoError(
                          err instanceof Error
                            ? err.message
                            : 'Ошибка логотипа',
                        )
                      } finally {
                        setProcessing(false)
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="chooseLogo"
                    disabled={processing || join}
                    onClick={() => fileInput.current?.click()}
                  >
                    <span className="logoTile">
                      {logo ? (
                        <img
                          alt="Логотип сервера"
                          src={'data:image/png;base64,' + logo}
                        />
                      ) : (
                        <HugeiconsIcon
                          icon={ImageAdd01Icon}
                          size={23}
                          aria-hidden
                        />
                      )}
                    </span>
                    <span>
                      {processing
                        ? 'Загрузка…'
                        : logo
                          ? 'Изменить логотип'
                          : 'Добавить логотип'}
                      <span className="hint">PNG или JPEG до 5 МБ</span>
                    </span>
                  </button>
                  {(logo || logoError) && (
                    <button
                      type="button"
                      className="removeLogo"
                      aria-label="Убрать логотип"
                      title="Убрать логотип"
                      onClick={() => {
                        setLogo(undefined)
                        setLogoError('')
                        if (fileInput.current) fileInput.current.value = ''
                      }}
                    >
                      <HugeiconsIcon
                        icon={Delete02Icon}
                        size={18}
                        aria-hidden
                      />
                    </button>
                  )}
                </div>
                {logoError && <p role="alert">{logoError}</p>}
              </div>
              <div className="serverPane" hidden={!join}>
                <label>
                  Код приглашения
                  <input
                    name="code"
                    disabled={!join}
                    required
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Вставьте код"
                  />
                </label>
                <p className="hint">
                  Одноразовый код можно получить у владельца сервера.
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
                  Скопировать
                </button>
              </>
            ) : (
              <p>Создайте одноразовое приглашение на сервер «{space?.name}».</p>
            ))}
          {title === create && (
            <>
              <label>
                Тип канала
                <select name="kind" defaultValue={kind ?? 'text'}>
                  <option value="text">Текстовый</option>
                  <option value="voice">Голосовой</option>
                </select>
              </label>
              <div className="channelFields">
                <label>
                  Эмодзи
                  <input name="emoji" maxLength={12} placeholder="💬" />
                </label>
                <label>
                  Название канала
                  <input name="name" required maxLength={80} />
                </label>
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={privateChannel}
                  onChange={(e) => setPrivate(e.target.checked)}
                />
                Приватный канал
              </label>
              {privateChannel && (
                <>
                  <p className="hint">
                    Без выбора участников доступ будет только у владельца.
                  </p>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={all}
                      onChange={(e) => setAll(e.target.checked)}
                    />
                    Все с ролью «Участник»
                  </label>
                  {!all &&
                    candidates.map((m) => (
                      <label key={m.id} className="check">
                        <input type="checkbox" name="member" value={m.id} />
                        {m.display_name}
                      </label>
                    ))}
                </>
              )}
            </>
          )}
          {title === rename && (
            <label>
              Название канала
              <input
                name="name"
                required
                defaultValue={target?.name}
                maxLength={80}
              />
            </label>
          )}
          {title === grant && !notice && (
            <label>
              Участник для «{target?.name}»
              <select name="member" required defaultValue="">
                <option value="" disabled>
                  {candidates.length ? 'Выберите участника' : 'Нет участников'}
                </option>
                {candidates.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!buttons[title] && <p>Эта функция пока недоступна.</p>}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {title !== add && buttons[title] && !result && !notice && (
            <button
              type="submit"
              disabled={busy || (title === grant && !candidates.length)}
            >
              {busy ? 'Подождите…' : buttons[title]}
            </button>
          )}
        </fieldset>
      </form>
      {title === add && (
        <div className="mt-6 flex justify-center">
          <GlassActionButton
            type="submit"
            form="add-server-form"
            material="tinted"
            size="lg"
            className="bg-white text-neutral-950"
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
