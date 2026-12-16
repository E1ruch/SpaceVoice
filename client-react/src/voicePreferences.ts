import { useState } from 'react'
import type { AudioProcessorOptions } from 'livekit-client'

export type VoicePreferences = {
  input: string
  output: string
  micVolume: number
  playback: number
  mode: 'isolation' | 'studio' | 'custom'
  noiseSuppression: boolean
  echoCancellation: boolean
  autoGainControl: boolean
}

export const defaults: VoicePreferences = {
  input: 'default',
  output: 'default',
  micVolume: 100,
  playback: 100,
  mode: 'isolation',
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
}

function readPreferences(key: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      saved &&
      Object.entries(defaults).every(
        ([k, v]) => typeof saved[k] === typeof v,
      ) &&
      ['studio', 'isolation', 'custom'].includes(saved.mode) &&
      [saved.micVolume, saved.playback].every(
        (n) => Number.isInteger(n) && n >= 0 && n <= 100,
      )
    )
      return saved as VoicePreferences
  } catch {
    /* Storage may be disabled. */
  }
  return defaults
}

export function useVoicePreferences(userId: string) {
  const key = 'spacevoice.voice.' + userId
  const [values, setValues] = useState(() => readPreferences(key))
  const [temporary, setTemporary] = useState(false)
  function change(patch: Partial<VoicePreferences>) {
    const next = { ...values, ...patch }
    setValues(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setTemporary(false)
    } catch {
      setTemporary(true)
    }
  }
  return { values, change, temporary }
}

export function processing(p: VoicePreferences) {
  const enabled = p.mode === 'isolation'
  return {
    noiseSuppression: p.mode === 'custom' ? p.noiseSuppression : enabled,
    echoCancellation: p.mode === 'custom' ? p.echoCancellation : enabled,
    autoGainControl: p.mode === 'custom' ? p.autoGainControl : enabled,
  }
}

export function capture(p: VoicePreferences) {
  return {
    ...processing(p),
    ...(p.input !== 'default' && { deviceId: p.input }),
  }
}

// The room owns the AudioContext. Only release the nodes created for this track.
export class MicrophoneGain {
  name = 'SpaceVoice microphone level'
  processedTrack?: MediaStreamTrack
  private source?: MediaStreamAudioSourceNode
  private gain?: GainNode
  private volume = 100
  setVolume(volume: number) {
    this.volume = volume
    if (this.gain)
      this.gain.gain.setTargetAtTime(
        volume / 100,
        this.gain.context.currentTime,
        0.01,
      )
  }
  async init({ track, audioContext }: AudioProcessorOptions) {
    this.source = audioContext.createMediaStreamSource(new MediaStream([track]))
    this.gain = audioContext.createGain()
    this.gain.gain.value = this.volume / 100
    const output = audioContext.createMediaStreamDestination()
    this.source.connect(this.gain).connect(output)
    this.processedTrack = output.stream.getAudioTracks()[0]
  }
  async restart(options: AudioProcessorOptions) {
    await this.destroy()
    await this.init(options)
  }
  async destroy() {
    this.source?.disconnect()
    this.gain?.disconnect()
    this.processedTrack?.stop()
    this.gain = undefined
    this.source = undefined
    this.processedTrack = undefined
  }
}
