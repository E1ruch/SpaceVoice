import { useEffect, useRef, useState } from 'react'
import {
  Room,
  RoomEvent,
  Track,
  type LocalAudioTrack,
  type RemoteTrack,
} from 'livekit-client'
import { ApiError, api, explain, type Channel } from './api'
import { createPortal } from 'react-dom'
import { GlassCard } from '@/components/liquid-glass'
import {
  capture,
  defaults,
  rnnoiseEnabled,
  processing,
  type VoicePreferences,
} from './voicePreferences'
import { MicrophoneProcessor } from './microphone'
import { VoiceControls } from './VoiceControls'
import {
  VoiceRoster,
  withProfile,
  type VoiceProfiles,
  type VoicePerson,
} from './VoiceRoster'

type Phase = 'joining' | 'connected' | 'reconnecting' | 'failed'
const status: Record<Phase, string> = {
  joining: 'Подключаемся…',
  connected: 'Подключено',
  reconnecting: 'Восстанавливаем связь…',
  failed: 'Нет подключения',
}
type Attempt = {
  room: Room
  processor: MicrophoneProcessor
  devices: { input: string; output: string }
  changes: Promise<void>
  cancel: AbortController
  tracks: Set<RemoteTrack>
  wantMic: boolean
  reconnecting: boolean
}

// The SDK's setMicrophoneEnabled waits for republishing to finish. Mute
// the current track locally first so an in-progress reconnect cannot delay it.
async function muteLocal(room: Room) {
  const publication = room.localParticipant.getTrackPublication(
    Track.Source.Microphone,
  )
  if (publication?.track) publication.track.mediaStreamTrack.enabled = false
  await publication?.mute()
}

type Props = {
  channel: Channel
  preferences?: VoicePreferences
  close: () => void
  profiles?: VoiceProfiles
  voiceSettings?: () => void
  profile?: () => void
  server?: string
  glass?: boolean
  dock?: HTMLElement | null
  onVoiceSpace?: (spaceId?: string) => void
  preview?: VoicePerson[]
  roster?: HTMLElement | null
}

export function VoiceRoom({
  channel,
  preferences = defaults,
  close,
  profile,
  profiles,
  voiceSettings,
  server,
  glass,
  dock,
  roster,
  preview,
  onVoiceSpace,
}: Props) {
  const active = useRef<Attempt | undefined>(undefined)
  const audio = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<Phase>('joining')
  const [error, setError] = useState('')
  const [noiseNotice, setNoiseNotice] = useState('')
  const [muted, setMuted] = useState(true)
  const [micPending, setMicPending] = useState(false)
  const [playBlocked, setPlayBlocked] = useState(false)
  const [people, setPeople] = useState<VoicePerson[]>([])
  const silent = useRef(false)
  const [soundOff, setSoundOff] = useState(false)

  const latest = useRef(preferences)
  useEffect(() => {
    latest.current = preferences
    active.current?.processor.setVolume(preferences.micVolume)
    audio.current?.querySelectorAll('audio').forEach((element) => {
      element.volume = preferences.playback / 100
    })
  }, [preferences])

  const {
    input,
    output,
    mode,
    denoiser,
    noiseSuppression,
    echoCancellation,
    autoGainControl,
  } = preferences
  useEffect(() => {
    const attempt = active.current
    if (!attempt || phase !== 'connected') return
    const { room, processor } = attempt
    const previous = attempt.devices
    attempt.devices = { input, output }
    async function apply() {
      if (
        previous.output !== output &&
        'setSinkId' in HTMLMediaElement.prototype
      ) {
        if (!(await room.switchActiveDevice('audiooutput', output)))
          throw new Error()
      }
      const track = room.localParticipant.getTrackPublication(
        Track.Source.Microphone,
      )?.audioTrack
      if (!track || active.current !== attempt) return
      if (
        previous.input !== input &&
        !(await room.switchActiveDevice('audioinput', input))
      )
        throw new Error()
      if (active.current !== attempt) return
      const settings = latest.current
      await track.applyConstraints(processing(settings))
      if (active.current === attempt)
        await processor.setFilter(rnnoiseEnabled(settings))
    }
    attempt.changes = attempt.changes.then(apply).catch(() => {
      if (active.current === attempt)
        setError(
          'Не удалось применить настройки звука. Проверьте выбранные устройства.',
        )
    })
  }, [
    phase,
    input,
    output,
    mode,
    denoiser,
    noiseSuppression,
    echoCancellation,
    autoGainControl,
  ])

  function setSilent(value: boolean) {
    silent.current = value
    setSoundOff(value)
    audio.current?.querySelectorAll('audio').forEach((element) => {
      element.muted = value
    })
  }

  function dispose() {
    const attempt = active.current
    if (!attempt) return
    active.current = undefined
    attempt.cancel.abort()
    attempt.room.removeAllListeners()
    for (const track of attempt.tracks)
      for (const element of track.detach()) element.remove()
    attempt.tracks.clear()
    void attempt.room.disconnect().catch(() => {})
  }
  useEffect(() => {
    void join()
    return dispose
  }, [channel.id])

  async function join() {
    if (active.current) return
    setError('')
    setNoiseNotice('')
    setSilent(false)
    setMuted(true)
    setMicPending(false)
    setPeople([])
    setPlayBlocked(false)
    setPhase('joining')
    const room = new Room()
    const attempt: Attempt = {
      room,
      processor: new MicrophoneProcessor((message) => {
        if (active.current === attempt) setNoiseNotice(message)
      }),
      devices: { input: 'default', output: 'default' },
      changes: Promise.resolve(),
      cancel: new AbortController(),
      tracks: new Set(),
      wantMic: false,
      reconnecting: false,
    }
    attempt.processor.setVolume(latest.current.micVolume)
    active.current = attempt
    const current = () => active.current === attempt
    const syncMic = () => {
      if (!current()) return
      if (!attempt.wantMic && room.localParticipant.isMicrophoneEnabled) {
        void muteLocal(room).catch(() => {
          if (current())
            setError(
              'Не удалось подтвердить выключение микрофона. При необходимости выйдите из комнаты.',
            )
        })
      }
      setMuted(!attempt.wantMic || !room.localParticipant.isMicrophoneEnabled)
    }
    const syncPeople = () => {
      if (!current()) return
      setPeople(
        [room.localParticipant, ...room.remoteParticipants.values()].map(
          (p) => ({
            id: p.identity,
            name: p.name || p.identity,
            speaking: p.isSpeaking,
            muted: !p.isMicrophoneEnabled,
          }),
        ),
      )
    }
    const sync = () => {
      syncPeople()
      syncMic()
    }
    const attach = (track: RemoteTrack) => {
      if (
        !current() ||
        !audio.current ||
        track.kind !== Track.Kind.Audio ||
        attempt.tracks.has(track)
      )
        return
      attempt.tracks.add(track)
      const element = track.attach()
      element.volume = latest.current.playback / 100
      element.muted = silent.current
      audio.current.append(element)
    }
    room
      .on(RoomEvent.TrackSubscribed, attach)
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        if (attempt.tracks.delete(track))
          for (const element of track.detach()) element.remove()
      })
      .on(RoomEvent.ParticipantConnected, sync)
      .on(RoomEvent.ParticipantDisconnected, sync)
      .on(RoomEvent.ActiveSpeakersChanged, syncPeople)
      .on(RoomEvent.TrackPublished, sync)
      .on(RoomEvent.TrackUnpublished, sync)
      .on(RoomEvent.LocalTrackPublished, sync)
      .on(RoomEvent.LocalTrackUnpublished, sync)
      .on(RoomEvent.TrackMuted, sync)
      .on(RoomEvent.TrackUnmuted, sync)
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (current()) setPlayBlocked(!room.canPlaybackAudio)
      })
      .on(RoomEvent.Reconnecting, () => {
        if (!current()) return
        attempt.reconnecting = true
        if (!room.localParticipant.isMicrophoneEnabled) attempt.wantMic = false
        setPhase('reconnecting')
        syncMic()
      })
      .on(RoomEvent.Reconnected, () => {
        if (current()) {
          attempt.reconnecting = false
          setPhase('connected')
          sync()
        }
      })
      .on(RoomEvent.Disconnected, () => {
        if (!current()) return
        dispose()
        setPhase('failed')
        setPeople([])
        setError('Связь прервалась. Подключитесь снова.')
      })
    try {
      const token = await api<{
        server_url: string
        participant_token: string
      }>(
        'channels/' + encodeURIComponent(channel.id) + '/voice-token',
        {},
        'POST',
        attempt.cancel.signal,
      )
      if (!current()) return
      await room.connect(token.server_url, token.participant_token, {
        maxRetries: 0,
        websocketTimeout: 10000,
        peerConnectionTimeout: 10000,
      })
      if (!current()) {
        await room.disconnect()
        return
      }
      setPhase('connected')
      setPlayBlocked(!room.canPlaybackAudio)
      sync()
    } catch (cause) {
      if (!current()) return
      dispose()
      setPhase('failed')
      setPeople([])
      setError(
        cause instanceof ApiError
          ? explain(cause)
          : 'Не удалось подключиться к голосовой комнате. Попробуйте снова.',
      )
    }
  }

  async function enableMic(attempt: Attempt) {
    const participant = attempt.room.localParticipant
    if (participant.getTrackPublication(Track.Source.Microphone)?.track) {
      const publication = await participant.setMicrophoneEnabled(true)
      if (publication?.track && attempt.wantMic && active.current === attempt)
        publication.track.mediaStreamTrack.enabled = true
      return publication
    }
    // Apply gain before publishing, including when input volume is set to zero.
    const [track] = await participant.createTracks({
      audio: capture(latest.current),
    })
    try {
      if (active.current !== attempt || !attempt.wantMic) {
        track.stop()
        return
      }
      await attempt.processor.setFilter(rnnoiseEnabled(latest.current))
      await (track as LocalAudioTrack).setProcessor(attempt.processor)
      if (active.current !== attempt || !attempt.wantMic) {
        track.stop()
        return
      }
      return await participant.publishTrack(track)
    } catch (error) {
      track.stop()
      throw error
    }
  }

  async function toggleMic() {
    const attempt = active.current
    if (!attempt || micPending) return
    const enabling = muted
    if (enabling && (attempt.reconnecting || phase !== 'connected')) return
    attempt.wantMic = enabling
    if (!enabling) setMuted(true)
    setMicPending(true)
    setError('')
    try {
      if (enabling) {
        const published = await enableMic(attempt)
        if (active.current !== attempt) published?.track?.stop()
        else if (!attempt.wantMic) await muteLocal(attempt.room)
      } else {
        await muteLocal(attempt.room)
      }
    } catch {
      if (active.current === attempt) {
        if (enabling) attempt.wantMic = false
        setError(
          enabling
            ? 'Микрофон недоступен. Проверьте разрешение в браузере или продолжайте слушать.'
            : 'Не удалось подтвердить выключение микрофона. При необходимости выйдите из комнаты.',
        )
      }
    } finally {
      if (active.current === attempt) {
        setMuted(
          !attempt.wantMic ||
            !attempt.room.localParticipant.isMicrophoneEnabled,
        )
        setMicPending(false)
      }
    }
  }

  const connected = phase === 'connected' || phase === 'reconnecting'
  useEffect(() => {
    if (!connected) return
    onVoiceSpace?.(channel.space_id)
    return () => onVoiceSpace?.(undefined)
  }, [connected, channel.space_id, onVoiceSpace])

  useEffect(() => {
    if (connected && roster) roster.scrollIntoView({ block: 'nearest' })
  }, [connected, roster])

  const leave = () => {
    dispose()
    close()
  }
  const contents = (
    <>
      {connected && active.current && people.length ? (
        <VoiceControls
          glass={glass}
          person={withProfile(people[0], profiles)}
          voiceSettings={voiceSettings}
          count={people.length}
          location={[channel.name, server].filter(Boolean).join(' / ')}
          status={status[phase]}
          muted={muted}
          silent={soundOff}
          disabled={micPending || (muted && phase === 'reconnecting')}
          toggleMic={toggleMic}
          toggleSound={() => setSilent(!soundOff)}
          leave={leave}
          profile={profile}
        />
      ) : (
        <div className="voice-entry">
          <div className="voice-copy">
            <b>{channel.name}</b>
            <span role="status">{status[phase]}</span>
          </div>
          {phase === 'failed' && (
            <button className="primary" onClick={join}>
              Повторить вход
            </button>
          )}
          <button onClick={leave}>
            {phase === 'joining' ? 'Отменить' : 'Закрыть'}
          </button>
        </div>
      )}
      {playBlocked && phase === 'connected' && !soundOff && (
        <button
          onClick={() =>
            void active.current?.room
              .startAudio()
              .catch(() =>
                setError(
                  'Браузер блокирует звук. Проверьте разрешение на воспроизведение.',
                ),
              )
          }
        >
          Включить звук
        </button>
      )}
      {connected && noiseNotice && <div role="alert">{noiseNotice}</div>}
      {error && <div role="alert">{error}</div>}
    </>
  )
  const panel = (
    <section
      className="voice-panel"
      aria-label="Голосовая комната"
      data-phase={phase}
    >
      {glass ? (
        <GlassCard className="voice-card rounded-[20px]" tint={0.78}>
          {contents}
        </GlassCard>
      ) : (
        <div className="voice-card">{contents}</div>
      )}
    </section>
  )
  return (
    <>
      {connected && dock ? createPortal(panel, dock) : panel}
      {roster &&
        createPortal(
          <VoiceRoster
            profiles={profiles}
            people={
              connected
                ? people.map((p, index) => (index ? p : { ...p, muted }))
                : preview
            }
          />,
          roster,
        )}
      <div ref={audio} hidden />
    </>
  )
}
