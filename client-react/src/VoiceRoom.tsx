import { useEffect, useRef, useState } from 'react'
import {
  Room,
  RoomEvent,
  Track,
  type LocalAudioTrack,
  type RemoteTrack,
  type RemoteParticipant,
  type RemoteTrackPublication,
} from 'livekit-client'
import { ApiError, api, explain, type Channel } from './api'
import { createPortal } from 'react-dom'
import { GlassCard } from '@/components/liquid-glass'
import {
  capture,
  talkKeyLabel,
  defaults,
  rnnoiseEnabled,
  processing,
  type VoicePreferences,
} from './voicePreferences'
import { MicrophoneProcessor } from './microphone'
import { useScreenShare, ScreenViewer, type Screen } from './ScreenShare'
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
  tracks: Map<RemoteTrack, HTMLMediaElement>
  micChanges: Promise<void>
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

// The screen and its sound can be published at different times.
function useSubscription(publication?: RemoteTrackPublication) {
  useEffect(() => {
    if (!publication) return
    publication.setSubscribed(true)
    return () => publication.setSubscribed(false)
  }, [publication])
}

type Props = {
  chatID?: string
  watchOnJoin?: string
  onWatch?: () => void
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
  chatID,
  watchOnJoin,
  onWatch,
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
  const share = useScreenShare()
  const [remote, setRemote] = useState<Screen[]>([])
  const initialWatch = useRef(watchOnJoin)
  const [watching, setWatching] = useState('')
  const [volume, setVolume] = useState(80)
  const screenVolume = useRef(volume)
  const mine = people[0]
  const screens =
    share.preview && mine
      ? [
          {
            id: mine.id,
            key: share.preview.id,
            name: 'Мой экран',
            track: share.preview,
            local: true,
          },
          ...remote,
        ]
      : remote
  const selected = screens.find((s) => s.key === watching)
  function watch(id: string) {
    const screen = screens.find((s) => s.id === id)
    if (screen) {
      setWatching(screen.key)
      onWatch?.()
    }
  }
  const listening = selected?.local ? undefined : selected?.id
  const screenAudio = useRef<string | undefined>(undefined)
  const silent = useRef(false)
  useEffect(() => {
    screenVolume.current = volume
    screenAudio.current = listening
    audio.current
      ?.querySelectorAll<HTMLAudioElement>('audio[data-screen]')
      .forEach(applyMute)
  }, [listening, volume])
  useEffect(() => {
    if (!selected && watching) setWatching('')
  }, [selected, watching])
  useSubscription(selected?.video)
  useSubscription(selected?.audio)
  const [soundOff, setSoundOff] = useState(false)

  const latest = useRef(preferences)
  useEffect(() => {
    latest.current = preferences
    active.current?.processor.setVolume(preferences.micVolume)
    audio.current?.querySelectorAll('audio').forEach((element) => {
      applyMute(element)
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

  const resumeMic = useRef(false)
  function toggleSound() {
    if (!silent.current) {
      resumeMic.current =
        !!active.current?.wantMic && !latest.current.pushToTalk
      setSilent(true)
      requestMic(false)
    } else {
      setSilent(false)
      if (resumeMic.current && !latest.current.pushToTalk) requestMic(true)
      resumeMic.current = false
    }
  }
  function applyMute(element: HTMLMediaElement) {
    const source = element.dataset.screen
    element.volume =
      (source === undefined ? latest.current.playback : screenVolume.current) /
      100
    element.muted =
      silent.current || (source !== undefined && source !== screenAudio.current)
  }
  function setSilent(value: boolean) {
    silent.current = value
    setSoundOff(value)
    audio.current?.querySelectorAll('audio').forEach(applyMute)
  }

  function dispose() {
    const attempt = active.current
    if (!attempt) return
    attempt.wantMic = false
    attempt.processor.setMuted(true)
    share.stop()
    setRemote([])
    setWatching('')
    active.current = undefined
    attempt.cancel.abort()
    attempt.room.removeAllListeners()
    for (const [track, element] of attempt.tracks) {
      track.detach()
      element.remove()
    }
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
      tracks: new Map(),
      micChanges: Promise.resolve(),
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
    function syncScreens() {
      if (!current()) return
      const items: Screen[] = []
      for (const p of room.remoteParticipants.values()) {
        const video = p.getTrackPublication?.(Track.Source.ScreenShare)
        if (video)
          items.push({
            id: p.identity,
            key: video.trackSid,
            name: p.name || p.identity,
            track: video.track?.mediaStreamTrack,
            video,
            audio: p.getTrackPublication(Track.Source.ScreenShareAudio),
          })
        const mic = p.getTrackPublication?.(Track.Source.Microphone)
        if (mic && !mic.isDesired) mic.setSubscribed(true)
      }
      setRemote(items)
      const requested = items.find((s) => s.id === initialWatch.current)
      if (requested) {
        initialWatch.current = undefined
        setWatching(requested.key)
      }
    }
    const sync = () => {
      syncScreens()
      syncPeople()
      syncMic()
    }
    const attach = (
      track: RemoteTrack,
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (track.kind === Track.Kind.Video) {
        syncScreens()
        return
      }
      if (
        !current() ||
        !audio.current ||
        track.kind !== Track.Kind.Audio ||
        attempt.tracks.has(track)
      )
        return
      const element = track.attach()
      attempt.tracks.set(track, element)
      delete element.dataset.screen
      if (publication?.source === Track.Source.ScreenShareAudio && participant)
        element.dataset.screen = participant.identity
      applyMute(element)
      audio.current.append(element)
    }
    room
      .on(RoomEvent.TrackSubscribed, attach)
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind === Track.Kind.Video) queueMicrotask(syncScreens)
        // LiveKit can detach and recycle the node before this event.
        const element = attempt.tracks.get(track)
        if (element) {
          attempt.tracks.delete(track)
          track.detach()
          element.remove()
        }
      })
      .on(RoomEvent.ParticipantConnected, sync)
      .on(RoomEvent.ParticipantDisconnected, sync)
      .on(RoomEvent.ActiveSpeakersChanged, syncPeople)
      .on(RoomEvent.TrackPublished, sync)
      .on(RoomEvent.TrackUnpublished, () => queueMicrotask(sync))
      .on(RoomEvent.LocalTrackPublished, sync)
      .on(RoomEvent.LocalTrackUnpublished, sync)
      .on(RoomEvent.TrackMuted, sync)
      .on(RoomEvent.TrackUnmuted, sync)
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (current()) setPlayBlocked(!room.canPlaybackAudio)
      })
      .on(RoomEvent.Reconnecting, () => {
        if (!current()) return
        share.stop()
        attempt.reconnecting = true
        if (latest.current.pushToTalk) requestMic(false)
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
        autoSubscribe: false,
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
      initialWatch.current = undefined
      if (!latest.current.pushToTalk) requestMic(true)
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

  function requestMic(enabling: boolean) {
    const attempt = active.current
    if (
      !attempt ||
      attempt.wantMic === enabling ||
      (enabling && (attempt.reconnecting || silent.current))
    )
      return
    attempt.wantMic = enabling
    // Close the audio path immediately, even during permission or publication.
    attempt.processor.setMuted(!enabling)
    if (!enabling) {
      const track = attempt.room.localParticipant.getTrackPublication(
        Track.Source.Microphone,
      )?.track
      if (track) track.mediaStreamTrack.enabled = false
      setMuted(true)
    }
    attempt.micChanges = attempt.micChanges.then(async () => {
      if (active.current !== attempt || attempt.wantMic !== enabling) return
      await applyMic(attempt, enabling)
    })
  }

  async function applyMic(attempt: Attempt, enabling: boolean) {
    setMicPending(true)
    setError('')
    try {
      if (enabling) {
        const published = await enableMic(attempt)
        if (active.current !== attempt) published?.track?.stop()
      } else {
        await muteLocal(attempt.room)
      }
    } catch {
      if (active.current === attempt) {
        if (enabling) {
          attempt.wantMic = false
          attempt.processor.setMuted(true)
        }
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

  const { pushToTalk, talkKey } = preferences
  useEffect(() => {
    if (!pushToTalk || phase !== 'connected') return
    const release = () => requestMic(false)
    release()
    const down = (e: KeyboardEvent) => {
      if (
        e.code !== talkKey ||
        e.repeat ||
        e.isComposing ||
        e.defaultPrevented ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        document.hidden ||
        document.querySelector('dialog[open], [role="dialog"]') ||
        (e.target instanceof Element &&
          e.target.closest(
            'input, textarea, select, [contenteditable], [role="textbox"]',
          ))
      )
        return
      e.preventDefault()
      requestMic(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === talkKey) release()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', release)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', release)
      release()
    }
  }, [pushToTalk, talkKey, phase, channel.id])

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
          share={share}
          reconnecting={phase === 'reconnecting'}
          person={withProfile(people[0], profiles)}
          voiceSettings={voiceSettings}
          location={[channel.name, server].filter(Boolean).join(' / ')}
          status={status[phase]}
          muted={muted}
          silent={soundOff}
          disabled={
            soundOff ||
            (!pushToTalk && micPending) ||
            (muted && phase === 'reconnecting')
          }
          toggleMic={() => requestMic(muted)}
          holdMic={pushToTalk ? requestMic : undefined}
          talkKey={talkKeyLabel(talkKey)}
          toggleSound={toggleSound}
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
      {connected && share.preview && (
        <button className="localPreview" onClick={() => watch(mine.id)}>
          Предпросмотр экрана
        </button>
      )}
      {connected && share.notice && (
        <div className="shareNotice" role="note">
          {share.notice}
        </div>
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
            self={mine?.id}
            onWatch={connected ? watch : undefined}
            profiles={profiles}
            people={
              connected
                ? people.map((p, index) => ({
                    ...p,
                    muted: index ? p.muted : muted,
                    live: screens.some((s) => s.id === p.id),
                  }))
                : preview
            }
          />,
          roster,
        )}
      {connected && active.current && share.dialog(active.current.room, glass)}
      {connected && share.state === 'live' && (
        <div className="mobileShare">
          Вы показываете экран
          <button onClick={share.stop}>Завершить показ</button>
        </div>
      )}
      {connected && selected && (
        <ScreenViewer
          screens={screens}
          selected={selected}
          select={setWatching}
          chatID={chatID}
          volume={volume}
          setVolume={setVolume}
          close={() => setWatching('')}
        />
      )}
      <div ref={audio} hidden />
    </>
  )
}
