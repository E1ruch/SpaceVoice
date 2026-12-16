import { useState } from 'react'

export function InviteLink({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  const link = new URL('/', location.origin)
  link.hash = new URLSearchParams({ invite: code }).toString()
  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        className="text-sm text-[#58aaff]"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(link.href)
            setCopied(true)
          } catch {
            setManual(true)
          }
        }}
      >
        {copied ? 'Ссылка скопирована' : 'Копировать ссылку-приглашение'}
      </button>
      {manual && (
        <input
          className="settingsText"
          aria-label="Ссылка-приглашение"
          readOnly
          value={link.href}
          onFocus={(e) => e.target.select()}
        />
      )}
    </div>
  )
}
