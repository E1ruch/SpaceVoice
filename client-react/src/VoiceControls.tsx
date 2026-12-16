import { useEffect, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  CallEnd01Icon,
  FullSignalIcon,
  HeadphonesIcon,
  HeadphoneOffIcon,
  Mic01Icon,
  MicOff01Icon,
  ScreenShareIcon,
  Settings02Icon,
  VideoOffIcon,
} from '@hugeicons/core-free-icons'
import { Avatar } from './Chat'
import type { Room } from 'livekit-client'

import {
  GlassButtonGroup,
  GlassButtonGroupItem,
} from '@/components/liquid-glass'
import { VoiceWave, type VoicePerson } from './VoiceRoster'

function icon(shape: typeof Mic01Icon, size = 19) {
  return <HugeiconsIcon icon={shape} size={size} aria-hidden />
}

function Duration() {
  const [start] = useState(Date.now)
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - start) / 1000)),
      1000,
    )
    return () => clearInterval(timer)
  }, [start])
  return (
    <time>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </time>
  )
}

function Devices({ room, open }: { room: Room; open: boolean }) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (!open) return
    const media = navigator.mediaDevices
    if (!media?.enumerateDevices) return
    const refresh = () =>
      media
        .enumerateDevices()
        .then(setDevices)
        .catch(() => setError('Устройства недоступны'))
    void refresh()
    media.addEventListener('devicechange', refresh)
    return () => media.removeEventListener('devicechange', refresh)
  }, [open])
  async function change(kind: 'audioinput' | 'audiooutput', id: string) {
    setPending(true)
    setError('')
    try {
      if (!(await room.switchActiveDevice(kind, id)))
        setError('Не удалось сменить устройство')
    } catch {
      setError('Не удалось сменить устройство')
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="voice-devices">
      {(['audioinput', 'audiooutput'] as const).map((kind) => {
        const input = kind === 'audioinput'
        const options = devices.filter(
          (d) => d.kind === kind && d.deviceId && d.deviceId !== 'default',
        )
        const supported = input || 'setSinkId' in HTMLMediaElement.prototype
        return (
          <label key={kind}>
            {input ? 'Микрофон' : 'Вывод звука'}
            <select
              disabled={pending || !supported || !options.length}
              value={
                open ? (room.getActiveDevice(kind) ?? 'default') : 'default'
              }
              onChange={(event) => void change(kind, event.target.value)}
            >
              <option value="default">Системный по умолчанию</option>
              {options.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Устройство ' + (i + 1)}
                </option>
              ))}
            </select>
          </label>
        )
      })}
      {error && <div role="alert">{error}</div>}
    </div>
  )
}

type ControlsProps = {
  glass?: boolean
  room: Room
  person: VoicePerson
  location: string
  status: string
  count: number
  muted: boolean
  silent: boolean
  disabled: boolean
  toggleMic: () => void
  toggleSound: () => void
  leave: () => void
  profile?: () => void
}

export function VoiceControls(props: ControlsProps) {
  const [settings, setSettings] = useState(false)
  const { person, muted, silent } = props
  const Tool = props.glass ? GlassButtonGroupItem : 'button'
  const mic = muted ? 'Включить микрофон' : 'Выключить микрофон'
  const sound = silent ? 'Включить звук комнаты' : 'Выключить звук комнаты'
  const tools = [
    <Tool
      key="mic"
      className={muted ? 'voice-danger' : ''}
      disabled={props.disabled}
      title={mic}
      aria-label={mic}
      onClick={props.toggleMic}
    >
      <HugeiconsIcon
        key={mic}
        icon={muted ? MicOff01Icon : Mic01Icon}
        size={18}
        aria-hidden
      />
    </Tool>,
    <Tool
      key="sound"
      className={silent ? 'voice-danger' : ''}
      title={sound}
      aria-label={sound}
      onClick={props.toggleSound}
    >
      <HugeiconsIcon
        key={sound}
        icon={silent ? HeadphoneOffIcon : HeadphonesIcon}
        size={18}
        aria-hidden
      />
    </Tool>,
    <Tool
      key="settings"
      aria-expanded={settings}
      title="Настройки звука"
      aria-label="Настройки звука"
      onClick={() => setSettings(!settings)}
    >
      {icon(Settings02Icon)}
    </Tool>,
  ]
  return (
    <>
      <div className="voice-line">
        <span className="voice-signal">{icon(FullSignalIcon)}</span>
        <div className="voice-copy">
          <b role="status">{props.status}</b>
          <span title={props.location}>{props.location}</span>
        </div>
        <Duration />
        <button
          className="voice-danger"
          title="Выйти"
          aria-label="Выйти"
          onClick={props.leave}
        >
          {icon(CallEnd01Icon)}
        </button>
      </div>
      <div className="voice-line voice-media">
        <button disabled title="Камера появится позже">
          {icon(VideoOffIcon, 17)}Камера
        </button>
        <button disabled title="Демонстрация экрана появится позже">
          {icon(ScreenShareIcon, 17)}Демонстрация
        </button>
      </div>
      <div className="voice-settings" inert={!settings} data-open={settings}>
        <div>
          <Devices room={props.room} open={settings} />
        </div>
      </div>
      <div
        className="voice-line voice-self"
        data-speaking={person.speaking && !muted}
      >
        <button
          className="voice-profile"
          onClick={props.profile}
          title={person.name}
        >
          <span className="voice-avatar">
            <Avatar name={person.name} />
          </span>
          <span className="voice-copy">
            <b>{person.name}</b>
            <span>В комнате ({props.count})</span>
          </span>
          {person.speaking && !muted && <VoiceWave />}
        </button>
        {props.glass ? (
          <GlassButtonGroup
            aria-label="Управление звуком"
            material="clear"
            tint={0.82}
            className="voice-tools"
            tempo="quick"
          >
            {tools}
          </GlassButtonGroup>
        ) : (
          <div className="voice-tools">{tools}</div>
        )}
      </div>
    </>
  )
}
