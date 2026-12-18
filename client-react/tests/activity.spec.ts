import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mockApi } from './api'

test('Счётчики, уведомления и выбор упоминания', async ({ page }) => {
  await mockApi(page)
  let latest = 2
  await page.route('**/v1/activity', (route) =>
    route.fulfill({
      json: [
        {
          channel_id: '1',
          space_id: 'a',
          name: 'новости',
          count: latest,
          latest,
          mention: latest,
        },
      ],
    }),
  )
  await page.goto('/')
  await expect(page.locator('.channel .readBadge')).toHaveText('@ 2')
  await expect(
    page.getByLabel('Орбита', { exact: true }).first().locator('.readBadge'),
  ).toHaveText('2')
  latest = 3
  await expect(page.getByText('Вас упомянули в #новости').first()).toBeVisible({
    timeout: 10000,
  })
  await page.getByRole('button', { name: 'Уведомления', exact: true }).click()
  await page.getByRole('combobox').selectOption('off')
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  const draft = page.getByLabel('Сообщение', { exact: true })
  await draft.fill('@')
  const option = page.locator('.mentionChoices button').first()
  const name = await option.innerText()
  await option.click()
  await expect(draft).toHaveValue(name + ' ')
  await page.reload()
  await page.getByRole('button', { name: 'Уведомления', exact: true }).click()
  await expect(page.getByRole('combobox')).toHaveValue('off')
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  latest = 4
  await expect(page.locator('.channel .readBadge')).toHaveText('@ 4', {
    timeout: 10000,
  })
  await expect(page.getByText('Вас упомянули в #новости')).toHaveCount(0)
})

test('Поиск и закрепления за пределами последних 100 сообщений', async ({
  page,
}) => {
  await mockApi(page)
  const message = (seq: number) => ({
    seq,
    id: String(seq),
    channel_id: '0',
    author_id: '4',
    created_at: new Date().toISOString(),
    text: seq === 1 ? 'Архив' : 'Текст',
    pinned: seq === 1,
  })
  await page.route('**/v1/channels/0/messages', (route) =>
    route.fulfill({
      json: Array.from({ length: 100 }, (_, i) => message(i + 2)),
    }),
  )
  await page.route(/messages\?(q=|pinned=).*before_seq=2$/, (route) =>
    route.fulfill({ json: [message(1)] }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await page.getByLabel('Поиск в канале').fill('Архив')
  await expect(page.locator('.message')).toHaveCount(1)
  await expect(page.locator('.message')).toContainText('Архив')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Закреплённые сообщения' }).click()
  await expect(page.locator('.message')).toHaveCount(1)
  await expect(page.locator('.message')).toContainText('Архив')
  await page.getByText('Вернуться в чат').click()
  await expect(page.locator('.message')).toHaveCount(100)
})

test('Два аккаунта, чтение после входа, отзыв доступа и закрепления', async ({
  browser,
}) => {
  const app = process.env.SPACEVOICE_TEST_APP_URL
  test.skip(!app, 'Requires isolated SpaceVoice')
  const headers = { Origin: new URL(app!).origin }
  const accounts = await Promise.all(
    ['Лис', 'Игрок'].map(async (display_name) => {
      const ctx = await browser.newContext({ baseURL: app })
      const api = ctx.request
      const data = {
        email: randomUUID() + '@example.com',
        password: 'spacevoice-test-password',
      }
      const reg = await api.post('/v1/auth/register', {
        headers,
        data: { ...data, display_name },
      })
      expect(reg.status()).toBe(201)
      async function login() {
        expect(
          (await api.post('/v1/auth/login', { headers, data })).status(),
        ).toBe(200)
      }
      await login()
      return { ctx, api, login, id: (await reg.json()).id }
    }),
  )
  const [owner, member] = accounts
  try {
    const post = async (path: string, data?: object) => {
      const result = await owner.api.post('/v1/' + path, { headers, data })
      expect(result.ok(), await result.text()).toBeTruthy()
      return result.json()
    }
    const space = (await post('spaces', { name: 'Тест' })).id
    const { code } = await post('spaces/' + space + '/invites')
    expect(
      (
        await member.api.post('/v1/invites/accept', { headers, data: { code } })
      ).ok(),
    ).toBeTruthy()
    const channel = (
      await post('spaces/' + space + '/channels', {
        name: 'архив',
        kind: 'text',
        private: true,
        member_ids: [member.id],
      })
    ).id
    const url = '/v1/channels/' + channel
    const activity = async () => (await member.api.get('/v1/activity')).json()
    const send = () =>
      post('channels/' + channel + '/messages', {
        text: '@Игрок, привет!',
        client_message_id: randomUUID(),
      })
    const msg = await send()
    const pin = '/v1/messages/' + msg.id + '/pin'
    const options = { headers, data: { pinned: true } }
    expect((await member.api.put(pin, options)).status()).toBe(403)
    expect((await owner.api.put(pin, options)).status()).toBe(200)
    expect(await activity()).toMatchObject([{ count: 1, mention: 1 }])
    expect(
      await (await member.api.get(url + '/messages?q=ПРИВЕТ&pinned=1')).json(),
    ).toMatchObject([{ id: msg.id, pinned: true }])
    const page = await member.ctx.newPage()
    await page.goto('/?space=' + space + '&channel=' + channel)
    await expect(page.locator('.message')).toContainText('Закреплено')
    await expect.poll(activity).toEqual([])
    await member.ctx.setOffline(true)
    await send()
    await member.ctx.setOffline(false)
    await expect(page.locator('.message')).toHaveCount(2)
    await expect.poll(activity).toEqual([])
    await page.close()
    expect(
      (
        await member.api.put(url + '/read', { headers, data: { seq: 1 } })
      ).status(),
    ).toBe(204)
    await member.api.post('/v1/auth/logout', { headers })
    await member.login()
    expect(await activity()).toEqual([])
    await send()
    expect(await activity()).toMatchObject([{ count: 1, mention: 3 }])
    expect(
      (
        await owner.api.patch(url, {
          headers,
          data: { permissions: { private: true, member_ids: [] } },
        })
      ).status(),
    ).toBe(200)
    expect(await activity()).toEqual([])
    expect((await member.api.get(url + '/messages?pinned=1')).status()).toBe(
      404,
    )
    expect(
      (
        await member.api.put(url + '/read', { headers, data: { seq: 3 } })
      ).status(),
    ).toBe(404)
  } finally {
    await Promise.all(accounts.map((a) => a.ctx.close()))
  }
})

test('Владелец закрепляет и открепляет сообщение из панели действий', async ({
  page,
}) => {
  await mockApi(page)
  let revision = 1
  await page.route('**/v1/messages/0/pin', (route) =>
    route.fulfill({
      json: {
        id: '0',
        author_id: '0',
        channel_id: '0',
        seq: 0,
        text: 'Всем привет!',
        created_at: new Date().toISOString(),
        revision: ++revision,
        pinned: route.request().postDataJSON().pinned,
      },
    }),
  )
  await page.goto('/')
  const row = page.locator('[data-seq="0"] .bubble')
  await row.hover()
  await page.getByRole('button', { name: 'Закрепить', exact: true }).click()
  await expect(row).toContainText('Закреплено')
  await page.getByRole('button', { name: 'Закреплённые сообщения' }).click()
  await expect(page.locator('.message')).toHaveCount(1)
  await row.hover()
  await page.getByRole('button', { name: 'Открепить', exact: true }).click()
  await expect(page.getByText('Нет закреплённых сообщений')).toBeVisible()
})
