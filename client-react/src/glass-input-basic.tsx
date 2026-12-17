import { Field } from '@ui-sdk/react/field'
import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  GlassInput,
  GlassInputError,
} from '@/components/liquid-glass/glass-input'

type Props = {
  glass: boolean
  start: ReactNode
  placeholder: string
  value: string
  disabled: boolean
  readOnly: boolean
  error?: string
  fileAttempt: number
  onValueChange: (text: string) => void
  send: () => void
}

// The basic GlassInput demo uses a single-line input. Switch editors only
// when a line break is needed and carry the selection across the switch.
export function MessageInput({
  glass,
  start,
  error,
  fileAttempt,
  onValueChange,
  send,
  ...props
}: Props) {
  const multiline = !glass || props.value.includes('\n')
  const container = useRef<HTMLDivElement>(null)
  const caret = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (caret.current === null) return
    const input = container.current?.querySelector<
      HTMLInputElement | HTMLTextAreaElement
    >('input, textarea')
    input?.focus()
    input?.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [multiline])

  function insert(input: HTMLInputElement, text: string) {
    const from = input.selectionStart ?? input.value.length
    const to = input.selectionEnd ?? from
    caret.current = from + text.length
    onValueChange(input.value.slice(0, from) + text + input.value.slice(to))
  }

  function onKeyDown(
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) {
    if (
      event.key !== 'Enter' ||
      event.nativeEvent.isComposing ||
      props.readOnly
    )
      return
    if (!event.shiftKey) {
      event.preventDefault()
      send()
    } else if (event.currentTarget instanceof HTMLInputElement) {
      event.preventDefault()
      insert(event.currentTarget, '\n')
    }
  }

  const shared = { ...props, 'aria-label': 'Сообщение', onKeyDown }
  return (
    <Field
      ref={container}
      name="message"
      invalid={!!error}
      className="relative min-w-0 flex-1"
    >
      {multiline ? (
        <div className="messageArea">
          {start}
          <textarea
            {...shared}
            rows={1}
            onChange={(event) => {
              const input = event.currentTarget
              if (glass && !input.value.includes('\n'))
                caret.current = input.selectionStart
              onValueChange(input.value)
            }}
          />
        </div>
      ) : (
        <GlassInput
          {...shared}
          size="lg"
          autoComplete="off"
          clearable={false}
          start={start}
          className="w-full"
          onChange={(event) => onValueChange(event.currentTarget.value)}
          onPaste={(event) => {
            const text = event.clipboardData
              .getData('text/plain')
              .replace(/\r\n?/g, '\n')
            if (!props.readOnly && text.includes('\n')) {
              event.preventDefault()
              insert(event.currentTarget, text)
            }
          }}
        />
      )}
      <div className="composerError" role={error ? 'alert' : undefined}>
        <GlassInputError
          key={fileAttempt}
          match={!!error}
          className="max-w-full dark:bg-[#492636eb]! whitespace-normal! text-center wrap-anywhere"
        >
          {error}
        </GlassInputError>
      </div>
    </Field>
  )
}
