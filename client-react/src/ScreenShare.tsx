import { HugeiconsIcon } from '@hugeicons/react'
import {
  Cancel01Icon,
  FullScreenIcon,
  PictureInPictureIcon,
  PictureInPictureExitIcon,
  VolumeHighIcon,
} from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState } from 'react'
import { Track, type Room, type RemoteTrackPublication } from 'livekit-client'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogTitle,
  GlassDialogDescription,
  GlassDialogFooter,
} from '@/components/liquid-glass/glass-dialog'
import './screen-share.css'

const profiles = {
  '720p': { width: 1280, height: 720, bitrate: 2500000 },
  '1080p': { width: 1920, height: 1080, bitrate: 5000000 },
}
type Quality = keyof typeof profiles
type Session = { room: Room; stream?: MediaStream }
export type Screen = {
  id: string
  key: string
  name: string
  track?: MediaStreamTrack
  local?: boolean
  video?: RemoteTrackPublication
  audio?: RemoteTrackPublication
}

export function useScreenShare() {
  const session = useRef<Session | null>(null)
  const [state, setState] = useState<
    'idle' | 'choosing' | 'publishing' | 'live'
  >('idle')
  const [notice, setNotice] = useState('')
  const [settings, setSettings] = useState(false)
  const [sound, setSound] = useState(true)
  const [quality, setQuality] = useState<Quality>('1080p')
  const [fps, setFps] = useState(30)

  function stop() {
    const current = session.current
    session.current = null
    setSettings(false)
    setState('idle')
    setNotice('')
    if (!current) return
    for (const track of current.stream?.getTracks() ?? []) {
      track.stop()
      void current.room.localParticipant.unpublishTrack(track).catch(() => {})
    }
  }

  async function start(room: Room) {
    if (session.current) return
    setSettings(false)
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setNotice(
        'Демонстрация недоступна. Откройте приложение по HTTPS или на localhost в браузере с поддержкой захвата экрана.',
      )
      return
    }
    const current: Session = { room }
    session.current = current
    setNotice('')
    setState('choosing')
    const { width, height, bitrate } = profiles[quality]
    try {
      const options = {
        video: {
          width: { ideal: width, max: width },
          height: { ideal: height, max: height },
          frameRate: { ideal: fps, max: fps },
        },
        audio: sound,
        systemAudio: sound ? 'include' : 'exclude',
        selfBrowserSurface: 'exclude',
      }
      const stream = await navigator.mediaDevices.getDisplayMedia(options)
      if (session.current !== current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      current.stream = stream
      const [video] = stream.getVideoTracks()
      const [audio] = stream.getAudioTracks()
      if (!video || video.readyState === 'ended') throw new Error()
      // Do not keep unexpected tracks open, even if a browser ignores the request.
      for (const track of stream.getTracks()) {
        if (track !== video && (!sound || track !== audio)) track.stop()
      }
      video.addEventListener(
        'ended',
        () => {
          if (session.current === current) stop()
        },
        { once: true },
      )
      setState('publishing')
      const participant = room.localParticipant
      // A leave or browser stop can overtake either publish promise.
      async function publish(track: MediaStreamTrack, source: Track.Source) {
        await participant.publishTrack(track, {
          source,
          simulcast: false,
          screenShareEncoding: {
            maxBitrate: fps === 60 ? bitrate * 2 : bitrate,
            maxFramerate: fps,
          },
        })
        if (session.current === current) return true
        await participant.unpublishTrack(track)
        return false
      }
      if (!(await publish(video, Track.Source.ScreenShare))) return
      if (sound && audio && audio.readyState === 'live') {
        const lost = () => {
          if (session.current === current)
            setNotice('Показ продолжается без звука источника.')
        }
        audio.addEventListener('ended', lost, { once: true })
        if (!(await publish(audio, Track.Source.ScreenShareAudio))) return
        if (audio.readyState === 'live') setNotice('Передаётся звук источника')
        else lost()
      } else {
        setNotice(
          sound
            ? 'Браузер не передал звук. Для показа со звуком выберите другой источник и разрешите передачу аудио.'
            : 'Показ без звука источника',
        )
      }
      setState('live')
    } catch (error) {
      if (session.current !== current) return
      const choosing = !current.stream
      stop()
      if (
        choosing &&
        error instanceof DOMException &&
        ['NotAllowedError', 'AbortError'].includes(error.name)
      ) {
        setNotice('Показ не начат. Выбор отменён или доступ запрещён.')
      } else
        setNotice(
          'Не удалось начать показ. Проверьте разрешение на запись экрана и подключение.',
        )
    }
  }

  return {
    state,
    notice,
    preview:
      state === 'live'
        ? session.current?.stream?.getVideoTracks()[0]
        : undefined,
    start,
    stop,
    open: () => setSettings(true),
    dialog: (room: Room, glass?: boolean) =>
      settings ? (
        <ShareDialog
          glass={glass}
          quality={quality}
          fps={fps}
          sound={sound}
          setSound={setSound}
          setQuality={setQuality}
          setFps={setFps}
          cancel={() => setSettings(false)}
          start={() => void start(room)}
        />
      ) : null,
  }
}

function ShareDialog({
  quality,
  fps,
  sound,
  setQuality,
  setFps,
  setSound,
  cancel,
  start,
  glass,
}: {
  quality: Quality
  fps: number
  sound: boolean
  setQuality: (v: Quality) => void
  setFps: (v: number) => void
  setSound: (v: boolean) => void
  cancel: () => void
  start: () => void
  glass?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [glass])
  function choice(
    label: string,
    value: string,
    options: { value: string; label: string }[],
    change: (v: string) => void,
  ) {
    if (glass)
      return (
        <GlassSelect
          className="w-full! min-w-0 [&_button]:text-white!"
          tempo="quick"
          label={label}
          options={options}
          value={value}
          onValueChange={(v) => {
            if (v !== null) change(v)
          }}
        />
      )
    return (
      <label>
        {label}
        <select value={value} onChange={(e) => change(e.target.value)}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    )
  }
  const title = 'Демонстрация экрана'
  const description = 'Показ увидят участники голосовой комнаты.'
  const audioLabel = 'Передавать звук источника'
  const fields = (
    <div className="shareFields">
      <div className="shareOptions">
        {choice(
          'Разрешение',
          quality,
          Object.keys(profiles).map((value) => ({
            value,
            label: 'До ' + value,
          })),
          (v) => setQuality(v as Quality),
        )}
        {choice(
          'Частота кадров',
          String(fps),
          [15, 30, 60].map((f) => ({ value: String(f), label: f + ' кадр/с' })),
          (v) => setFps(Number(v)),
        )}
      </div>
      {glass ? (
        <Checkbox
          theme="dark"
          label={audioLabel}
          checked={sound}
          onChange={setSound}
        />
      ) : (
        <label className="shareAudio">
          <input
            type="checkbox"
            checked={sound}
            onChange={(e) => setSound(e.target.checked)}
          />
          {audioLabel}
        </label>
      )}
      <p>
        {sound
          ? 'В следующем окне разрешите передачу звука. Системный звук может включать другие приложения и голоса собеседников.'
          : 'Микрофон управляется отдельно в панели звонка.'}
      </p>
    </div>
  )
  if (glass)
    return (
      <GlassDialog
        open
        onOpenChange={(open) => {
          if (!open) cancel()
        }}
      >
        <GlassDialogContent tint={0.85}>
          <GlassDialogTitle>{title}</GlassDialogTitle>
          <GlassDialogDescription>{description}</GlassDialogDescription>
          {fields}
          <GlassDialogFooter>
            <GlassButton size="lg" tint={0.9} onClick={cancel}>
              Отмена
            </GlassButton>
            <GlassButton
              size="lg"
              material="tinted"
              className="bg-[#0A84FF] text-white"
              onClick={start}
            >
              Выбрать источник
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    )
  return (
    <dialog
      className="shareSettings"
      ref={ref}
      aria-label={title}
      onCancel={cancel}
    >
      <h2>{title}</h2>
      <p>{description}</p>
      {fields}
      <footer>
        <button onClick={cancel}>Отмена</button>
        <button className="primary" onClick={start}>
          Выбрать источник
        </button>
      </footer>
    </dialog>
  )
}

export function ScreenViewer({
  screens,
  selected,
  select,
  chatID,
  close,
  volume,
  setVolume,
}: {
  screens: Screen[]
  selected: Screen
  select: (key: string) => void
  chatID?: string
  close: () => void
  volume: number
  setVolume: (v: number) => void
}) {
  const panel = useRef<HTMLElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [full, setFull] = useState(false)
  const [error, setError] = useState('')
  const [height, setHeight] = useState(40)
  const [floating, setFloating] = useState(false)
  const [position, setPosition] = useState<{ right: number; bottom: number }>()
  const previousChat = useRef(chatID)
  useEffect(() => {
    if (previousChat.current !== chatID) setFloating(true)
    previousChat.current = chatID
  }, [chatID])
  useEffect(() => {
    const change = () => setFull(document.fullscreenElement === panel.current)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])
  useEffect(() => {
    const element = video.current
    setError('')
    if (!element || !selected.track) return
    // Preview carries only the video track. The capture belongs to the publisher.
    element.srcObject = new MediaStream([selected.track])
    return () => {
      element.srcObject = null
    }
  }, [selected.track])
  const pip = floating && !full
  const fullscreen = full ? 'Выйти из полноэкранного режима' : 'На весь экран'
  const mode = pip ? 'Вернуть в чат' : 'Картинка в картинке'
  function resize(v: number) {
    setHeight(Math.max(18, Math.min(65, Math.round(v))))
  }
  return (
    <section
      ref={panel}
      className={'screenViewer' + (pip ? ' floating' : '')}
      style={pip ? position : undefined}
      aria-label="Просмотр трансляции"
    >
      <div className="screenBar">
        <span className="screenLive">
          {selected.local ? 'Предпросмотр' : 'В эфире'}
        </span>
        {screens.length === 1 ? (
          <strong>{selected.name}</strong>
        ) : (
          <select
            aria-label="Трансляция"
            value={selected.key}
            onChange={(e) => select(e.target.value)}
          >
            {screens.map((s) => (
              <option key={s.key} value={s.key}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {pip && (
          <div
            className="grabScreen"
            title="Переместить окно"
            onPointerDown={(e) =>
              e.currentTarget.setPointerCapture(e.pointerId)
            }
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
              const box = panel.current!.getBoundingClientRect()
              setPosition({
                right: Math.max(
                  4,
                  Math.min(
                    innerWidth - box.width - 4,
                    innerWidth - box.right - e.movementX,
                  ),
                ),
                bottom: Math.max(
                  4,
                  Math.min(
                    innerHeight - box.height - 4,
                    innerHeight - box.bottom - e.movementY,
                  ),
                ),
              })
            }}
          >
            ⠿
          </div>
        )}
        {!full && (
          <button
            title={mode}
            aria-label={mode}
            onClick={() => setFloating(!floating)}
          >
            <HugeiconsIcon
              icon={pip ? PictureInPictureExitIcon : PictureInPictureIcon}
              size={17}
            />
          </button>
        )}
        {document.fullscreenEnabled && (
          <button
            title={fullscreen}
            aria-label={fullscreen}
            onClick={async () => {
              try {
                setError('')
                if (full) await document.exitFullscreen()
                else await panel.current?.requestFullscreen()
              } catch {
                setError('Полноэкранный режим недоступен')
              }
            }}
          >
            <HugeiconsIcon icon={FullScreenIcon} size={17} />
          </button>
        )}
        <button
          title="Закрыть просмотр"
          aria-label="Закрыть просмотр"
          onClick={close}
        >
          <HugeiconsIcon icon={Cancel01Icon} size={17} />
        </button>
      </div>
      {error && <div role="alert">{error}</div>}
      {selected.track ? (
        <video
          ref={video}
          muted
          autoPlay
          playsInline
          style={!full && !pip ? { height: height + 'dvh' } : undefined}
          aria-label={'Экран · ' + selected.name}
        />
      ) : (
        <p className="screenWaiting">Подключаем трансляцию…</p>
      )}
      {!selected.local && (
        <div className="streamVolume">
          {selected.audio ? (
            <>
              <HugeiconsIcon icon={VolumeHighIcon} size={17} />
              <input
                aria-label="Громкость трансляции"
                type="range"
                min="0"
                max="100"
                value={volume}
                onChange={(e) => setVolume(e.target.valueAsNumber)}
              />
              <span>{volume}%</span>
            </>
          ) : (
            <span>Без звука источника</span>
          )}
        </div>
      )}
      {!full && !pip && (
        <div
          className="resizeScreen"
          role="separator"
          aria-label="Высота трансляции"
          aria-orientation="horizontal"
          aria-valuenow={height}
          aria-valuemin={18}
          aria-valuemax={65}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              resize(height + (e.key === 'ArrowDown' ? 3 : -3))
            }
          }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId) && video.current)
              resize(
                ((e.clientY -
                  video.current.getBoundingClientRect().top -
                  (selected.local ? 0 : 34)) *
                  100) /
                  innerHeight,
              )
          }}
        />
      )}
    </section>
  )
}
