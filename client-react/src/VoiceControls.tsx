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

type ControlsProps = {
  share: Pick<
    ReturnType<typeof import('./ScreenShare').useScreenShare>,
    'state' | 'stop' | 'open'
  >
  reconnecting: boolean
  glass?: boolean
  person: VoicePerson
  location: string
  status: string
  muted: boolean
  silent: boolean
  disabled: boolean
  holdMic?: (held: boolean) => void
  talkKey: string
  toggleMic: () => void
  toggleSound: () => void
  leave: () => void
  voiceSettings?: () => void
  profile?: () => void
}

export function VoiceControls(props: ControlsProps) {
  const { person, muted, silent } = props
  const sharing = props.share.state !== 'idle'
  const Tool = props.glass ? GlassButtonGroupItem : 'button'
  const mic = props.holdMic
    ? muted
      ? 'Удерживайте кнопку или ' + props.talkKey + ', чтобы говорить'
      : 'Отпустите, чтобы выключить микрофон'
    : muted
      ? 'Включить микрофон'
      : 'Выключить микрофон'
  const sound = silent ? 'Включить звук комнаты' : 'Выключить звук комнаты'
  const tools = [
    <Tool
      key="mic"
      className={muted ? 'voice-danger' : ''}
      disabled={props.disabled}
      title={mic}
      aria-label={mic}
      onClick={props.holdMic ? undefined : props.toggleMic}
      onPointerDown={(e) => {
        if (!props.holdMic || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        props.holdMic(true)
      }}
      onLostPointerCapture={() => props.holdMic?.(false)}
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
      title="Настройки звука"
      aria-label="Настройки звука"
      onClick={props.voiceSettings}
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
        <button
          className={'shareButton' + (sharing ? ' active' : '')}
          disabled={props.reconnecting}
          onClick={sharing ? props.share.stop : props.share.open}
          title={sharing ? 'Остановить демонстрацию' : 'Демонстрация экрана'}
        >
          {icon(ScreenShareIcon, 17)}
          {sharing
            ? props.share.state === 'live'
              ? 'Остановить'
              : 'Отменить показ'
            : 'Демонстрация'}
        </button>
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
            <Avatar name={person.name} avatar={person.avatar} />
          </span>
          <span className="voice-copy">
            <b>{person.name}</b>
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
