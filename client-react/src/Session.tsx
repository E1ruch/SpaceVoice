import { useEffect, useState } from 'react'
import {
  QueryCache,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import { api, ApiError, explain, type User } from './api'
import { GlassTabs, GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { useGlass } from './glass'
import { App } from './App'

const options = {
  queries: { retry: false, staleTime: 15000 },
  mutations: { retry: false },
}
const session = new QueryClient({ defaultOptions: options })
function endSession() {
  void session.cancelQueries({ queryKey: ['me'] })
  session.setQueryData(['me'], null)
}
function Workspace({ user }: { user: User }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: options,
        queryCache: new QueryCache({
          onError(error) {
            if (error instanceof ApiError && error.code === 'invalid_session')
              endSession()
          },
        }),
      }),
  )
  useEffect(() => () => client.clear(), [client])
  return (
    <QueryClientProvider client={client}>
      <App
        user={user}
        endSession={endSession}
        profileSaved={(updated) => {
          if (session.getQueryData<User>(['me'])?.id !== updated.id) return
          void session.cancelQueries({ queryKey: ['me'] })
          session.setQueryData(['me'], updated)
          void client.invalidateQueries({
            predicate: (q) =>
              q.queryKey[0] === updated.id &&
              String(q.queryKey[1]).endsWith('/members'),
          })
        }}
      />
    </QueryClientProvider>
  )
}

function Login() {
  const { glass } = useGlass()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const register = mode === 'register'
  const choices = [
    { value: 'login', label: 'Вход' },
    { value: 'register', label: 'Регистрация' },
  ] as const
  const label = register ? 'Зарегистрироваться' : 'Войти'
  function field(
    name: string,
    title: string,
    type: string,
    autoComplete: string,
  ) {
    const props = {
      name,
      type,
      autoComplete,
      required: true,
      'aria-label': title,
      minLength: type === 'password' && register ? 12 : 1,
    }
    return (
      <label>
        {title}
        {glass ? (
          <GlassInput
            {...props}
            className="w-full loginInput"
            clearable={false}
          />
        ) : (
          <input {...props} />
        )}
      </label>
    )
  }
  return (
    <div className="center">
      <div className="panel login">
        <div className="brand">
          <svg width="40" height="40" viewBox="0 0 32 32" aria-hidden>
            <path
              d="M3 14v4m5-9v14m5-19v24m5-18v12m5-15v18m5-12v6"
              stroke="white"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
          SpaceVoice
        </div>
        <fieldset disabled={busy}>
          {glass ? (
            <GlassTabs
              aria-label="Аккаунт"
              options={choices}
              value={mode}
              onValueChange={(v) => {
                setMode(v)
                setError('')
              }}
            />
          ) : (
            <div className="tabs">
              {choices.map((c) => (
                <button
                  key={c.value}
                  aria-pressed={mode === c.value}
                  onClick={() => {
                    setMode(c.value)
                    setError('')
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          <form
            className="standardForm"
            onSubmit={async (e) => {
              e.preventDefault()
              if (busy) return
              const data = new FormData(e.currentTarget)
              const credentials = {
                email: String(data.get('email')).trim(),
                password: String(data.get('password')),
              }
              setBusy(true)
              setError('')
              let registered = false
              try {
                if (register) {
                  await api('auth/register', {
                    ...credentials,
                    display_name: String(data.get('display_name')).trim(),
                  })
                  registered = true
                  setMode('login')
                }
                const result = await api<{ user: User }>(
                  'auth/login',
                  credentials,
                )
                await session.cancelQueries({ queryKey: ['me'] })
                session.setQueryData(['me'], result.user)
              } catch (err) {
                setError((registered ? 'Аккаунт создан. ' : '') + explain(err))
              } finally {
                setBusy(false)
              }
            }}
          >
            {register && field('display_name', 'Имя', 'text', 'nickname')}
            {field('email', 'Электронная почта', 'email', 'username')}
            {field(
              'password',
              'Пароль',
              'password',
              register ? 'new-password' : 'current-password',
            )}
            {register && <p className="hint">Не менее 12 символов</p>}
            {error && <p role="alert">{error}</p>}
            {glass ? (
              <GlassButton
                type="submit"
                className="primary"
                material="tinted"
                pull={false}
                disabled={busy}
              >
                {busy ? 'Подождите…' : label}
              </GlassButton>
            ) : (
              <button>{busy ? 'Подождите…' : label}</button>
            )}
          </form>
        </fieldset>
      </div>
    </div>
  )
}

function Session() {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async ({ signal }) => {
      try {
        return await api<User>('me', undefined, 'GET', signal)
      } catch (error) {
        if (error instanceof ApiError && error.code === 'invalid_session')
          return null
        throw error
      }
    },
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) => (query.state.data ? 60000 : false),
  })
  if (me.isPending)
    return (
      <div className="center" role="status">
        Проверяем сессию…
      </div>
    )
  if (me.data === undefined)
    return (
      <div className="center">
        <div className="panel">
          <p role="alert">{explain(me.error)}</p>
          <button className="primary" onClick={() => me.refetch()}>
            Повторить
          </button>
        </div>
      </div>
    )
  return me.data ? <Workspace key={me.data.id} user={me.data} /> : <Login />
}
export function Root() {
  return (
    <QueryClientProvider client={session}>
      <Session />
    </QueryClientProvider>
  )
}
