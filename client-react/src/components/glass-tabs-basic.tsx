// Adapted from Liquid Glass's src/docs/demos/glass-tabs-basic.tsx (MIT).
import { GlassTabs } from '@/components/liquid-glass'

const options = [
  { value: 'create', label: 'Создание' },
  { value: 'join', label: 'По коду' },
] as const

type Mode = (typeof options)[number]['value']

export function GlassTabsBasic({
  glass,
  value,
  disabled,
  onValueChange,
}: {
  glass: boolean
  value: Mode
  disabled: boolean
  onValueChange: (mode: Mode) => void
}) {
  const label = 'Способ добавления сервера'
  return (
    <fieldset disabled={disabled} className="serverModes">
      {glass ? (
        <GlassTabs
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
            <label key={option.value}>
              <input
                type="radio"
                name="serverMode"
                className="sr-only"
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
