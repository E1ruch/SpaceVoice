import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createToaster } from '@ui-sdk/react/toast'
import { api, ApiError, type Space } from './api'
import './activity.css'

const GlassToaster = lazy(async () => ({
  default: (await import('@/components/liquid-glass/glass-toast')).GlassToaster,
}))
type Activity = {
  channel_id: string
  space_id: string
  name: string
  count: number
  latest: number
  mention: number
}
type Mode = 'all' | 'mentions' | 'off'
const empty: Activity[] = []
export function useActivity(user: string, glass: boolean) {
  const storage = 'spacevoice.notifications.' + user
  const [mode, setMode] = useState<Mode>(() => {
    try {
      const saved = localStorage.getItem(storage)
      if (saved === 'off' || saved === 'mentions') return saved
    } catch {}
    return 'all'
  })
  const [toast] = useState(() => createToaster())
  const [mounted, mount] = useState(false)
  const [plain, setPlain] = useState('')
  const previous = useRef<Map<string, number> | undefined>(undefined)
  const query = useQuery({
    queryKey: [user, 'activity'],
    queryFn: ({ signal }) =>
      api<Activity[]>('activity', undefined, 'GET', signal),
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
  })
  const rows = query.data ?? empty
  useEffect(() => {
    if (!query.data) return
    const old = previous.current
    previous.current = new Map(rows.map((r) => [r.channel_id, r.latest]))
    if (!old || mode === 'off') return
    for (const row of rows) {
      const last = old.get(row.channel_id) ?? 0
      if (row.latest <= last) continue
      const mention = row.mention > last
      if (!mention && mode === 'mentions') continue
      const title =
        (mention ? 'Вас упомянули в #' : 'Новое сообщение в #') + row.name
      if (glass) {
        mount(true)
        toast(title)
      } else setPlain(title)
    }
  }, [rows, query.data, mode, glass, toast])
  useEffect(
    () => () => {
      toast.dismiss()
    },
    [toast],
  )
  useEffect(() => {
    if (!plain) return
    const id = setTimeout(() => setPlain(''), 5000)
    return () => clearTimeout(id)
  }, [plain])
  const channels = new Map(rows.map((r) => [r.channel_id, r]))
  const spaces = new Map<string, number>()
  for (const r of rows)
    spaces.set(r.space_id, (spaces.get(r.space_id) ?? 0) + r.count)
  return {
    rows,
    channels,
    spaces,
    mode,
    error: query.isError,
    change(value: Mode) {
      setMode(value)
      toast.dismiss()
      setPlain('')
      try {
        localStorage.setItem(storage, value)
      } catch {}
    },
    toaster:
      glass && mounted ? (
        <Suspense fallback={null}>
          <GlassToaster
            toaster={toast}
            title="Уведомления"
            labels={{ less: 'Свернуть', clear: 'Очистить' }}
          />
        </Suspense>
      ) : plain ? (
        <div role="status" className="activityToast">
          {plain}
        </div>
      ) : null,
  }
}

export function ReadBadge({
  count,
  mention,
}: {
  count?: number
  mention?: number
}) {
  if (!count) return null
  return (
    <b className="readBadge" title={'Непрочитанных сообщений · ' + count}>
      {mention ? '@ ' : ''}
      {count > 99 ? '99+' : count}
    </b>
  )
}

export function Notifications({
  activity,
  spaces,
  close,
  select,
}: {
  spaces: Space[]
  activity: ReturnType<typeof useActivity>
  close: () => void
  select: (row: Activity) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      className="notifications"
      ref={ref}
      onClose={close}
      aria-label="Уведомления"
    >
      <h2>Уведомления</h2>
      <label>
        Показывать в приложении
        <select
          value={activity.mode}
          onChange={(e) => activity.change(e.target.value as Mode)}
        >
          <option value="all">Все новые сообщения</option>
          <option value="mentions">Только упоминания</option>
          <option value="off">Выключено</option>
        </select>
      </label>
      <h3>Непрочитанные</h3>
      {activity.error ? (
        <p>Не удалось обновить список</p>
      ) : !activity.rows.length ? (
        <p>Нет новых сообщений</p>
      ) : (
        activity.rows.map((row) => (
          <button key={row.channel_id} onClick={() => select(row)}>
            {spaces.find((s) => s.id === row.space_id)?.name} · #{row.name}{' '}
            <ReadBadge count={row.count} mention={row.mention} />
          </button>
        ))
      )}
      <button className="primary" onClick={close}>
        Закрыть
      </button>
    </dialog>
  )
}

// Only acknowledge a contiguous page that was visible at the end of the feed.
export function useRead(user: string, channel: string, seq: number) {
  const client = useQueryClient()
  const saved = useRef(0)
  useEffect(() => {
    if (!seq || saved.current >= seq) return
    const abort = new AbortController()
    let timer: number
    function schedule() {
      window.clearTimeout(timer)
      if (document.hidden || saved.current >= seq || abort.signal.aborted)
        return
      timer = window.setTimeout(async () => {
        try {
          await api(
            'channels/' + channel + '/read',
            { seq },
            'PUT',
            abort.signal,
          )
          saved.current = seq
          void client.invalidateQueries({ queryKey: [user, 'activity'] })
        } catch (error) {
          if (error instanceof ApiError && error.code === 'channel_not_found') {
            void client.invalidateQueries({ queryKey: [user, 'activity'] })
            return
          }
          if (!abort.signal.aborted) timer = window.setTimeout(schedule, 5000)
        }
      }, 300)
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      abort.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [user, channel, seq, client])
}
