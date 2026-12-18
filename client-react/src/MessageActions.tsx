import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassCard,
} from '@/components/liquid-glass'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  PinIcon,
  HappyIcon,
  ReplyIcon,
  Share01Icon,
  PencilEdit01Icon,
  Delete02Icon,
} from '@hugeicons/core-free-icons'
import { api, explain, type Channel, type Message } from './api'
import './message-actions.css'

const emojis = [
  '👍',
  '❤️',
  '😂',
  '🔥',
  '😮',
  '😢',
  '👏',
  '🎉',
  '🚀',
  '👎',
  '🤔',
  '🙏',
]
const titles = {
  edit: 'Изменить сообщение',
  remove: 'Удалить сообщение?',
  forward: 'Переслать сообщение',
}
type Action = keyof typeof titles
type Controls = {
  manage: boolean
  glass: boolean
  userID: string
  receive: (m: Message) => void
  reply: (m: Message) => void
  open: (action: Action, m: Message) => void
  report: (error: unknown) => void
}
export const MessageControls = createContext<Controls | null>(null)

export function Bubble({
  message,
  children,
}: {
  message: Message
  children: ReactNode
}) {
  const { manage, glass, userID, receive, reply, open, report } =
    useContext(MessageControls)!
  const [tools, setTools] = useState<'main' | 'emoji' | null>(null)
  const [top, setTop] = useState<number>()
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const mine = message.author_id === userID
  const selected = message.reactions?.[userID]
  const reactions = Object.values(message.reactions ?? {})
  function show(mode: 'main' | 'emoji') {
    const node = ref.current!
    const bounds = node.getBoundingClientRect()
    const area = node.closest('ol')!.getBoundingClientRect()
    const height = mode === 'main' ? 52 : 100
    // Keep controls reachable on partially visible and very tall messages.
    setTop(
      bounds.top - area.top >= height
        ? undefined
        : Math.min(bounds.height, area.bottom - bounds.top - height),
    )
    setTools(mode)
  }
  async function react(emoji: string) {
    setTools(null)
    if (busy) return
    setBusy(true)
    try {
      receive(
        await api<Message>(
          'messages/' + message.id + '/reaction',
          { emoji: emoji === selected ? '' : emoji },
          'PUT',
        ),
      )
    } catch (err) {
      report(err)
    } finally {
      setBusy(false)
    }
  }
  if (message.deleted)
    return <div className="bubble removed">Сообщение удалено</div>
  function toolbar() {
    const actions = [
      ...(manage
        ? [
            {
              label: message.pinned ? 'Открепить' : 'Закрепить',
              icon: PinIcon,
              run: async () => {
                if (busy) return
                setBusy(true)
                try {
                  receive(
                    await api<Message>(
                      'messages/' + message.id + '/pin',
                      { pinned: !message.pinned },
                      'PUT',
                    ),
                  )
                } catch (error) {
                  report(error)
                } finally {
                  setBusy(false)
                }
              },
            },
          ]
        : []),
      { label: 'Добавить реакцию', icon: HappyIcon, run: () => show('emoji') },
      { label: 'Ответить', icon: ReplyIcon, run: () => reply(message) },
      {
        label: 'Переслать',
        icon: Share01Icon,
        run: () => open('forward', message),
      },
      ...(mine
        ? [
            {
              label: 'Изменить',
              icon: PencilEdit01Icon,
              run: () => open('edit', message),
            },
            {
              label: 'Удалить',
              icon: Delete02Icon,
              run: () => open('remove', message),
            },
          ]
        : []),
    ]
    if (tools === 'emoji') {
      const choices = emojis.map((emoji) => (
        <button
          key={emoji}
          aria-label={'Реакция ' + emoji}
          aria-pressed={selected === emoji}
          onClick={() => react(emoji)}
        >
          {emoji}
        </button>
      ))
      return glass ? (
        <GlassCard className="emojiGrid" tint={0.88}>
          {choices}
        </GlassCard>
      ) : (
        <div className="emojiGrid">{choices}</div>
      )
    }
    const buttons = actions.map(({ label, icon, run }) => {
      const props = {
        'aria-label': label,
        title: label,
        onClick: () => {
          setTools(null)
          run()
        },
      }
      const glyph = <HugeiconsIcon icon={icon} size={18} />
      return glass ? (
        <GlassButtonGroupItem key={label} {...props}>
          {glyph}
        </GlassButtonGroupItem>
      ) : (
        <button key={label} {...props}>
          {glyph}
        </button>
      )
    })
    return glass ? (
      <GlassButtonGroup
        aria-label="Действия с сообщением"
        className="bg-neutral-800 text-white"
      >
        {buttons}
      </GlassButtonGroup>
    ) : (
      <div role="toolbar" aria-label="Действия с сообщением">
        {buttons}
      </div>
    )
  }
  return (
    <div
      ref={ref}
      className="bubble"
      tabIndex={0}
      onPointerEnter={() => show('main')}
      onPointerLeave={() => {
        if (!ref.current?.matches(':focus-visible, :has(:focus-visible)'))
          setTools(null)
      }}
      onFocus={(e) => {
        if (e.target === e.currentTarget) show('main')
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setTools(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          ref.current?.focus()
          setTools(null)
        }
      }}
    >
      {children}
      {reactions.length > 0 && (
        <div className="reactionCounts">
          {emojis
            .filter((e) => reactions.includes(e))
            .map((e) => (
              <button
                key={e}
                disabled={busy}
                aria-pressed={e === selected}
                onClick={() => react(e)}
              >
                {e} {reactions.filter((v) => v === e).length}
              </button>
            ))}
        </div>
      )}
      {tools && (
        <div
          style={{ top }}
          className={'messageTools' + (top !== undefined ? ' below' : '')}
          onMouseDown={(e) => e.preventDefault()}
        >
          {toolbar()}
        </div>
      )}
    </div>
  )
}

export function MessageDialog({
  action,
  message,
  channels,
  close,
  done,
  glass,
}: {
  action: Action
  message: Message
  channels: Channel[]
  close: () => void
  done: (m: Message, target?: Channel) => void
  glass: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState(message.text)
  const [target, setTarget] = useState<Channel>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [clientID] = useState(() => crypto.randomUUID())
  const edit = action === 'edit',
    forward = action === 'forward'
  const choices = channels.filter((c) => c.kind === 'text')
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  async function submit() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const saved = forward
        ? await api<Message>('channels/' + target!.id + '/messages', {
            forward_id: message.id,
            client_message_id: clientID,
          })
        : await api<Message>(
            'messages/' + message.id,
            edit ? { text: text.trim() } : undefined,
            edit ? 'PATCH' : 'DELETE',
          )
      done(saved, target)
    } catch (err) {
      setError(explain(err))
      setBusy(false)
    }
  }
  const confirm = {
    disabled:
      busy || (forward ? !target : edit && !text.trim() && !message.file_name),
    onClick: submit,
  }
  const label = edit ? 'Сохранить' : forward ? 'Переслать' : 'Удалить'
  return (
    <dialog
      ref={dialog}
      className="messageDialog"
      aria-label={titles[action]}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <h2>{titles[action]}</h2>
      {edit ? (
        <textarea
          aria-label="Текст сообщения"
          disabled={busy}
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              !confirm.disabled
            ) {
              e.preventDefault()
              void submit()
            }
          }}
        />
      ) : (
        <blockquote>{message.text || message.file_name}</blockquote>
      )}
      {forward && (
        <div className="forwardTargets">
          {choices.map((c) => (
            <button
              key={c.id}
              disabled={busy}
              aria-pressed={target?.id === c.id}
              onClick={() => setTarget(c)}
            >
              # {c.name}
              {c.private ? ' · Закрытый' : ''}
            </button>
          ))}
        </div>
      )}
      {action === 'remove' && (
        <p>Сообщение и вложения будут удалены для всех.</p>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="messageConfirm">
        <button disabled={busy} onClick={close}>
          Отмена
        </button>
        {glass ? (
          <GlassButton
            material="tinted"
            className={
              action === 'remove'
                ? 'bg-red-600 text-white'
                : 'bg-blue-600 text-white'
            }
            {...confirm}
          >
            {label}
          </GlassButton>
        ) : (
          <button {...confirm}>{label}</button>
        )}
      </div>
    </dialog>
  )
}
