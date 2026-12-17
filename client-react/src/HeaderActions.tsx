import { useEffect, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Bug01Icon,
  Idea01Icon,
  Settings02Icon,
  Logout01Icon,
} from '@hugeicons/core-free-icons'
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogTitle,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogClose,
} from '@/components/liquid-glass/glass-dialog'
import { ActionMenu } from './glass'
import { Avatar } from './Chat'
import { api, ApiError, explain, logoutUser, type User } from './api'
import './header-actions.css'

const forms = {
  bug: {
    icon: Bug01Icon,
    title: 'Сообщить об ошибке',
    hint: 'Что вы делали и что пошло не так?',
    placeholder: 'Опишите шаги, после которых появилась ошибка…',
    sent: 'Спасибо! Сообщение об ошибке сохранено.',
  },
  suggestion: {
    icon: Idea01Icon,
    title: 'Предложить идею',
    hint: 'Что вы хотели бы улучшить в SpaceVoice?',
    placeholder: 'Расскажите о своей идее…',
    sent: 'Спасибо! Предложение сохранено.',
  },
}
type Kind = keyof typeof forms

export function HeaderActions({
  glass,
  user,
  settings,
  endSession,
}: {
  glass: boolean
  user: User
  settings: () => void
  endSession: () => void
}) {
  const [kind, setKind] = useState<Kind>()
  const [notice, setNotice] = useState('')
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3500)
    return () => clearTimeout(timer)
  }, [notice])
  async function logout() {
    setLeaving(true)
    try {
      await logoutUser(endSession)
    } catch (error) {
      setNotice(explain(error))
      setLeaving(false)
    }
  }
  return (
    <div className="headerActions">
      {(['bug', 'suggestion'] as const).map((key) => {
        const { title, icon } = forms[key]
        return (
          <button
            key={key}
            title={title}
            aria-label={title}
            className={'feedbackIcon ' + key}
            onClick={() => {
              setNotice('')
              setKind(key)
            }}
          >
            <HugeiconsIcon
              icon={icon}
              size={21}
              strokeWidth={1.7}
              aria-hidden
            />
          </button>
        )
      })}
      <span className="accountDivider" aria-hidden />
      <ActionMenu
        glass={glass}
        profileName={user.display_name}
        actions={[
          {
            label: 'Настройки',
            icon: <HugeiconsIcon icon={Settings02Icon} size={18} />,
            run: settings,
          },
          {
            label: 'Выход',
            icon: <HugeiconsIcon icon={Logout01Icon} size={18} />,
            run: leaving ? undefined : logout,
          },
        ]}
      >
        <Avatar name={user.display_name} avatar={user.avatar} />
      </ActionMenu>
      {notice && (
        <div role="status" className="headerNotice">
          {notice}
        </div>
      )}
      {kind && (
        <Feedback
          kind={kind}
          glass={glass}
          close={() => setKind(undefined)}
          endSession={endSession}
          sent={() => {
            setNotice(forms[kind].sent)
            setKind(undefined)
          }}
        />
      )}
    </div>
  )
}

function Feedback({
  kind,
  glass,
  close,
  sent,
  endSession,
}: {
  kind: Kind
  glass: boolean
  close: () => void
  sent: () => void
  endSession: () => void
}) {
  const { title, hint, placeholder, icon } = forms[kind]
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  const length = Array.from(value).length
  const disabled = busy || !value.trim() || length > 2000
  async function submit() {
    if (disabled) return
    setBusy(true)
    setError('')
    try {
      await api('feedback', { kind, text: value.trim() })
      sent()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_session')
        return endSession()
      setError(explain(err))
      setBusy(false)
    }
  }
  const heading = (
    <span className={'feedbackHeading ' + kind}>
      <HugeiconsIcon icon={icon} size={22} aria-hidden />
      {title}
    </span>
  )
  const field = (
    <div className="feedbackField">
      <textarea
        autoFocus
        aria-label="Описание"
        placeholder={placeholder}
        value={value}
        readOnly={busy}
        onChange={(e) => {
          setValue(e.target.value)
          setError('')
        }}
        rows={5}
        onKeyDown={(e) => {
          if (
            (e.metaKey || e.ctrlKey) &&
            e.key === 'Enter' &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault()
            void submit()
          }
        }}
      />
      <div className="feedbackCount" data-exceeded={length > 2000}>
        {length} / 2000
      </div>
      {error && <div role="alert">{error}</div>}
    </div>
  )
  const send = (
    <button className="feedbackSubmit" disabled={disabled} onClick={submit}>
      {busy ? 'Отправка…' : 'Отправить'}
    </button>
  )
  if (glass)
    return (
      <GlassDialog
        open
        onOpenChange={(open) => {
          if (!open && !busy) close()
        }}
      >
        <GlassDialogContent tint={0.85}>
          <GlassDialogTitle>{heading}</GlassDialogTitle>
          <GlassDialogDescription>{hint}</GlassDialogDescription>
          {field}
          <GlassDialogFooter>
            <GlassDialogClose disabled={busy}>Отмена</GlassDialogClose>
            {send}
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    )
  return (
    <dialog
      className="feedbackDialog"
      aria-label={title}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <h2>{heading}</h2>
      <p>{hint}</p>
      {field}
      <div className="feedbackFooter">
        <button disabled={busy} onClick={close}>
          Отмена
        </button>
        {send}
      </div>
    </dialog>
  )
}
