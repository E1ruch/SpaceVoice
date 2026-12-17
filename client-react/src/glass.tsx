import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
} from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from '@/components/liquid-glass/glass-dropdown-menu'

export function useGlass() {
  const [available, setAvailable] = useState(
    () => !!document.createElement('canvas').getContext('webgl2'),
  )
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem('spacevoice.glass') !== 'off'
    } catch {
      return true
    }
  })
  const [reduced, setReduced] = useState(
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(motion.matches)
    const lost = () => setAvailable(false)
    motion.addEventListener('change', update)
    document.addEventListener('webglcontextlost', lost, true)
    return () => {
      motion.removeEventListener('change', update)
      document.removeEventListener('webglcontextlost', lost, true)
    }
  }, [])
  return {
    glass: available && enabled && !reduced,
    toggle: () => {
      setEnabled(!enabled)
      try {
        localStorage.setItem('spacevoice.glass', enabled ? 'off' : 'on')
      } catch {
        // Keep the current preference in memory when storage is blocked.
      }
    },
    reason: reduced
      ? 'Включено уменьшение движения'
      : available
        ? ''
        : 'WebGL2 недоступен',
  }
}

type Tool = {
  label: string
  icon: ReactNode
  run: () => void
  secondary?: boolean
  pressed?: boolean
}
export function ChannelTools({
  glass,
  tools,
}: {
  glass: boolean
  tools: Tool[]
}) {
  const buttons = tools.map(({ label, icon, run, secondary, pressed }) => {
    const props = {
      'aria-label': label,
      title: label,
      onClick: run,
      'aria-pressed': pressed,
      className: secondary ? 'secondary' : '',
    }
    return glass ? (
      <GlassButtonGroupItem key={label} {...props}>
        {icon}
      </GlassButtonGroupItem>
    ) : (
      <button key={label} {...props}>
        {icon}
      </button>
    )
  })
  return glass ? (
    <GlassButtonGroup
      aria-label="Инструменты канала"
      className="channelToolsBar bg-neutral-800 text-white"
      size="lg"
    >
      {buttons}
    </GlassButtonGroup>
  ) : (
    <div
      role="group"
      aria-label="Инструменты канала"
      className="channelToolsBar"
    >
      {buttons}
    </div>
  )
}

export function Search({
  glass,
  value,
  change,
}: {
  glass: boolean
  value: string
  change: (text: string) => void
}) {
  const props = {
    'aria-label': 'Поиск в канале',
    placeholder: 'Поиск в канале',
    value,
  }
  return glass ? (
    <GlassInput
      {...props}
      className="w-full field"
      clearLabel="Очистить поиск"
      onValueChange={change}
    />
  ) : (
    <div className="field">
      <input {...props} onChange={(e) => change(e.target.value)} />
      {value && (
        <button
          aria-label="Очистить поиск"
          onClick={(e) => {
            change('')
            e.currentTarget.parentElement?.querySelector('input')?.focus()
          }}
        >
          ×
        </button>
      )}
    </div>
  )
}

type Action = { label: string; icon: ReactNode; run?: () => void }
export function ActionMenu({
  profileName,
  glass,
  children,
  actions,
  initial = false,
}: {
  glass: boolean
  children: ReactNode
  actions: Action[]
  initial?: boolean
  profileName?: string
}) {
  const trigger = profileName
    ? {
        className: 'profileTrigger',
        'aria-label': 'Профиль',
        title: profileName,
      }
    : { className: 'server' }
  const popupClass = profileName ? 'popup accountMenu' : 'popup'
  const [open, setOpen] = useState(initial)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (glass || !open) return
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [glass, open])
  if (glass)
    return (
      <GlassDropdownMenu open={open} onOpenChange={setOpen} tempo="quick">
        <GlassDropdownMenuTrigger {...trigger}>
          {children}
        </GlassDropdownMenuTrigger>
        <GlassDropdownMenuContent
          align={profileName ? 'end' : 'start'}
          className={popupClass}
        >
          {actions.map((a) => (
            <GlassDropdownMenuItem
              key={a.label}
              disabled={!a.run}
              onSelect={a.run}
            >
              {a.icon}
              {a.label}
            </GlassDropdownMenuItem>
          ))}
        </GlassDropdownMenuContent>
      </GlassDropdownMenu>
    )
  return (
    <div
      ref={root}
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setOpen(false)
          e.currentTarget.querySelector('button')?.focus()
        }
      }}
    >
      <button {...trigger} aria-expanded={open} onClick={() => setOpen(!open)}>
        {children}
      </button>
      {open && (
        <div className={popupClass + ' solid'}>
          {actions.map((a) => (
            <button
              key={a.label}
              disabled={!a.run}
              onClick={() => {
                setOpen(false)
                a.run?.()
              }}
            >
              {a.icon}
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
