import { Field, FieldLabel } from '@ui-sdk/react/field'
import { GlassInput } from '@/components/liquid-glass/glass-input'

type Props = {
  glass: boolean
  label: string
  clearLabel: string
  name: string
  value: string
  onValueChange: (value: string) => void
  placeholder: string
  disabled?: boolean
  required?: boolean
  maxLength?: number
  autoCapitalize?: string
  spellCheck?: boolean
}

export function DialogInput({
  glass,
  label,
  clearLabel,
  onValueChange,
  ...input
}: Props) {
  const layout = 'grid min-w-0 gap-2 text-sm font-medium wrap-anywhere'
  return glass ? (
    <Field className={layout} name={input.name}>
      <FieldLabel>{label}</FieldLabel>
      <GlassInput
        {...input}
        autoComplete="off"
        className="dialogInput w-full min-w-0"
        size="lg"
        shake={false}
        clearLabel={clearLabel}
        onValueChange={onValueChange}
      />
    </Field>
  ) : (
    <label className={layout}>
      {label}
      <input
        {...input}
        autoComplete="off"
        className="h-12 min-w-0 rounded-full bg-white/10 px-4 text-base"
        onChange={(e) => onValueChange(e.target.value)}
      />
    </label>
  )
}
