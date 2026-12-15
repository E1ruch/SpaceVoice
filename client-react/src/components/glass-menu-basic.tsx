import { HugeiconsIcon } from '@hugeicons/react'
import {
  Copy01Icon,
  Delete02Icon,
  EllipsisIcon,
  Share08Icon,
} from '@hugeicons/core-free-icons'
import {
  Menu,
  MenuTrigger,
  MenuContent,
  MenuItem,
  MenuSeparator,
} from '@ui-sdk/react/menu'
import {
  GlassMenu,
  GlassMenuTrigger,
  GlassMenuContent,
  GlassMenuItem,
  GlassMenuSeparator,
} from '@/components/liquid-glass/glass-menu'

export function GlassMenuBasic({
  glass,
  disabled,
  copy,
  remove,
  share,
  label = 'Действия с каналом',
  duplicateLabel = 'Дублировать',
}: {
  glass: boolean
  disabled: boolean
  copy: () => void
  remove: () => void
  share?: () => void
  label?: string
  duplicateLabel?: string
}) {
  const Item = glass ? GlassMenuItem : MenuItem
  const row = glass
    ? undefined
    : 'flex h-10 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 font-medium outline-none data-[highlighted]:bg-white/10 data-[destructive]:text-red-400'
  const items = (
    <>
      <Item onSelect={copy} className={row}>
        <HugeiconsIcon icon={Copy01Icon} size={16} aria-hidden />
        {duplicateLabel}
      </Item>
      {share && (
        <Item onSelect={share} className={row}>
          <HugeiconsIcon icon={Share08Icon} size={16} aria-hidden />
          Поделиться
        </Item>
      )}
      {glass ? (
        <GlassMenuSeparator />
      ) : (
        <MenuSeparator className="mx-3.5 my-1 h-px bg-current/15" />
      )}
      <Item destructive onSelect={remove} className={row}>
        <HugeiconsIcon icon={Delete02Icon} size={16} aria-hidden />
        Удалить
      </Item>
    </>
  )
  const trigger = <HugeiconsIcon icon={EllipsisIcon} size={19} aria-hidden />
  return glass ? (
    <GlassMenu>
      <GlassMenuTrigger
        aria-label={label}
        disabled={disabled}
        className="size-8! p-0!"
      >
        {trigger}
      </GlassMenuTrigger>
      <GlassMenuContent align="end" className="tracking-normal">
        {items}
      </GlassMenuContent>
    </GlassMenu>
  ) : (
    <Menu>
      <MenuTrigger aria-label={label} disabled={disabled} className="tool">
        {trigger}
      </MenuTrigger>
      <MenuContent
        align="end"
        sideOffset={8}
        className="min-w-44 rounded-3xl border border-white/10 bg-neutral-900 p-1.5 text-[15px] tracking-normal text-white"
      >
        {items}
      </MenuContent>
    </Menu>
  )
}
