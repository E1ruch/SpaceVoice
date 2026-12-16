import { useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { Camera01Icon, Delete02Icon } from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import { api, ApiError, explain, type User } from './api'
import { Avatar } from './Chat'
import { DialogInput } from './DialogInput'
import { thumbnail } from './logo'

type Props = {
  user: User
  glass: boolean
  saving: boolean
  setSaving: (value: boolean) => void
  profileSaved: (user: User) => void
  endSession: () => void
}

export function ProfileEditor({
  user,
  glass,
  saving,
  setSaving,
  profileSaved,
  endSession,
}: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(user.display_name)
  const [avatar, setAvatar] = useState(user.avatar ?? '')
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const displayName = name.trim()
  const length = Array.from(displayName).length
  const avatarChanged = avatar !== (user.avatar ?? '')
  const changed = displayName !== user.display_name || avatarChanged
  const invalid = !length || length > 40
  const disabled = saving || processing
  const canSave = changed && !invalid && !disabled
  function edit() {
    setSaved(false)
    setError('')
  }
  async function upload(image: File) {
    edit()
    setProcessing(true)
    try {
      setAvatar(await thumbnail(image))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить фото.')
    } finally {
      setProcessing(false)
    }
  }
  async function save() {
    if (!canSave) return
    edit()
    setSaving(true)
    try {
      const updated = await api<User>(
        'me',
        {
          ...(displayName !== user.display_name && {
            display_name: displayName,
          }),
          ...(avatarChanged && { avatar }),
        },
        'PATCH',
      )
      setName(updated.display_name)
      setAvatar(updated.avatar ?? '')
      profileSaved(updated)
      setSaved(true)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_session') endSession()
      else setError(explain(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <form
      className="profileEditor"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="profilePreview">
        <button
          type="button"
          aria-label="Выбрать фото"
          disabled={disabled}
          onClick={() => file.current?.click()}
        >
          <Avatar name={displayName || user.display_name} avatar={avatar} />
          <span className="profileCamera">
            <HugeiconsIcon icon={Camera01Icon} size={16} aria-hidden />
          </span>
        </button>
        <b dir="auto">{displayName || user.display_name}</b>
      </div>
      <div className="profilePhoto">
        <div>
          <b>Фото профиля</b>
          <p>PNG или JPEG до 5 МБ</p>
        </div>
        <input
          ref={file}
          type="file"
          hidden
          accept="image/png,image/jpeg"
          aria-label="Файл аватара"
          disabled={disabled}
          onChange={(e) => {
            const image = e.target.files?.[0]
            e.target.value = ''
            if (image) void upload(image)
          }}
        />
        <button
          className="photoChoose"
          type="button"
          disabled={disabled}
          onClick={() => file.current?.click()}
        >
          {processing
            ? 'Загрузка…'
            : avatar
              ? 'Изменить фото'
              : 'Загрузить фото'}
        </button>
        {avatar && (
          <button
            className="photoRemove"
            type="button"
            aria-label="Удалить фото"
            title="Удалить фото"
            disabled={disabled}
            onClick={() => {
              edit()
              setAvatar('')
            }}
          >
            <HugeiconsIcon icon={Delete02Icon} size={18} aria-hidden />
          </button>
        )}
      </div>
      <div className="profileName">
        <DialogInput
          glass={glass}
          name="display_name"
          label="Отображаемое имя"
          placeholder="Ваше имя"
          clearLabel="Очистить имя"
          value={name}
          disabled={saving}
          onValueChange={(value) => {
            edit()
            setName(value)
          }}
        />
        <span className="profileLength" data-invalid={invalid}>
          {length} / 40
        </span>
        {invalid ? (
          <p role="alert">Введите имя от 1 до 40 символов.</p>
        ) : (
          <p>Это имя видно в чатах и голосовых комнатах.</p>
        )}
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="profileActions">
        {saved && <span role="status">Изменения сохранены</span>}
        {changed && (
          <button
            type="button"
            className="profileReset"
            disabled={disabled}
            onClick={() => {
              edit()
              setName(user.display_name)
              setAvatar(user.avatar ?? '')
            }}
          >
            Отменить
          </button>
        )}
        {glass ? (
          <GlassButton
            type="submit"
            material="tinted"
            className="bg-[#1677ed] text-white"
            disabled={!canSave}
          >
            Сохранить
          </GlassButton>
        ) : (
          <button className="micTestButton" disabled={!canSave}>
            Сохранить
          </button>
        )}
      </div>
    </form>
  )
}
