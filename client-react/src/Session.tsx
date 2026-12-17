import { useEffect, useState } from 'react'
import {
  QueryCache,
  QueryClient,
  QueryClientProvider,
  notifyManager,
  useQuery,
} from '@tanstack/react-query'
import { api, ApiError, explain, type User } from './api'
import { Login } from './Login'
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
  return me.data ? (
    <Workspace key={me.data.id} user={me.data} />
  ) : (
    <Login
      onLogin={async (user) => {
        await session.cancelQueries({ queryKey: ['me'] })
        session.setQueryData(['me'], user)
        // Let useQuery publish the workspace before the sweep captures it.
        await new Promise<void>((resolve) => notifyManager.schedule(resolve))
      }}
    />
  )
}
export function Root() {
  return (
    <QueryClientProvider client={session}>
      <Session />
    </QueryClientProvider>
  )
}
