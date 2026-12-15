import { useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { Delete02Icon, ImageAdd01Icon } from '@hugeicons/core-free-icons'
import { thumbnail } from './logo'
export function useLogoField(initial?: string) {
  const [logo, setLogo] = useState<string | undefined>(initial)
  const [logoError, setLogoError] = useState('')
  const [processing, setProcessing] = useState(false)
  return { logo, setLogo, logoError, setLogoError, processing, setProcessing }
}
export function LogoField({
  logo,
  setLogo,
  logoError,
  setLogoError,
  processing,
  setProcessing,
  disabled,
}: ReturnType<typeof useLogoField> & { disabled: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null)
  return (
    <>
      <div className="logoRow">
        <input
          ref={fileInput}
          type="file"
          hidden
          aria-label="Файл логотипа"
          accept="image/png,image/jpeg"
          disabled={processing || disabled}
          onChange={async (e) => {
            const file = e.target.files?.[0]
            setLogoError('')
            if (!file) return
            e.target.value = ''
            setProcessing(true)
            try {
              setLogo(await thumbnail(file))
            } catch (err) {
              setLogoError(
                err instanceof Error ? err.message : 'Ошибка логотипа',
              )
            } finally {
              setProcessing(false)
            }
          }}
        />
        <button
          type="button"
          className="chooseLogo"
          disabled={processing || disabled}
          onClick={() => fileInput.current?.click()}
        >
          <span className="logoTile">
            {logo ? (
              <img
                alt="Логотип сервера"
                src={'data:image/png;base64,' + logo}
              />
            ) : (
              <HugeiconsIcon icon={ImageAdd01Icon} size={23} aria-hidden />
            )}
          </span>
          <span>
            {processing
              ? 'Загрузка…'
              : logo
                ? 'Изменить логотип'
                : 'Добавить логотип'}
            <span className="hint">PNG или JPEG до 5 МБ</span>
          </span>
        </button>
        {(logo || logoError) && (
          <button
            type="button"
            className="removeLogo"
            disabled={processing || disabled}
            aria-label="Убрать логотип"
            title="Убрать логотип"
            onClick={() => {
              setLogoError('')
              if (fileInput.current) fileInput.current.value = ''
            }}
          >
            <HugeiconsIcon icon={Delete02Icon} size={18} aria-hidden />
          </button>
        )}
      </div>
      {logoError && <p role="alert">{logoError}</p>}
    </>
  )
}
