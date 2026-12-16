import { expect, test } from 'vitest'
import { defaults, processing, rnnoiseEnabled } from './voicePreferences'

test('RNNoise and browser noise suppression are mutually exclusive', () => {
  for (const mode of ['studio', 'isolation', 'custom'] as const) {
    for (const noiseSuppression of [true, false]) {
      for (const denoiser of ['browser', 'rnnoise'] as const) {
        const settings = { ...defaults, mode, noiseSuppression, denoiser }
        const active =
          mode === 'isolation' || (mode === 'custom' && noiseSuppression)
        expect(processing(settings).noiseSuppression).toBe(
          active && denoiser === 'browser',
        )
        expect(rnnoiseEnabled(settings)).toBe(active && denoiser === 'rnnoise')
      }
    }
  }
})
