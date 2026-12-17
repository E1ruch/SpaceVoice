import { test, expect } from '@playwright/test'
import { mockApi } from './api'

test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
})
test('настройки голоса сохраняются, проверка микрофона локальная', async ({
  page,
}) => {
  await mockApi(page)
  await page.addInitScript(() => {
    const media = navigator.mediaDevices
    const capture = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints) => {
      const stream = await capture(constraints)
      Object.assign(window, { testStream: stream })
      return stream
    }
  })
  await page.goto('/')
  const profile = page.getByRole('dialog', { name: 'Профиль' })
  await page.getByLabel('Профиль').click()
  await page.getByText('Настройки', { exact: true }).click()
  await page.getByRole('button', { name: 'Голос и видео' }).click()
  await page.getByRole('button', { name: 'Голос', exact: true }).click()
  await expect(
    profile.getByRole('heading', { name: 'Голос', exact: true }),
  ).toBeVisible()
  await expect(profile.getByRole('slider')).toHaveCount(2)
  await profile.locator('.deviceSelect button').first().click()
  await page.getByRole('option').nth(1).click({ timeout: 3000 })
  await profile.getByRole('radio', { name: /Свой режим/ }).check()
  await profile.getByText('Автоусиление').click()
  await profile.getByText('Шумоподавление').click()
  await profile.getByRole('slider').first().press('ArrowLeft')
  await expect(profile.getByText('99%')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => 'testStream' in window))
    .toBe(false)
  await profile.getByRole('button', { name: 'Проверить микрофон' }).click()
  const state = () =>
    page.evaluate(
      () =>
        (
          window as Window & { testStream?: MediaStream }
        ).testStream?.getAudioTracks()[0].readyState,
    )
  await expect.poll(state).toBe('live')
  await page.waitForFunction(
    () => {
      const meter = document.querySelector('.micMeter > div')
      return meter && meter.getBoundingClientRect().width > 0
    },
    undefined,
    { timeout: 6000 },
  )
  await page.keyboard.press('Escape')
  await expect.poll(state).toBe('ended')
  await page.reload()
  await page.getByLabel('Профиль').click()
  await page.getByText('Настройки', { exact: true }).click()
  await page.getByRole('button', { name: 'Голос и видео' }).click()
  await page.getByRole('button', { name: 'Голос', exact: true }).click()
  await expect(profile.getByRole('radio', { name: /Свой режим/ })).toBeChecked()
  await expect(
    profile.getByRole('switch', { name: 'Автоусиление' }),
  ).not.toBeChecked()
  await expect(profile.getByText('99%')).toBeVisible()
  await profile.getByText('Сбросить настройки').click()
  await expect(profile.getByRole('radio', { name: /Изоляция/ })).toBeChecked()
})

test('голос доступен без стекла и при запрете доступа к микрофону', async ({
  page,
}) => {
  await mockApi(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Denied', 'NotAllowedError')
    }
  })
  await page.goto('/')
  await page.getByLabel('Профиль').click()
  await page.getByText('Настройки', { exact: true }).click()
  await page.getByRole('button', { name: 'Голос и видео' }).click()
  await page.getByRole('button', { name: 'Голос', exact: true }).click()
  const profile = page.getByRole('dialog', { name: 'Профиль' })
  await expect(profile.getByRole('combobox')).toHaveCount(2)
  await profile.getByRole('slider').last().press('Home')
  await expect(profile.getByText('0%', { exact: true })).toBeVisible()
  await profile.getByRole('button', { name: 'Проверить микрофон' }).click()
  await expect(profile.getByRole('alert')).toContainText('разрешение')
  await profile.getByRole('button', { name: 'Закрыть' }).click()
  await expect(profile).toHaveCount(0)
})

test('изменение имени и фото, отмена и возврат к инициалам', async ({
  page,
}) => {
  await mockApi(page)
  await page.goto('/')
  const account = page
    .locator('header')
    .getByRole('button', { name: 'Профиль' })
  await account.click()
  await page.getByText('Настройки', { exact: true }).click()
  const profile = page.getByRole('dialog', { name: 'Профиль' })
  const name = profile.getByRole('textbox', { name: 'Отображаемое имя' })
  const save = profile.getByRole('button', { name: 'Сохранить', exact: true })
  await expect(name).toHaveValue('Саша Миронов')
  await name.fill('   ')
  await expect(save).toBeDisabled()
  await name.fill('Луна Белова')
  await profile.getByRole('button', { name: 'Отменить' }).click()
  await expect(name).toHaveValue('Саша Миронов')
  const upload = profile.getByLabel('Файл аватара')
  await upload.setInputFiles({
    name: 'invalid.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('x'),
  })
  await expect(profile.getByRole('alert')).toContainText('PNG')
  const photo = await page.locator('.profilePreview').screenshot()
  await upload.setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: photo,
  })
  await expect(profile.locator('.profilePreview img')).toBeVisible()
  await name.fill('Луна Белова')
  await save.click()
  await expect(profile.getByRole('status')).toContainText('Изменения сохранены')
  await page.keyboard.press('Escape')
  await expect(account.locator('img')).toBeVisible()
  await expect(account).toHaveAttribute('title', 'Луна Белова')
  await page.reload()
  await expect(account.locator('img')).toBeVisible()
  await account.click()
  await page.getByText('Настройки', { exact: true }).click()
  await expect(name).toHaveValue('Луна Белова')
  await profile.getByLabel('Удалить фото').click()
  await save.click()
  await expect(account).toHaveText('ЛБ')
})

test('профиль из PostgreSQL восстанавливается после нового входа', async ({
  browser,
}) => {
  const app = process.env.SPACEVOICE_TEST_APP_URL
  test.skip(!app, 'Requires isolated SpaceVoice')
  const context = await browser.newContext({ baseURL: app })
  try {
    const headers = { Origin: new URL(app!).origin }
    const credentials = {
      email: 'avatar-' + Date.now() + '@example.test',
      password: 'spacevoice-test-password',
    }
    const register = await context.request.post('/v1/auth/register', {
      headers,
      data: { ...credentials, display_name: 'Орион' },
    })
    expect(register.status()).toBe(201)
    const login = () =>
      context.request.post('/v1/auth/login', { headers, data: credentials })
    expect((await login()).status()).toBe(200)
    const page = await context.newPage()
    await page.goto('/')
    const account = page
      .locator('header')
      .getByRole('button', { name: 'Профиль' })
    await account.click()
    await page.getByText('Настройки', { exact: true }).click()
    const profile = page.getByRole('dialog', { name: 'Профиль' })
    const image = await profile
      .locator('.avatar')
      .first()
      .screenshot({ type: 'jpeg' })
    await profile.getByLabel('Файл аватара').setInputFiles({
      name: 'portrait.jpg',
      mimeType: 'image/jpeg',
      buffer: image,
    })
    await profile
      .getByRole('textbox', { name: 'Отображаемое имя' })
      .fill('Луна Белова')
    await profile
      .getByRole('button', { name: 'Сохранить', exact: true })
      .click()
    await expect(profile.getByRole('status')).toContainText(
      'Изменения сохранены',
    )
    await profile.getByRole('button', { name: 'Выйти' }).click()
    await expect(
      page.getByRole('button', { name: 'Войти', exact: true }),
    ).toBeVisible()
    const result = await login()
    expect(result.status()).toBe(200)
    expect((await result.json()).user.avatar).toBeTruthy()
    await page.reload()
    await expect(account).toHaveAttribute('title', 'Луна Белова')
    await expect(account.locator('img')).toHaveJSProperty('naturalWidth', 96)
  } finally {
    await context.close()
  }
})
