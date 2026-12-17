import { test, expect, type Page } from '@playwright/test'
import { mockApi } from './api'

async function openVoice(page: Page) {
  await mockApi(page)
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const context = new AudioContext({ sampleRate: 48000 })
      const out = context.createMediaStreamDestination()
      const buffer = context.createBuffer(1, 48000, 48000)
      const samples = buffer.getChannelData(0)
      let seed = 5
      for (let i = 0; i < samples.length; i++) {
        seed = (seed * 16807) % 2147483647
        samples[i] = 0.08 * (seed / 2147483647 - 0.5)
      }
      const source = context.createBufferSource()
      source.buffer = buffer
      source.loop = true
      source.connect(out)
      source.start()
      Object.assign(window, { constraints })
      return out.stream
    }
    const original = AudioContext.prototype.createAnalyser
    AudioContext.prototype.createAnalyser = function () {
      const node = original.call(this)
      Object.assign(window, { meter: node })
      return node
    }
  })
  await page.goto(process.env.SPACEVOICE_UI_URL || '/')
  await page.getByLabel('Профиль').click()
  await page.getByText('Настройки', { exact: true }).click()
  await page.getByRole('button', { name: 'Голос и видео' }).click()
  await page.getByRole('button', { name: 'Голос', exact: true }).click()
}
test('RNNoise подавляет тестовый шум и переключается без двойной обработки', async ({
  page,
}) => {
  await openVoice(page)
  const rnnoise = page.getByRole('radio', { name: 'RNNoise' })
  await expect(rnnoise).toBeChecked()
  await page.getByRole('radio', { name: 'Браузер' }).click()
  await page.getByRole('button', { name: 'Проверить микрофон' }).click()
  const level = () =>
    page.evaluate(() => {
      const { meter } = window as Window & { meter?: AnalyserNode }
      if (!meter || meter.context.currentTime < 0.7) return 0
      const values = new Float32Array(meter.fftSize)
      meter.getFloatTimeDomainData(values)
      return Math.sqrt(
        values.reduce((sum, n) => sum + n * n, 0) / values.length,
      )
    })
  await expect.poll(level).toBeGreaterThan(0.015)
  const baseline = await level()
  const wasm = page.waitForResponse(
    (r) => r.url().includes('.wasm') && r.ok(),
    { timeout: 6500 },
  )
  await rnnoise.click()
  await wasm
  await expect.poll(level).toBeGreaterThan(0)
  await expect
    .poll(async () => {
      const rms = await level()
      return rms > 0 && rms < baseline * 0.5
    })
    .toBe(true)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(
    await page.evaluate(
      () =>
        (window as Window & { constraints?: MediaStreamConstraints })
          .constraints?.audio,
    ),
  ).toMatchObject({ noiseSuppression: false })
  await page.getByRole('radio', { name: 'Браузер' }).click()
  await expect.poll(level).toBeGreaterThan(0.015)
  await page.getByRole('radio', { name: /Студия/ }).check()
  await expect(rnnoise).toHaveCount(0)
})

test('при ошибке загрузки RNNoise проверка микрофона продолжает работать', async ({
  page,
}) => {
  await page.route(/\.wasm(\?|$)/, (route) => route.abort())
  await openVoice(page)
  await page.getByRole('button', { name: 'Проверить микрофон' }).click()
  await expect(page.getByRole('alert')).toContainText('RNNoise недоступен')
  await expect(
    page.getByRole('button', { name: 'Остановить проверку' }),
  ).toBeVisible()
})
