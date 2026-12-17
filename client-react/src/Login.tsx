import { useState, type FormEvent } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowRight02Icon,
  EyeIcon,
  EyeOffIcon,
  LockKeyIcon,
  Mail01Icon,
  UserCircleIcon,
} from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { sweepFrom, sweepPage } from '@/components/liquid-glass/glass-sweep'
import { GlassTabsBasic } from './components/glass-tabs-basic'
import { api, explain, type User } from './api'
import { useGlass } from './glass'
import './login.css'

const modes = [
  { value: 'login', label: 'Вход' },
  { value: 'register', label: 'Регистрация' },
] as const
const fields = {
  display_name: {
    title: 'Имя',
    icon: UserCircleIcon,
    placeholder: 'Как вас называть?',
    autoComplete: 'nickname',
  },
  email: {
    title: 'Электронная почта',
    icon: Mail01Icon,
    placeholder: 'name@example.com',
    autoComplete: 'username',
  },
  password: {
    title: 'Пароль',
    icon: LockKeyIcon,
    placeholder: 'Введите пароль',
    autoComplete: 'current-password',
  },
}
type Name = keyof typeof fields
type Issue = { field?: Name; message: string }

function LoginField({
  name,
  register,
  glass,
  invalid,
}: {
  name: Name
  register: boolean
  glass: boolean
  invalid: boolean
}) {
  const [visible, setVisible] = useState(false)
  const password = name === 'password'
  const { title, icon, placeholder, autoComplete } = fields[name]
  const props = {
    id: 'auth-' + name,
    name,
    required: true,
    type:
      password && !visible ? 'password' : name === 'email' ? 'email' : 'text',
    placeholder: password && register ? 'Придумайте пароль' : placeholder,
    autoComplete: password && register ? 'new-password' : autoComplete,
    autoCapitalize: name === 'display_name' ? 'words' : 'none',
    spellCheck: false,
    'aria-invalid': invalid,
    'aria-describedby': invalid
      ? 'auth-error'
      : register && password
        ? 'password-rule'
        : undefined,
  }
  const start = <HugeiconsIcon icon={icon} size={19} aria-hidden />
  const end = password && (
    <button
      type="button"
      className="authReveal"
      aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
      aria-pressed={visible}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setVisible(!visible)}
    >
      <HugeiconsIcon
        icon={visible ? EyeOffIcon : EyeIcon}
        size={19}
        aria-hidden
      />
    </button>
  )
  return (
    <div className="authRow">
      <div className="authLabel">
        <label htmlFor={props.id}>{title}</label>
        {register && password && <span id="password-rule">От 12 символов</span>}
      </div>
      {glass ? (
        <GlassInput
          {...props}
          size="lg"
          className="authInput w-full"
          start={start}
          end={end}
          clearable={false}
        />
      ) : (
        <div className="authInput plain">
          {start}
          <input {...props} />
          {end}
        </div>
      )}
    </div>
  )
}

export function Login({ onLogin }: { onLogin: (user: User) => Promise<void> }) {
  const { glass } = useGlass()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState<Issue>()
  const register = mode === 'register'
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const data = new FormData(form)
    const email = String(data.get('email')).trim()
    const password = String(data.get('password'))
    const displayName = String(data.get('display_name') ?? '').trim()
    function invalid(field: Name, message: string) {
      setIssue({ field, message })
      form
        .querySelector<HTMLInputElement>('input[name="' + field + '"]')
        ?.focus()
    }
    if (register && !displayName) return invalid('display_name', 'Введите имя.')
    if (register && Array.from(displayName).length > 40)
      return invalid('display_name', 'Имя может содержать до 40 символов.')
    if (
      !email ||
      form.querySelector<HTMLInputElement>('input[name=email]')?.validity
        .typeMismatch
    )
      return invalid('email', 'Проверьте адрес электронной почты.')
    if (!password) return invalid('password', 'Введите пароль.')
    if (register && Array.from(password).length < 12)
      return invalid('password', 'В пароле должно быть не менее 12 символов.')
    setBusy(true)
    setIssue(undefined)
    let registered = false
    async function authenticate() {
      if (register) {
        await api('auth/register', {
          email,
          password,
          display_name: displayName,
        })
        registered = true
      }
      return api<{ user: User }>('auth/login', {
        email,
        password,
      })
    }
    function fail(error: unknown) {
      if (registered) setMode('login')
      setIssue({
        message: (registered ? 'Аккаунт создан. ' : '') + explain(error),
      })
      setBusy(false)
    }
    const button = form.querySelector('button[type="submit"]')
    const work = authenticate()
    const change = () => work.then(({ user }) => onLogin(user)).catch(fail)
    if (
      glass &&
      button &&
      sweepPage({
        ...sweepFrom(button, 'center'),
        colors: ['#18c8ff', '#2f6bff', '#5b3dff', '#19e0c4'],
        work,
        change,
      })
    ) {
      // The sweep skips change when authentication fails.
      void work.catch(fail)
    } else {
      void change()
    }
  }
  const label = busy ? 'Подождите…' : register ? 'Зарегистрироваться' : 'Войти'
  const arrow = <HugeiconsIcon icon={ArrowRight02Icon} size={20} aria-hidden />
  return (
    <div className="authScene">
      <div className="authPanel">
        <div className="authSky">
          <h1>
            <svg width="37" height="37" viewBox="0 0 32 32" aria-hidden>
              <path
                d="M3 14v4m5-9v14m5-19v24m5-18v12m5-15v18m5-12v6"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
            SpaceVoice
          </h1>
        </div>
        <div className="authBody">
          <GlassTabsBasic
            label="Аккаунт"
            options={modes}
            name="auth-mode"
            glass={glass}
            value={mode}
            disabled={busy}
            onValueChange={(next) => {
              if (!busy) {
                setMode(next)
                setIssue(undefined)
              }
            }}
          />
          <form
            onSubmit={submit}
            noValidate
            aria-label={register ? 'Регистрация' : 'Вход'}
            onInput={() => setIssue(undefined)}
          >
            <fieldset disabled={busy}>
              {(['display_name', 'email', 'password'] as const).map((name) =>
                name === 'display_name' && !register ? null : (
                  <LoginField
                    key={name}
                    name={name}
                    register={register}
                    glass={glass}
                    invalid={issue?.field === name}
                  />
                ),
              )}
              {issue && (
                <div id="auth-error" role="alert">
                  {issue.message}
                </div>
              )}
              {glass ? (
                <GlassButton
                  type="submit"
                  className="authSubmit bg-blue-600 text-white"
                  size="lg"
                  material="tinted"
                  pull={false}
                  icon={arrow}
                  disabled={busy}
                >
                  {label}
                </GlassButton>
              ) : (
                <button className="authSubmit" type="submit">
                  {label}
                  {arrow}
                </button>
              )}
            </fieldset>
          </form>
        </div>
      </div>
    </div>
  )
}
