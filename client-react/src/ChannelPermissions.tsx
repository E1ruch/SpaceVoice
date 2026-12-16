import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import {
  api,
  explain,
  useList,
  type Channel,
  type Member,
  type User,
} from './api'

type Access = { private: boolean; member_ids: string[] }

export function ChannelPermissions({
  channel,
  user,
  active,
  glass,
  busy,
}: {
  channel: Channel
  user: User
  active: boolean
  glass: boolean
  busy: boolean
}) {
  const people = useList<Member>(
    user,
    'spaces/' + channel.space_id + '/members',
  )
  const path = 'channels/' + channel.id + '/permissions'
  const access = useQuery({
    queryKey: [user.id, path],
    queryFn: ({ signal }) => api<Access>(path, undefined, 'GET', signal),
    enabled: active,
    gcTime: 0,
    staleTime: Infinity,
  })
  const [draft, setDraft] = useState<Access>()
  const [filter, setFilter] = useState('')
  const saved = access.data
  const error = access.error ?? (people.data ? null : people.error)
  if (error)
    return (
      <div role="alert" className="mt-5 text-sm">
        {explain(error)}{' '}
        <button
          type="button"
          className="underline"
          onClick={() => {
            if (access.error) void access.refetch()
            if (people.error) void people.refetch()
          }}
        >
          Повторить
        </button>
      </div>
    )
  if (!saved || !people.data)
    return (
      <div role="status" className="mt-5 text-sm text-neutral-400">
        Загружаем права доступа…
      </div>
    )
  const current = draft ?? saved
  const members = people.data.filter((m) => m.role === 'member')
  const matches = members.filter((m) =>
    m.display_name.toLowerCase().includes(filter.trim().toLowerCase()),
  )
  const selected = new Set(current.member_ids)
  const changed =
    current.private !== saved.private ||
    (current.private &&
      (selected.size !== saved.member_ids.length ||
        saved.member_ids.some((id) => !selected.has(id))))
  const toggle = (enabled: boolean) =>
    setDraft({ ...current, private: enabled })
  return (
    <div className="flex h-full flex-col gap-4 pt-5 text-sm">
      {changed && (
        <>
          <input type="hidden" name="privacy" value={String(current.private)} />
          {current.private &&
            current.member_ids.map((id) => (
              <input key={id} type="hidden" name="member" value={id} />
            ))}
        </>
      )}
      <div>
        {glass ? (
          <div className="[&>div]:w-full [&>div]:justify-between">
            <Switch
              label="Приватный канал"
              theme="dark"
              labelSide="left"
              checked={current.private}
              disabled={busy}
              onChange={toggle}
            />
          </div>
        ) : (
          <label className="flex items-center justify-between font-medium">
            Приватный канал
            <input
              role="switch"
              type="checkbox"
              className="h-6 w-11 cursor-pointer appearance-none rounded-full bg-white/20 p-0.5 checked:bg-[#0A84FF] before:block before:size-5 before:rounded-full before:bg-white checked:before:translate-x-5"
              checked={current.private}
              onChange={(e) => toggle(e.target.checked)}
            />
          </label>
        )}
        <div className="mt-2 text-[13px] leading-5 text-neutral-400">
          {current.private
            ? 'Канал видят только владелец сервера и выбранные участники.'
            : 'Канал видят участники с правом «Просматривать каналы». Включите приватный режим, чтобы выбрать участников.'}
        </div>
      </div>
      <div className="flex flex-1 flex-col">
        <div className="mb-2 flex items-center justify-between font-medium">
          Участники{' '}
          <span className="text-xs tabular-nums text-neutral-400">
            {current.private ? selected.size : members.length} из{' '}
            {members.length}
          </span>
        </div>
        {members.length > 0 && (
          <input
            type="search"
            aria-label="Поиск участников"
            placeholder="Поиск по имени"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault()
            }}
            className="mb-2 h-10 w-full rounded-full bg-white/10 px-4"
          />
        )}
        <div
          role="group"
          aria-label="Участники"
          className="h-44 grow overflow-y-auto rounded-2xl bg-white/5 px-3 py-1"
        >
          {matches.map((m) => {
            const checked = !current.private || selected.has(m.id)
            function change(allow: boolean) {
              const ids = new Set(selected)
              if (allow) ids.add(m.id)
              else ids.delete(m.id)
              setDraft({ private: true, member_ids: [...ids] })
            }
            return (
              <div
                key={m.id}
                className="flex min-h-10 items-center border-b border-white/5 py-2 wrap-anywhere last:border-0"
              >
                {glass ? (
                  <Checkbox
                    theme="dark"
                    shape="circle"
                    label={m.display_name}
                    checked={checked}
                    onChange={change}
                    disabled={busy || !current.private}
                  />
                ) : (
                  <label className="flex w-full cursor-pointer items-center gap-3 has-disabled:cursor-default has-disabled:opacity-60">
                    <input
                      type="checkbox"
                      disabled={!current.private}
                      className="size-5 shrink-0 accent-[#0A84FF]"
                      checked={checked}
                      onChange={(e) => change(e.target.checked)}
                    />
                    {m.display_name}
                  </label>
                )}
              </div>
            )
          })}
          {!matches.length && (
            <div role="status" className="py-3 text-neutral-400">
              {members.length
                ? 'Никого не нашли'
                : 'На сервере пока нет других участников.'}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
