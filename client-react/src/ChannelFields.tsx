import { useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { HashtagIcon, VolumeHighIcon } from '@hugeicons/core-free-icons'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { GlassButton } from '@/components/liquid-glass'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassTabsBasic } from './components/glass-tabs-basic'
import type { Channel, Member } from './api'

const kinds = [
  { value: 'text', label: 'Текстовый' },
  { value: 'voice', label: 'Голосовой' },
] as const

type ChannelFieldsProps = {
  glass: boolean
  busy: boolean
  error: string
} & (
  | { mode: 'create'; initialKind: Channel['kind']; members: Member[] }
  | { mode: 'rename'; initialName: string }
)

export function ChannelFields(props: ChannelFieldsProps) {
  const { glass, busy, error } = props
  const rename = props.mode === 'rename'
  const [name, setName] = useState(rename ? props.initialName : '')
  const [kind, setKind] = useState<Channel['kind']>(
    rename ? 'text' : props.initialKind,
  )
  const submit = rename
    ? busy
      ? 'Сохраняем…'
      : 'Сохранить'
    : busy
      ? 'Создаём…'
      : 'Создать'
  const disabled = busy || !name.trim()
  const input = {
    name: 'name',
    value: name,
    placeholder: 'Название',
    maxLength: 80,
    required: true,
    autoComplete: 'off',
  }
  return (
    <>
      {!rename && (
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
      <div className="my-5 text-sm font-medium">
        {glass ? (
          <Field className="grid gap-2" name="name">
            <FieldLabel>Название канала</FieldLabel>
            <GlassInput
              {...input}
              className="channelName w-full min-w-0"
              size="lg"
              shake={false}
              clearLabel="Очистить название"
              onValueChange={setName}
            />
          </Field>
        ) : (
          <label className="grid gap-2">
            Название канала
            <input
              {...input}
              className="h-12 min-w-0 rounded-full bg-white/10 px-4 text-base"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
      </div>
      {!rename && (
        <ChannelAccess
          glass={glass}
          busy={busy}
          members={props.members}
          kind={kind}
          name={name}
        />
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
