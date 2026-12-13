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

export const invite = 'Пригласить на сервер'
export const create = 'Создать канал'
export const add = 'Добавить сервер'
export const rename = 'Переименовать канал'
export const grant = 'Выдать доступ'
export type Dialog = { title: string; target?: Channel; kind?: Channel['kind'] }
type Props = {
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
      case add: {
        const id = join
          ? (
              await api<{ space_id: string }>('invites/accept', {
                code: value('code'),
              })
            ).space_id
          : (await api<Space>('spaces', { name: value('name'), logo })).id
        selectSpace(id)
        break
      }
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
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClose={close}
    >
      <div className="line">
        <b>{title}</b>
        <button
          type="button"
          className="tool"
          aria-label="Закрыть"
          disabled={busy}
          onClick={close}
        >
          ×
        </button>
      </div>
      {title === add && (
        <div className="tabs">
          {['Создание', 'По коду'].map((name, i) => (
            <button
              key={name}
              disabled={busy}
              aria-pressed={join === !!i}
              onClick={() => {
                setJoin(!!i)
                setError('')
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          setBusy(true)
          setError('')
          try {
            await submit(new FormData(e.currentTarget))
          } catch (err) {
            if (err instanceof ApiError && err.code === 'invalid_session')
              endSession()
            else setError(explain(err))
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
              <div hidden={join}>
                <label>
                  Название сервера
                  <input name="name" disabled={join} required maxLength={80} />
                </label>
                <label>
                  Логотип · PNG или JPEG до 5 МБ
                  <input
                    ref={fileInput}
                    type="file"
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
                </label>
                {logo && (
                  <img
                    className="preview"
                    alt="Логотип сервера"
                    src={'data:image/png;base64,' + logo}
                  />
                )}
                {logoError && <p role="alert">{logoError}</p>}
                {(logo || logoError) && (
                  <button
                    type="button"
                    onClick={() => {
                      setLogo(undefined)
                      setLogoError('')
                      if (fileInput.current) fileInput.current.value = ''
                    }}
                  >
                    Убрать логотип
                  </button>
                )}
              </div>
              <label hidden={!join}>
                Код приглашения
                <input
                  name="code"
                  disabled={!join}
                  required
                  autoComplete="off"
                />
              </label>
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
          {buttons[title] && !result && !notice && (
            <button
              type="submit"
              disabled={
                busy ||
                (title === add && !join && (processing || !!logoError)) ||
                (title === grant && !candidates.length)
              }
            >
              {busy ? 'Подождите…' : buttons[title]}
            </button>
          )}
        </fieldset>
      </form>
    </dialog>
  )
}
