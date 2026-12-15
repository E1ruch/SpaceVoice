// Adapted from Liquid Glass's src/docs/demos/glass-tabs-basic.tsx (MIT).
import { GlassTabs } from '@/components/liquid-glass'

export const serverModes = [
  { value: 'create', label: 'Создание' },
  { value: 'join', label: 'По коду' },
] as const

export function GlassTabsBasic<Mode extends string>({
  label,
  options,
  name,
  glass,
  value,
  disabled,
  onValueChange,
}: {
  label: string
  name: string
  options: readonly { value: Mode; label: string }[]
  glass: boolean
  value: Mode
  disabled: boolean
  onValueChange: (mode: Mode) => void
}) {
  return (
    <fieldset disabled={disabled} className="serverModes">
      {glass ? (
        <GlassTabs
          name={name}
          aria-label={label}
          size="lg"
          className="serverTabs"
          value={value}
          onValueChange={onValueChange}
          options={options}
          highlightClassName="serverLens"
        />
      ) : (
        <div className="serverTabs" role="radiogroup" aria-label={label}>
          {options.map((option) => (
            <label key={option.value} className="relative">
              <input
                type="radio"
                value={option.value}
                name={name}
                className="absolute inset-0 size-full cursor-pointer opacity-0"
                checked={value === option.value}
                onChange={() => onValueChange(option.value)}
              />
              {option.label}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  )
}
