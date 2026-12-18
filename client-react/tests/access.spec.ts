import { test, expect, type Page } from '@playwright/test'
import { mockApi } from './api'

async function watchSweep(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement
    new MutationObserver(() => {
      root.dataset.sweepSeen = 'true'
    }).observe(root, { attributeFilter: ['data-sweep'] })
    return (
      typeof document.startViewTransition === 'function' &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches &&
      !!document.createElement('canvas').getContext('webgl2')
    )
  })
}

for (const glass of [true, false]) {
  test(
    'Форма аккаунта ' + (glass ? 'Glass' : 'без стекла'),
    async ({ page }, info) => {
      if (!glass)
        await page.addInitScript(() =>
          localStorage.setItem('spacevoice.glass', 'off'),
        )
      const requests = await mockApi(page, {
        signedIn: false,
        empty: false,
        owner: true,
      })
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/')
      const email = page.getByLabel('Электронная почта')
      const password = page.getByLabel('Пароль', { exact: true })
      await expect(email).toBeVisible()
      await page.screenshot({
        path: info.outputPath('login.png'),
        animations: 'disabled',
      })
      await email.fill('user@example.org')
      await page.getByText('Регистрация', { exact: true }).click()
      await expect(email).toHaveValue('user@example.org')
      await page.getByLabel('Имя', { exact: true }).fill('Алексей')
      await page.screenshot({
        path: info.outputPath('register.png'),
        animations: 'disabled',
      })
      await password.fill('short')
      await page.getByRole('button', { name: 'Показать пароль' }).click()
      await expect(password).toHaveAttribute('type', 'text')
      await page.getByRole('button', { name: 'Скрыть пароль' }).click()
      await expect(password).toHaveAttribute('type', 'password')
      await page.getByRole('button', { name: 'Зарегистрироваться' }).click()
      await expect(page.getByRole('alert')).toContainText('12 символов')
      expect(requests.some((r) => r.path === 'auth/register')).toBe(false)
      await password.fill('valid password')
      const supported = await watchSweep(page)
      await password.press('Enter')
      await expect(page.locator('h1')).toHaveText('общий')
      await expect(page.locator('html[data-sweep-seen]')).toHaveCount(
        glass && supported ? 1 : 0,
      )
    },
  )
}

test('Регистрация, вход, первый сервер с логотипом, выход', async ({
  page,
}) => {
  const requests = await mockApi(page, {
    signedIn: false,
    empty: true,
    owner: true,
  })
  await page.goto('/')
  await page.getByText('Регистрация', { exact: true }).click()
  await page.getByLabel('Имя', { exact: true }).fill('Игрок')
  await page.getByLabel('Электронная почта').fill('demo@example.org')
  await page.getByLabel('Пароль', { exact: true }).fill('example secret')
  await page
    .getByRole('button', { name: 'Зарегистрироваться', exact: true })
    .click()
  await page.getByText('Добавить сервер').click()
  expect(requests.find((r) => r.path === 'auth/register')?.body).toEqual({
    display_name: 'Игрок',
    email: 'demo@example.org',
    password: 'example secret',
  })
  expect(requests.find((r) => r.path === 'auth/login')?.body).toEqual({
    email: 'demo@example.org',
    password: 'example secret',
  })
  await page.getByLabel('Название сервера').fill('Фотографии')
  await page.getByRole('radio', { name: 'По коду' }).click()
  await page.getByText('Создание', { exact: true }).click()
  await expect(page.getByLabel('Название сервера')).toHaveValue('Фотографии')
  const image = await page.screenshot({
    clip: { x: 0, y: 0, width: 140, height: 100 },
  })
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: image })
  await expect(page.getByAltText('Логотип сервера')).toBeVisible()
  await page.getByRole('button', { name: 'Создать сервер' }).click()
  await expect(
    page.locator('dialog button[type=submit] [role=status]'),
  ).toHaveText('Сервер создан')
  await expect(page.locator('.server')).toHaveText('Фотографии')
  const png = Buffer.from(
    String(
      requests.find((r) => r.path === 'spaces' && r.method === 'POST')?.body
        .logo,
    ),
    'base64',
  )
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([96, 96])
  await expect(page.locator('dialog')).toHaveCount(0, { timeout: 10000 })
  await page.getByLabel('Профиль').click()
  await page.getByText('Выход', { exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Войти', exact: true }),
  ).toBeVisible()
  await expect(page.locator('.server')).toHaveCount(0)
})
test('Приглашение, приватный голосовой канал, переименование и выдача доступа', async ({
  page,
}) => {
  const requests = await mockApi(page)
  await page.goto('/')
  await page
    .getByRole('button', { name: 'Пригласить на сервер', exact: true })
    .click()
  await expect(page.getByLabel('Код приглашения')).toHaveValue('ABC')
  await page.keyboard.press('Escape')
  await page.locator('.server').click()
  await page.locator('.popup').getByText('Создать канал').click()
  await page.getByRole('radio', { name: 'Голосовой' }).click()
  await page.getByLabel('Название канала').fill('Дуэт')
  await page.getByRole('checkbox', { name: 'Приватный канал' }).click()
  await page.getByRole('checkbox', { name: 'Алина Белова' }).click()
  await page.getByRole('button', { name: 'Создать', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Дуэт', exact: true }),
  ).toBeVisible()
  expect(
    requests.find((r) => r.path === 'spaces/a/channels' && r.method === 'POST')
      ?.body,
  ).toEqual({
    kind: 'voice',
    name: 'Дуэт',
    private: true,
    allow_members: false,
    member_ids: ['0'],
  })
  await page.getByRole('button', { name: 'Дуэт', exact: true }).hover()
  await page.getByLabel('Настройки канала · Дуэт').click()
  await page.getByLabel('Название канала').fill('Трио')
  await page.getByText('Сохранить').click()
  await page.getByRole('button', { name: 'Трио', exact: true }).hover()
  await page.getByLabel('Выдать доступ · Трио').click()
  const search = page.getByLabel('Участник для «Трио»')
  const grant = page.getByRole('button', { name: 'Выдать доступ', exact: true })
  await search.fill('ким')
  await expect(search).toHaveCSS('outline-style', 'none')
  await expect(grant).toBeDisabled()
  await page.getByRole('radio', { name: 'Денис Ким' }).check()
  await expect(grant).toBeEnabled()
  await search.fill('никого')
  await expect(grant).toBeDisabled()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Очистить поиск' })
    .click()
  await page.getByRole('radio', { name: 'Денис Ким' }).check()
  await grant.click()
  await expect(page.getByText('Доступ выдан.')).toBeVisible()
  expect(requests.at(-1)?.body).toEqual({ member_id: '1' })
  await expect(page.locator('h1')).toHaveText('общий')
})
test('Вступление по коду и права участника', async ({ page }) => {
  const requests = await mockApi(page)
  await page.goto('/')
  await page.getByLabel('Добавить сервер').click()
  await page.getByRole('radio', { name: 'По коду' }).click()
  await page.getByLabel('Код приглашения').fill(' ABC ')
  await page.getByLabel('Код приглашения').press('Enter')
  await expect(
    page.locator('dialog button[type=submit] [role=status]'),
  ).toHaveText('Вы на сервере')
  await expect(page.locator('.spaceName')).toHaveText('Вторая группа')
  expect(requests.find((r) => r.path === 'invites/accept')?.body).toEqual({
    code: 'ABC',
  })
  await expect(page.locator('.channelTools,.server')).toHaveCount(0)
  await expect(page.getByLabel('Создать канал')).toHaveCount(0)
})
test('Истечение сессии убирает содержимое каналов', async ({ page }) => {
  const opts = { signedIn: true, empty: false, owner: true }
  await mockApi(page, opts)
  await page.goto('/')
  await expect(page.locator('.message')).toHaveCount(7)
  // Expire at channel selection so background activity cannot sign out before the click.
  await page.route('**/v1/channels/2/messages', (route) => {
    opts.signedIn = false
    return route.fallback()
  })
  await page.getByRole('button', { name: 'игры', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Войти', exact: true }),
  ).toBeVisible()
  await expect(page.locator('.message')).toHaveCount(0)
})
test('Вход по почте после ошибки и восстановление сессии', async ({ page }) => {
  const requests = await mockApi(page, {
    signedIn: false,
    empty: false,
    owner: true,
  })
  await page.route(
    '**/v1/auth/login',
    (route) =>
      route.fulfill({ status: 401, json: { error: 'invalid_credentials' } }),
    { times: 1 },
  )
  await page.goto('/')
  await page.getByLabel('Электронная почта').fill('demo@example.org')
  const supported = await watchSweep(page)
  await page.getByLabel('Пароль', { exact: true }).fill('test password')
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page.getByRole('alert')).toHaveText('Неверная почта или пароль.')
  await expect(page.locator('html[data-sweep-seen]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page.locator('h1')).toHaveText('общий')
  await expect(page.locator('html[data-sweep-seen]')).toHaveCount(
    supported ? 1 : 0,
  )
  await page.reload()
  await expect(page.locator('h1')).toHaveText('общий')
  expect(requests.filter((r) => r.path === 'me')).toHaveLength(2)
  expect(
    await page.evaluate(() => [localStorage.length, sessionStorage.length]),
  ).toEqual([0, 0])
})

test('Отказ в доступе не повторяет запись, сохраняет форму и показывает ошибку', async ({
  page,
}) => {
  await mockApi(page)
  let attempts = 0
  await page.route('**/v1/spaces/a/channels', (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    attempts++
    return route.fulfill({ status: 403, json: { error: 'owner_required' } })
  })
  await page.goto('/')
  await page
    .getByRole('button', { name: 'Создать канал', exact: true })
    .first()
    .click()
  const name = page.getByLabel('Название канала')
  await name.fill('Игровая')
  await page.getByRole('button', { name: 'Создать', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('только владельцу')
  await expect(name).toHaveValue('Игровая')
  expect(attempts).toBe(1)
})
