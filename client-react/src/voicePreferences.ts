import { useState } from 'react'

export function validTalkKey(code: string) {
  return /^(Key[A-Z]|Digit[0-9]|Space|Backquote|Numpad[0-9])$/.test(
    code,
  )
}

export function talkKeyLabel(code: string) {
  if (code === 'Space') return 'Пробел'
  if (code === 'Backquote') return 'Ё / `'
  return code.replace(/^(Key|Digit)/, '').replace('Numpad', 'Num ')
}

export type VoicePreferences = {
  pushToTalk: boolean
  talkKey: string
  input: string
  output: string
  micVolume: number
  playback: number
  mode: 'isolation' | 'studio' | 'custom'
  denoiser: 'browser' | 'rnnoise'
  noiseSuppression: boolean
  echoCancellation: boolean
  autoGainControl: boolean
}

export const defaults: VoicePreferences = {
  pushToTalk: false,
  talkKey: 'KeyV',
  input: 'default',
  output: 'default',
  micVolume: 100,
  playback: 100,
  mode: 'isolation',
  denoiser: 'rnnoise',
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
}

function readPreferences(key: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    // Keep existing browser processing for profiles saved before RNNoise.
    if (saved && saved.denoiser === undefined) saved.denoiser = 'browser'
    if (saved) {
      saved.pushToTalk ??= defaults.pushToTalk
      if (!validTalkKey(saved.talkKey)) saved.talkKey = defaults.talkKey
    }
    if (
      saved &&
      ['browser', 'rnnoise'].includes(saved.denoiser) &&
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

export function suppressNoise(p: VoicePreferences) {
  return p.mode === 'isolation' || (p.mode === 'custom' && p.noiseSuppression)
}

export function rnnoiseEnabled(p: VoicePreferences) {
  return suppressNoise(p) && p.denoiser === 'rnnoise'
}

export function processing(p: VoicePreferences) {
  const enabled = p.mode === 'isolation'
  return {
    noiseSuppression: suppressNoise(p) && p.denoiser === 'browser',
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
