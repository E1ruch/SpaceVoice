import { createHmac, randomUUID } from 'node:crypto'
import { test, expect, chromium } from '@playwright/test'
import { mockApi } from './api'

test('голосовой канал сообщает об ошибке сервиса и позволяет повторить вход', async ({ page }) => {
  await mockApi(page)
  let calls = 0
  await page.route('**/v1/channels/5/voice-token', async (route) => {
    calls++
    await route.fulfill({ status: 503, json: { error: 'voice_unavailable' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Лобби', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Голосовой сервис пока недоступен')
  expect(calls).toBe(1)
  await page.getByRole('button', { name: 'Повторить вход' }).click()
  await expect.poll(() => calls).toBe(2)
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Голосовая комната' })).toHaveCount(0)
})

test('два браузера публикуют и получают аудио через локальный LiveKit', async ({ baseURL }) => {
  const secret = process.env.SPACEVOICE_TEST_LIVEKIT_SECRET
  test.skip(!secret, 'Requires the local Compose LiveKit service and its test secret')
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  })
  try {
    const room = 'spacevoice-e2e-' + randomUUID()
    const pages = await Promise.all(['Тест Альфа', 'Тест Бета'].map(async (name) => {
      const ctx = await browser.newContext({ baseURL, permissions: ['microphone'] })
      const page = await ctx.newPage()
      await mockApi(page)
      await page.route('**/v1/channels/5/voice-token', async (route) => {
        const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url')
        const payload = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({
          iss: 'devkey', sub: name, name, exp: Math.floor(Date.now() / 1000) + 60,
          video: { room, roomJoin: true, canPublish: true, canSubscribe: true },
        })
        const token = payload + '.' + createHmac('sha256', secret!).update(payload).digest('base64url')
        await route.fulfill({ json: { server_url: 'ws://127.0.0.1:7880', participant_token: token } })
      })
      await page.goto('/')
      await page.getByRole('button', {name:'Лобби', exact:true}).click()
      await expect(page.getByRole('status')).toContainText('Подключено')
      return page
    }))
    for (const page of pages) {
      await expect(page.getByRole('list', { name: 'Участники голосовой комнаты' }).getByRole('listitem')).toHaveCount(2)
      await page.getByRole('button', {name:'Включить микрофон'}).click()
      await expect(page.getByRole('button', {name:'Выключить микрофон'})).toBeVisible()
    }
    for (const page of pages) {
      await expect.poll(() => page.locator('audio').evaluateAll(elements => elements.some(node => (node as HTMLAudioElement).currentTime > 0))).toBe(true)
    }
    await pages[0].getByTitle('Настройки звука').click()
    const profile = pages[0].getByRole('dialog', { name: 'Профиль' })
    await profile.getByRole('slider').last().press('ArrowLeft')
    await expect(pages[0].locator('audio').first()).toHaveJSProperty('volume', 0.99)
    await expect(profile.getByRole('radio', { name: 'RNNoise' })).toBeChecked()
    await profile.getByRole('radio', { name: 'Браузер' }).click()
    await profile.getByRole('radio', { name: 'RNNoise' }).click()
    await profile.getByRole('radio', { name: /Студия/ }).check()
    await profile.getByRole('button', { name: 'Закрыть' }).click()
    await expect(pages[0].getByRole('alert')).toHaveCount(0)
    await pages[0].getByRole('button', {name:'Выключить микрофон'}).click()
    await expect(pages[0].getByRole('button', {name:'Включить микрофон'})).toBeVisible()
    const sender = pages[0]
    await sender.getByTitle('Настройки звука').click()
    await profile.getByRole('switch', { name: /Нажми и говори/ }).click()
    const bind = profile.getByRole('button', { name: 'Назначить клавишу' })
    await bind.click()
    await sender.keyboard.press('KeyB')
    await expect(bind).toHaveText('B')
    await profile.getByRole('button', { name: 'Закрыть' }).click()
    const mic = sender.getByRole('button', { name: /Удерживайте кнопку или B/ })
    const remoteMuted = pages[1].getByLabel('Микрофон выключен')
    await expect(mic).toBeVisible()
    await expect(remoteMuted).toHaveCount(1)
    const draft = sender.getByLabel('Сообщение', { exact: true })
    await draft.focus()
    await sender.keyboard.down('KeyB')
    await expect(draft).toHaveValue('b')
    await sender.keyboard.up('KeyB')
    await draft.blur()
    await sender.keyboard.down('KeyB')
    await expect(remoteMuted).toHaveCount(0)
    await sender.keyboard.up('KeyB')
    await expect(remoteMuted).toHaveCount(1)
    await mic.hover()
    await sender.mouse.down()
    await expect(remoteMuted).toHaveCount(0)
    await sender.mouse.move(400, 300)
    await sender.mouse.up()
    await expect(remoteMuted).toHaveCount(1)
    await sender.keyboard.down('KeyB')
    await expect(remoteMuted).toHaveCount(0)
    await sender.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(remoteMuted).toHaveCount(1)
    await sender.keyboard.up('KeyB')
    await pages[0].getByRole('button', {name:'Выйти', exact:true}).click()
    await expect(pages[1].getByRole('list', { name: 'Участники голосовой комнаты' }).getByRole('listitem')).toHaveCount(1)
  } finally {
    await browser.close()
  }
})

test('изменение приватного доступа отключает участника, но оставляет владельца в голосовой комнате', async ({ browser }) => {
  const app = process.env.SPACEVOICE_TEST_APP_URL
  test.skip(!app, 'Requires an isolated real SpaceVoice API, PostgreSQL and LiveKit')
  const suffix = randomUUID()
  const origin = new URL(app!).origin
  const headers = { Origin: origin }
  const contexts = await Promise.all(['owner', 'member'].map(async (kind) => {
    const context = await browser.newContext({ baseURL: app })
    const credentials = { email: kind + '-' + suffix + '@example.test', password: 'spacevoice-test-password' }
    const registration = await context.request.post('/v1/auth/register', { headers, data: { ...credentials, display_name: kind } })
    expect(registration.status(), await registration.text()).toBe(201)
    const account = await registration.json() as { id: string }
    const login = await context.request.post('/v1/auth/login', { headers, data: credentials })
    expect(login.status(), await login.text()).toBe(200)
    return { context, account }
  }))
  const [owner, member] = contexts
  try {
    const created = await owner.context.request.post('/v1/spaces', { headers, data: { name: 'Пилот' } })
    expect(created.status(), await created.text()).toBe(201)
    const { id: space } = await created.json()
    const invitation = await owner.context.request.post('/v1/spaces/' + space + '/invites', { headers })
    expect(invitation.status(), await invitation.text()).toBe(201)
    const { code } = await invitation.json()
    const accepted = await member.context.request.post('/v1/invites/accept', { headers, data: { code } })
    expect(accepted.ok(), await accepted.text()).toBe(true)
    const createdRoom = await owner.context.request.post('/v1/spaces/' + space + '/channels', {
      headers, data: { name: 'Тест приватного голоса', kind: 'voice', private: true, member_ids: [member.account.id] },
    })
    expect(createdRoom.status(), await createdRoom.text()).toBe(201)
    const { id: room } = await createdRoom.json()
    const ownerPage = await owner.context.newPage()
    await ownerPage.goto('/')
    await ownerPage.getByRole('button', { name: 'Тест приватного голоса', exact: true }).click()
    await expect(ownerPage.getByRole('status')).toContainText('Подключено')
    const memberPage = await member.context.newPage()
    await memberPage.goto('/')
    const preview = memberPage.getByRole('list', { name: 'Участники голосовой комнаты' })
    await expect(preview).toContainText('owner', { timeout: 8000 })
    await expect(preview.getByLabel('Микрофон выключен')).toBeVisible()
    await memberPage.getByRole('button', { name: 'Тест приватного голоса', exact: true }).click()
    for (const page of [ownerPage, memberPage]) {
      await expect(page.getByRole('list', { name: 'Участники голосовой комнаты' }).getByRole('listitem')).toHaveCount(2)
    }
    const updated = await owner.context.request.patch('/v1/channels/' + room, {
      headers, data: { permissions: { private: true, member_ids: [] } },
    })
    expect(updated.status(), await updated.text()).toBe(200)
    await expect(memberPage.getByRole('status')).toContainText('Нет подключения', { timeout: 10000 })
    await expect(ownerPage.getByRole('list', { name: 'Участники голосовой комнаты' }).getByRole('listitem')).toHaveCount(1)
    await expect(ownerPage.getByRole('status')).toContainText('Подключено')
    const remaining = await member.context.request.get('/v1/spaces/' + space + '/voice-presence')
    expect(remaining.status()).toBe(200)
    expect(await remaining.json()).not.toHaveProperty(room)
    const noAccess = await member.context.request.post('/v1/channels/' + room + '/voice-token', { headers })
    expect(noAccess.status()).toBe(404)
  } finally {
    await Promise.all(contexts.map(({ context }) => context.close()))
  }
})
