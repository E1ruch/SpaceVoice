import { test, expect, type Page } from '@playwright/test'
import { mockApi } from './api'

test('панель звонка остаётся при переходе между чатами', async ({ page }) => {
  await mockApi(page)
  await page.route('**/v1/spaces', (route) =>
    route.fulfill({
      json: [
        { id: 'a', name: 'Орбита', role: 'owner' },
        { id: 'b', name: 'Марс', role: 'owner' },
      ],
    }),
  )
  await page.route('**/v1/spaces/b/channels', (route) =>
    route.fulfill({ json: [] }),
  )
  await mockVoice(page)
  await page.setViewportSize({ width: 1366, height: 820 })
  await page.goto('/')
  const orbit = page.locator('.rail').getByRole('button', { name: 'Орбита' })
  const badge = orbit.locator('.voice-badge')
  await expect(badge).toHaveCount(0)
  await page.getByRole('button', { name: 'Лобби', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Голосовая комната' })
  await expect(panel.getByRole('status')).toHaveText('Подключено')
  await expect(
    panel.getByRole('button', { name: 'Выключить микрофон' }),
  ).toBeVisible()
  const roster = page.getByRole('list', { name: 'Участники голосовой комнаты' })
  await expect(roster.getByRole('listitem')).toHaveCount(2)
  await expect(roster.locator('[data-speaking=true]')).toHaveText(/Мария/)
  await expect(roster).toBeInViewport({ ratio: 0.99 })
  await page.getByRole('button', { name: 'новости', exact: true }).click()
  await expect(badge).toBeVisible()
  await page.locator('.rail').getByRole('button', { name: 'Марс' }).click()
  await expect(orbit).toHaveAttribute('aria-current', 'false')
  await expect(badge).toBeVisible()
  await expect(page.locator('.rail .voice-badge')).toHaveCount(1)
  await orbit.click()
  await expect(roster).toBeVisible()
  await panel.getByTitle('Выключить звук комнаты').click()
  await expect(panel.getByTitle('Включить звук комнаты')).toBeVisible()
  await panel.getByTitle('Настройки звука').click()
  const profile = page.getByRole('dialog', { name: 'Профиль' })
  await expect(
    profile.getByRole('heading', { name: 'Голос', exact: true }),
  ).toBeVisible()
  await profile.getByRole('button', { name: 'Закрыть' }).click()
  await panel.getByTitle('Выйти').click()
  await expect(panel).toHaveCount(0)
  await expect(badge).toHaveCount(0)
  await expect(roster).toHaveCount(0)
})

test('состав комнаты обновляется без входа и запроса токена', async ({
  page,
}) => {
  await mockApi(page)
  let joined = false
  let occupied = true
  await page.route('**/v1/channels/5/voice-token', (route) => {
    joined = true
    return route.abort()
  })
  await page.route('**/v1/spaces/a/voice-presence', (route) =>
    route.fulfill({
      json: occupied
        ? { '5': [{ id: 'guest', name: 'Мария', muted: true }] }
        : {},
    }),
  )
  await page.goto('/')
  const roster = page.getByRole('list', { name: 'Участники голосовой комнаты' })
  await expect(roster).toContainText('Мария')
  await expect(roster.getByLabel('Микрофон выключен')).toBeVisible()
  occupied = false
  await expect(roster).toHaveCount(0, { timeout: 7000 })
  expect(joined).toBe(false)
})

async function mockVoice(page: Page) {
  await page.route('**/v1/channels/5/voice-token', (route) =>
    route.fulfill({ json: {} }),
  )
  await page.route(/\/livekit-client\.js(\?|$)/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
      export const RoomEvent = {}, Track = {Source:{Microphone:'microphone'}}
      export class Room {
        localParticipant = { identity: '4', name: 'Алексей', isMicrophoneEnabled: false,
          getTrackPublication() { return {track: {mediaStreamTrack: {enabled:true}}} },
          async setMicrophoneEnabled(enabled) { this.isMicrophoneEnabled = enabled } }
        remoteParticipants = new Map([['1', { identity: 'guest', name: 'Мария Константинопольская', isMicrophoneEnabled: true, isSpeaking: true }]])
        canPlaybackAudio = true
        on() { return this }
        async connect() {}
        async disconnect() {}
        removeAllListeners() {}
        getActiveDevice() { return 'default' }
      }`,
    }),
  )
}

for (const glass of [true, false]) {
  test(
    'Настройки демонстрации ' + (glass ? 'Liquid Glass' : 'без стекла'),
    async ({ page }, info) => {
      await mockApi(page)
      await mockVoice(page)
      if (!glass)
        await page.addInitScript(() =>
          localStorage.setItem('spacevoice.glass', 'off'),
        )
      await page.goto('/')
      await page.getByRole('button', { name: 'Лобби', exact: true }).click()
      await page.getByTitle('Демонстрация экрана').click()
      const d = page.getByRole('dialog', { name: 'Демонстрация экрана' })
      await expect(d).toBeVisible()
      const sound = d.getByRole('checkbox', {
        name: 'Передавать звук источника',
      })
      await expect(sound).toBeChecked()
      if (glass) {
        await expect(d.locator('select')).toHaveCount(0)
        await d.getByRole('combobox').first().click()
        await page.getByRole('option', { name: 'До 720p' }).click()
        await d.getByRole('combobox').last().click()
        await page.getByRole('option', { name: '60 кадр/с' }).click()
        await expect(d.getByRole('combobox').last()).toContainText('60 кадр/с')
      } else {
        await d.getByLabel('Разрешение').selectOption('720p')
        await d.getByLabel('Частота кадров').selectOption('60')
      }
      await sound.click()
      await expect(sound).not.toBeChecked()
      await expect(
        d.getByText('Микрофон управляется отдельно в панели звонка.'),
      ).toBeVisible()
      await sound.click()
      await expect(sound).toBeChecked()
      await d.screenshot({ path: info.outputPath('share-settings.png') })
      await d.getByRole('button', { name: 'Отмена' }).click()
      await expect(d).toHaveCount(0)
      await page.getByTitle('Демонстрация экрана').click()
      await expect(d).toBeVisible()
      await page.setViewportSize({ width: 320, height: 680 })
      await expect(
        d.getByRole('button', { name: 'Выбрать источник' }),
      ).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
      await expect(d).toHaveCount(0)
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.evaluate(() => {
        navigator.mediaDevices.getDisplayMedia = async (options) => {
          Object.assign(window, { shareTestOptions: options })
          throw new DOMException('cancel', 'NotAllowedError')
        }
      })
      await page.getByTitle('Демонстрация экрана').click()
      await d.getByRole('button', { name: 'Выбрать источник' }).click()
      await expect(page.getByText(/Выбор отменён/)).toBeVisible()
      expect(
        await page.evaluate(() => Reflect.get(window, 'shareTestOptions')),
      ).toMatchObject({
        audio: true,
        video: { height: { max: 720 }, frameRate: { max: 60 } },
      })
    },
  )
}
