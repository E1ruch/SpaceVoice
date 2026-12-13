import { test, expect } from '@playwright/test'
import { mockApi } from './api'

for (const width of [320, 1100]) {
  test('Добавление сервера при ширине ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 720 })
    await mockApi(page)
    await page.goto('/')
    if (width === 320)
      await page.getByRole('button', { name: 'Навигация' }).click()
    await page.getByRole('button', { name: 'Добавить сервер' }).click()
    const dialog = page.getByRole('dialog', { name: 'Добавить сервер' })
    const create = dialog.getByRole('radio', { name: 'Создание' })
    const join = dialog.getByRole('radio', { name: 'По коду' })
    await expect(create).toBeChecked()
    await expect(dialog).toBeInViewport({ ratio: 1 })
    await dialog.screenshot({
      path: info.outputPath('create.png'),
      animations: 'disabled',
    })
    await dialog.getByLabel('Название сервера').fill('Луна')
    if (
      width === 1100 &&
      (await dialog.locator('.serverTabs canvas').count())
    ) {
      await create.hover()
      await page.mouse.down()
      await expect(dialog.locator('[data-glass-moving]')).toHaveCount(1)
      await join.hover()
      await page.mouse.up()
    } else {
      await join.click()
      if (await dialog.locator('.serverTabs canvas').count())
        await expect(dialog.locator('[data-glass-moving]')).toHaveCount(1)
    }
    await expect(join).toBeChecked()
    await expect(dialog.locator('[data-glass-moving]')).toHaveCount(0)
    await dialog.screenshot({
      path: info.outputPath('join.png'),
      animations: 'disabled',
    })
    await dialog.getByLabel('Код приглашения').fill('ABC')
    await join.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(create).toBeChecked()
    await expect(dialog.getByLabel('Название сервера')).toHaveValue('Луна')
    await page.keyboard.press('ArrowRight')
    await expect(dialog.getByLabel('Код приглашения')).toHaveValue('ABC')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })
}
test('Добавление сервера без анимации', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockApi(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Добавить сервер' }).click()
  await page.getByText('По коду', { exact: true }).click()
  await expect(page.getByLabel('Код приглашения')).toBeVisible()
  await expect(page.locator('.serverTabs canvas')).toHaveCount(0)
  await page.getByLabel('Код приглашения').fill('ABC')
  await page.getByRole('button', { name: 'Присоединиться' }).click()
  await expect(page.locator('dialog [role=status]')).toHaveText('Вы на сервере')
  await expect(page.locator('[data-sweep-band]')).toHaveCount(0)
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(page.locator('.spaceName')).toHaveText('Вторая группа')
})

for (const join of [false, true]) {
  test(
    'Action Button ждёт ответа и допускает повтор · ' +
      (join ? 'код' : 'создание'),
    async ({ page }) => {
      await mockApi(page)
      await page.goto('/')
      await page.getByRole('button', { name: 'Добавить сервер' }).click()
      const dialog = page.getByRole('dialog')
      if (join) await dialog.getByRole('radio', { name: 'По коду' }).click()
      const field = dialog.getByLabel(
        join ? 'Код приглашения' : 'Название сервера',
      )
      const button = dialog.getByRole('button', {
        name: join ? 'Присоединиться' : 'Создать сервер',
      })
      await expect(button).toBeDisabled()
      await field.fill('Черновик')
      await expect(field).toHaveCSS('outline-style', 'none')
      await dialog
        .getByRole('button', {
          name: join ? 'Очистить код' : 'Очистить название',
        })
        .click()
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('')
      await expect(button).toBeDisabled()
      await field.fill('Альфа')
      let attempts = 0
      let release!: () => void
      const response = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route(
        join ? '**/v1/invites/accept' : '**/v1/spaces',
        async (route) => {
          if (route.request().method() === 'GET') return route.fallback()
          attempts++
          if (attempts > 1) return route.fallback()
          await response
          await route.fulfill({
            status: 400,
            json: { error: join ? 'invite_not_found' : 'invalid_name' },
          })
        },
      )
      // The kit makes the button inert while sweeping, so it temporarily
      // leaves the accessibility tree.
      const action = dialog.locator('button[type="submit"]')
      const status = action.locator('[role=status]')
      await button.click()
      await expect(status).toHaveText(join ? 'Вступаем…' : 'Создаём…')
      await expect(action).toHaveAttribute('aria-busy', 'true')
      await expect(field).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeVisible()
      release()
      await expect(dialog.getByRole('alert')).toBeVisible()
      await expect(page.locator('[data-sweep-band]')).toHaveCount(0)
      await expect(field).toHaveValue('Альфа')
      await expect(button).toBeEnabled()
      await field.press('Enter')
      const wave = page.locator('body > canvas[data-sweep-band]')
      const supported = await page.evaluate(
        () =>
          !!document.startViewTransition &&
          !!document.querySelector('.app.glass'),
      )
      if (supported) {
        await expect(action).toHaveAttribute('data-state', 'pending')
        await expect(page.locator('html[data-sweep]')).toHaveCount(1)
      }
      await expect(status).toHaveText(join ? 'Вы на сервере' : 'Сервер создан')
      if (supported) {
        await expect(dialog).toBeVisible()
        await expect(page.locator('html[data-sweep]')).toHaveCount(0)
        // The modal should already be gone while the particles are fading.
        await expect(dialog).toHaveCount(0, { timeout: 500 })
        await expect(wave).toHaveCount(1)
      }
      await expect(dialog).toHaveCount(0)
      expect(attempts).toBe(2)
    },
  )
}
