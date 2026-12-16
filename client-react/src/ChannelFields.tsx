import { useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { HashtagIcon, VolumeHighIcon } from '@hugeicons/core-free-icons'
import { DialogInput } from './DialogInput'
import { GlassButton } from '@/components/liquid-glass'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { GlassTabsBasic } from './components/glass-tabs-basic'
import { ChannelPermissions } from './ChannelPermissions'
import type { Channel, Member, User } from './api'

const kinds = [
  { value: 'text', label: 'Текстовый' },
  { value: 'voice', label: 'Голосовой' },
] as const

type ChannelFieldsProps = {
  glass: boolean
  busy: boolean
  error: string
} & (
  | {
      mode: 'create'
      canSetAccess: boolean
      initialKind: Channel['kind']
      members: Member[]
    }
  | {
      mode: 'channelSettings'
      channel: Channel
      user: User
      permissions: boolean
    }
  | { mode: 'grant'; channelName: string; members: Member[] }
)

export function ChannelFields(props: ChannelFieldsProps) {
  const { glass, busy, error } = props
  const permissions = props.mode === 'channelSettings' && props.permissions
  const grant = props.mode === 'grant'
  const [value, setValue] = useState(
    props.mode === 'channelSettings' ? props.channel.name : '',
  )
  const [kind, setKind] = useState<Channel['kind']>(
    props.mode === 'create' ? props.initialKind : 'text',
  )
  const [memberId, setMemberId] = useState('')
  const matches = grant
    ? props.members.filter((m) =>
        m.display_name.toLowerCase().includes(value.trim().toLowerCase()),
      )
    : []
  const submit = {
    create: busy ? 'Создаём…' : 'Создать',
    channelSettings: busy ? 'Сохраняем…' : 'Сохранить',
    grant: busy ? 'Выдаём доступ…' : 'Выдать доступ',
  }[props.mode]
  const disabled =
    busy || (grant ? !matches.some((m) => m.id === memberId) : !value.trim())
  const label = grant
    ? 'Участник для «' + props.channelName + '»'
    : 'Название канала'
  function changeValue(next: string) {
    setValue(next)
    if (grant) setMemberId('')
  }
  return (
    <>
      {props.mode === 'create' && (
        <GlassTabsBasic
          label="Тип канала"
          name="kind"
          options={kinds}
          glass={glass}
          disabled={busy}
          value={kind}
          onValueChange={setKind}
        />
      )}
      <div className={props.mode === 'channelSettings' ? 'grid' : undefined}>
        <div
          className={
            props.mode === 'channelSettings'
              ? 'col-start-1 row-start-1 min-w-0'
              : undefined
          }
          style={permissions ? { visibility: 'hidden' } : undefined}
          inert={permissions}
        >
          <div className="my-5">
            <DialogInput
              glass={glass}
              label={label}
              name={grant ? 'query' : 'name'}
              value={value}
              placeholder={grant ? 'Поиск по имени' : 'Название'}
              maxLength={grant ? undefined : 80}
              required={!grant}
              clearLabel={grant ? 'Очистить поиск' : 'Очистить название'}
              onValueChange={changeValue}
            />
          </div>
          {props.mode === 'channelSettings' && (
            <ChannelOverview
              channel={props.channel}
              glass={glass}
              busy={busy}
            />
          )}
        </div>
        {props.mode === 'channelSettings' && (
          <div
            className="col-start-1 row-start-1 min-w-0"
            hidden={!permissions}
          >
            <ChannelPermissions
              user={props.user}
              channel={props.channel}
              active={permissions}
              glass={glass}
              busy={busy}
            />
            {!value.trim() && (
              <div role="alert">
                Укажите название канала на вкладке «Обзор».
              </div>
            )}
          </div>
        )}
      </div>
      {props.mode === 'create' && props.canSetAccess && (
        <ChannelAccess
          glass={glass}
          busy={busy}
          members={props.members}
          kind={kind}
          name={value}
        />
      )}
      {grant && (
        <div
          role="radiogroup"
          aria-label="Участники"
          className="h-40 overflow-y-auto rounded-2xl bg-white/5 p-2 text-sm"
        >
          {matches.map((m) => (
            <label
              key={m.id}
              className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 wrap-anywhere hover:bg-white/5 has-checked:bg-white/10"
            >
              <input
                type="radio"
                name="member"
                required
                className="size-4 shrink-0 accent-[#0A84FF]"
                value={m.id}
                checked={memberId === m.id}
                onChange={() => setMemberId(m.id)}
              />
              {m.display_name}
            </label>
          ))}
          {!matches.length && (
            <div role="status" className="px-3 py-2 text-neutral-400">
              {props.members.length ? 'Никого не нашли' : 'Нет участников'}
            </div>
          )}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="mt-5">
        {glass ? (
          <GlassButton
            type="submit"
            material="tinted"
            className="w-full bg-[#0A84FF] text-white"
            size="lg"
            disabled={disabled}
          >
            {submit}
          </GlassButton>
        ) : (
          <button
            type="submit"
            className="h-12 w-full rounded-full bg-[#0A84FF] font-semibold text-white"
            disabled={disabled}
          >
            {submit}
          </button>
        )}
      </div>
    </>
  )
}

function ChannelAccess({
  glass,
  busy,
  members,
  kind,
  name,
}: {
  glass: boolean
  busy: boolean
  members: Member[]
  kind: Channel['kind']
  name: string
}) {
  const [privateChannel, setPrivate] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  function check(
    label: string,
    checked: boolean,
    onChange: (value: boolean) => void,
    name?: string,
  ) {
    return glass ? (
      <Checkbox
        theme="dark"
        shape="circle"
        label={label}
        name={name}
        checked={checked}
        onChange={onChange}
        disabled={busy}
      />
    ) : (
      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          disabled={busy}
          className="size-5 appearance-none rounded-full border border-white/40 checked:border-[#0A84FF] checked:bg-[#0A84FF] checked:shadow-[inset_0_0_0_4px_#121214]"
          name={name}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        {label}
      </label>
    )
  }
  return (
    <>
      <div className="flex">
        {check('Приватный канал', privateChannel, setPrivate, 'private')}
      </div>
      {members.length > 0 && (
        <div className="mt-4 flex h-32 flex-col rounded-2xl bg-white/5 wrap-anywhere">
          {privateChannel ? (
            <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 py-3">
              {members.map((m) => {
                const included = selected.includes(m.id)
                return (
                  <div key={m.id} className="flex">
                    {check(m.display_name, included, (v) =>
                      setSelected((ids) =>
                        v ? [...ids, m.id] : ids.filter((id) => id !== m.id),
                      ),
                    )}
                    {included && (
                      <input type="hidden" name="member" value={m.id} />
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-4">
              <HugeiconsIcon
                icon={kind === 'text' ? HashtagIcon : VolumeHighIcon}
                size={30}
                strokeWidth={1.6}
                aria-hidden
              />
              <strong className="max-w-full truncate">
                {name.trim() ||
                  (kind === 'text' ? 'Текстовый канал' : 'Голосовой канал')}
              </strong>
            </div>
          )}
        </div>
      )}
    </>
  )
}

const intervals = [0, 5, 10, 15, 30]

function ChannelOverview({
  channel,
  glass,
  busy,
}: {
  channel: Channel
  glass: boolean
  busy: boolean
}) {
  const [topic, setTopic] = useState(channel.topic ?? '')
  const [index, setIndex] = useState(
    Math.max(0, intervals.indexOf(channel.slow_mode_seconds ?? 0)),
  )
  const seconds = intervals[index]
  const current = seconds ? seconds + ' сек' : 'Выключен'
  const slider = {
    min: 0,
    max: intervals.length - 1,
    step: 1,
    value: index,
  }
  return (
    <div className="grid gap-5 text-sm" inert={busy}>
      <div className="grid gap-2">
        <div className="flex items-center justify-between">
          <label className="font-medium" htmlFor="channel-topic">
            Тема канала
          </label>
          <span className="text-xs tabular-nums text-neutral-400">
            {[...topic].length} / 1024
          </span>
        </div>
        <textarea
          id="channel-topic"
          className="h-24 w-full rounded-2xl bg-white/10 px-4 py-3 focus:ring-2 focus:ring-blue-400"
          name="topic"
          placeholder="О чём этот канал?"
          value={topic}
          onChange={(e) =>
            setTopic([...e.target.value].slice(0, 1024).join(''))
          }
        />
      </div>
      {channel.kind === 'text' && (
        <div className="relative grid gap-2">
          <input type="hidden" name="slow_mode_seconds" value={seconds} />
          <span
            aria-live="polite"
            className="absolute right-0 text-[13px] tabular-nums text-neutral-300"
          >
            {current}
          </span>
          {glass ? (
            <RangeSlider
              {...slider}
              theme="dark"
              label="Медленный режим"
              showValue={false}
              onChange={setIndex}
            />
          ) : (
            <label className="grid gap-3 text-[13px] font-medium">
              Медленный режим
              <input
                type="range"
                {...slider}
                aria-valuetext={current}
                className="w-full accent-[#0A84FF]"
                onChange={(e) => setIndex(e.target.valueAsNumber)}
              />
            </label>
          )}
          <div
            className="flex justify-between text-xs tabular-nums text-neutral-400"
            aria-hidden
          >
            {intervals.map((n) => (
              <span
                key={n}
                className={seconds === n ? 'text-white' : undefined}
              >
                {n ? n + ' с' : 'Выкл.'}
              </span>
            ))}
          </div>
          <div className="mt-1 text-[13px] leading-5 text-neutral-400">
            Каждый участник сможет отправлять одно сообщение за выбранный
            интервал.
          </div>
        </div>
      )}
    </div>
  )
}
