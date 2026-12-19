import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  },
})

test('Экран и звук через LiveKit при выключенном микрофоне', async ({
  browser,
}) => {
  const app = process.env.SPACEVOICE_TEST_APP_URL
  test.skip(!app, 'Requires isolated API and LiveKit')
  test.setTimeout(60000)
  const headers = { Origin: new URL(app!).origin }
  const users = await Promise.all(
    ['Ведущий', 'Зритель'].map(async (display_name) => {
      const ctx = await browser.newContext({
        baseURL: app,
        permissions: ['microphone'],
      })
      const post = async (path: string, data?: object) => {
        const result = await ctx.request.post('/v1/' + path, { headers, data })
        expect(result.ok(), await result.text()).toBeTruthy()
        return result.json()
      }
      const credentials = {
        email: randomUUID() + '@example.test',
        password: 'spacevoice-test-password',
      }
      await post('auth/register', { ...credentials, display_name })
      await post('auth/login', credentials)
      return { ctx, post, page: await ctx.newPage() }
    }),
  )
  try {
    const [host, guest] = users
    const { id } = await host.post('spaces', { name: 'Проверка экрана' })
    const { code } = await host.post('spaces/' + id + '/invites')
    await guest.post('invites/accept', { code })
    await host.post('spaces/' + id + '/channels', {
      kind: 'voice',
      name: 'Эфир',
    })
    await host.post('spaces/' + id + '/channels', {
      kind: 'text',
      name: 'новости',
    })
    for (const { page } of users) {
      await page.goto('/')
      await page.getByRole('button', { name: 'Эфир', exact: true }).click()
      await page.getByTitle('Выключить микрофон').click()
      await expect(page.getByTitle('Включить микрофон')).toBeVisible()
    }
    const sender = host.page
    const viewer = guest.page
    await viewer.getByRole('button', { name: 'общий', exact: true }).click()
    await expect(viewer.locator('h1')).toHaveText('общий')
    await sender.evaluate(() => {
      // Substitute only the OS picker. The WebRTC tracks and SFU are real.
      let n = 0
      navigator.mediaDevices.getDisplayMedia = async (options) => {
        n++
        if (n === 1) throw new DOMException('cancel', 'NotAllowedError')
        const canvas = document.createElement('canvas')
        canvas.width = 640
        canvas.height = 360
        const ctx = canvas.getContext('2d')!
        const timer = setInterval(() => {
          ctx.fillStyle = '#22cc88'
          ctx.fillRect(0, 0, 640, 360)
          ctx.fillStyle = 'black'
          ctx.fillText(String(performance.now()), 30, 40)
        }, 50)
        const stream = canvas.captureStream(20)
        const context = new AudioContext()
        if (n === 2) {
          const tone = context.createOscillator()
          tone.frequency.value = 750
          const dest = context.createMediaStreamDestination()
          tone.connect(dest)
          tone.start()
          stream.addTrack(dest.stream.getAudioTracks()[0])
        }
        Object.assign(window, { capture: { stream, options, context, timer } })
        return stream
      }
    })
    const open = async () => sender.getByTitle('Демонстрация экрана').click()
    const start = async () =>
      sender.getByRole('button', { name: 'Выбрать источник' }).click()
    await open()
    await start()
    await expect(sender.getByText(/Выбор отменён/)).toBeVisible()
    await open()
    const settings = sender.getByRole('dialog', { name: 'Демонстрация экрана' })
    if (await settings.locator('select').count()) {
      await sender.getByLabel('Разрешение').selectOption('720p')
      await sender.getByLabel('Частота кадров').selectOption('15')
    } else {
      await settings.getByRole('combobox').first().click()
      await sender.getByRole('option', { name: 'До 720p' }).click()
      await settings.getByRole('combobox').last().click()
      await sender.getByRole('option', { name: '15 кадр/с' }).click()
    }
    await start()
    await expect(sender.getByText('Передаётся звук источника')).toBeVisible()
    expect(
      await sender.evaluate(() => Reflect.get(window, 'capture').options),
    ).toMatchObject({
      audio: true,
      video: { height: { max: 720 }, frameRate: { max: 15 } },
    })
    const video = viewer.locator('.screenViewer video')
    const badge = viewer.locator('.livePerson').filter({ hasText: 'Ведущий' })
    const watch = async () => {
      await expect(badge).toContainText('В ЭФИРЕ')
      await expect(video).toHaveCount(0)
      await expect(viewer.locator('audio[data-screen]')).toHaveCount(0)
      await badge.click()
      await viewer.getByText('Смотреть трансляцию', { exact: true }).click()
      await expect(video).toBeVisible()
    }
    await expect(sender.locator('.screenViewer')).toHaveCount(0)
    await sender.getByRole('button', { name: 'Предпросмотр экрана' }).click()
    await expect(sender.locator('.screenViewer video')).toHaveJSProperty(
      'muted',
      true,
    )
    await expect
      .poll(() =>
        sender
          .locator('.screenViewer video')
          .evaluate((v: HTMLVideoElement) => v.videoWidth),
      )
      .toBe(640)
    await sender.getByTitle('Закрыть просмотр').click()
    await expect(sender.getByTitle('Остановить демонстрацию')).toBeVisible()
    await expect
      .poll(async () =>
        Object.values(
          await (
            await guest.ctx.request.get('/v1/spaces/' + id + '/voice-presence')
          ).json(),
        )
          .flat()
          .some((p: any) => p.live),
      )
      .toBe(true)
    await watch()
    const size = viewer.getByRole('separator', { name: 'Высота трансляции' })
    const oldHeight = await video.evaluate((v) => v.clientHeight)
    await size.press('ArrowUp')
    await expect
      .poll(() => video.evaluate((v) => v.clientHeight))
      .toBeLessThan(oldHeight)

    await expect
      .poll(() =>
        video.evaluate((v: HTMLVideoElement) => {
          if (!v.videoWidth) return false
          const ctx = document.createElement('canvas').getContext('2d')!
          ctx.drawImage(v, 0, 0, 1, 1)
          const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
          return g > 150 && r < 90 && b > 90
        }),
      )
      .toBe(true)
    const audio = viewer.locator('audio[data-screen]')
    await expect(audio).toHaveCount(1)
    await audio.evaluate(async (el: HTMLAudioElement) => {
      const context = new AudioContext({ sampleRate: 48000 })
      await context.resume()
      const meter = context.createAnalyser()
      meter.fftSize = 2048
      context
        .createMediaStreamSource(el.srcObject as MediaStream)
        .connect(meter)
      Object.assign(window, { meter })
    })
    await expect
      .poll(() =>
        viewer.evaluate(() => {
          const meter = Reflect.get(window, 'meter') as AnalyserNode
          const bins = new Float32Array(meter.frequencyBinCount)
          meter.getFloatFrequencyData(bins)
          return bins[32] > -55 && bins[32] > bins[50] + 15
        }),
      )
      .toBe(true)
    await viewer.screenshot({
      path: test.info().outputPath('screen-viewer.png'),
    })
    await viewer.getByTitle('На весь экран').click()
    await expect
      .poll(() => viewer.evaluate(() => !!document.fullscreenElement))
      .toBe(true)
    await viewer.getByTitle('Выйти из полноэкранного режима').click()
    await viewer.getByTitle('Выключить звук комнаты').click()
    await expect(audio).toHaveJSProperty('muted', true)
    await viewer.getByTitle('Включить звук комнаты').click()
    await expect(audio).toHaveJSProperty('muted', false)
    const volume = viewer.getByRole('slider', { name: 'Громкость трансляции' })
    await volume.press('ArrowLeft')
    await expect(audio).toHaveJSProperty('volume', 0.79)
    await viewer.getByRole('button', { name: 'новости', exact: true }).click()
    await expect(viewer.locator('.screenViewer.floating video')).toBeVisible()
    await viewer.screenshot({ path: test.info().outputPath('screen-mini.png') })
    const grip = viewer.getByTitle('Переместить окно')
    const box = (await grip.boundingBox())!
    await grip.hover()
    await viewer.mouse.down()
    await viewer.mouse.move(box.x - 65, box.y - 50, { steps: 5 })
    await viewer.mouse.up()
    await expect
      .poll(async () => (await grip.boundingBox())!.x)
      .toBeLessThan(box.x - 25)
    await viewer.getByTitle('Вернуть в чат').click()
    await expect(size).toBeVisible()
    await viewer.getByTitle('Картинка в картинке').click()
    await viewer.getByTitle('Закрыть просмотр').click()
    await expect(viewer.getByTitle('Включить микрофон')).toBeVisible()
    await watch()
    await expect(audio).toHaveJSProperty('volume', 0.79)
    await sender.evaluate(() =>
      Reflect.get(window, 'capture')
        .stream.getVideoTracks()[0]
        .dispatchEvent(new Event('ended')),
    )
    await expect(video).toHaveCount(0)
    await expect(audio).toHaveCount(0)
    await open()
    await start()
    await expect(sender.getByText(/Браузер не передал звук/)).toBeVisible()
    await watch()
    await sender.getByTitle('Остановить демонстрацию').click()
    await expect(video).toHaveCount(0)
    await expect(sender.getByTitle('Включить микрофон')).toBeVisible()
    await open()
    await sender
      .getByRole('checkbox', { name: 'Передавать звук источника' })
      .click()
    await start()
    await expect(sender.getByText('Показ без звука источника')).toBeVisible()
    expect(
      await sender.evaluate(() => Reflect.get(window, 'capture').options.audio),
    ).toBe(false)
    await viewer.getByTitle('Выйти', { exact: true }).click()
    await expect(badge).toBeVisible({ timeout: 8000 })
    await badge.click()
    await viewer.getByRole('button', { name: 'Войти и смотреть' }).click()
    await expect(video).toBeVisible({ timeout: 10000 })
    await sender.getByTitle('Выйти', { exact: true }).click()
    await expect(video).toHaveCount(0)
    expect(
      await sender.evaluate(
        () =>
          Reflect.get(window, 'capture').stream.getVideoTracks()[0].readyState,
      ),
    ).toBe('ended')
  } finally {
    await Promise.all(users.map((u) => u.ctx.close()))
  }
})
