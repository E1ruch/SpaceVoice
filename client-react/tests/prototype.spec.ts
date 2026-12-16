import { mockApi } from './api'
import { test, expect } from '@playwright/test'

for (const width of [320, 740, 900, 1110, 1440]) {
  test('Экран ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 820 })
    await mockApi(page)
    await page.goto('/')
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true }).first()
    await expect(page.locator('h1')).toHaveText('общий')
    if (width === 320) await button('Поиск').click()
    else {
      await page.locator('.server').click()
      await page.locator('.popup').waitFor()
    }
    await page.waitForTimeout(700)
    await page.screenshot({ path: info.outputPath(width + '.png') })
    const search = page.getByLabel('Поиск в канале')
    if (width !== 320) {
      await page.keyboard.press('Escape')
      await button('Поиск').click()
    }
    await search.click()
    await search.fill('ЛОББИ')
    await expect(page.locator('.message')).toHaveCount(2)
    await button('Очистить поиск').click()
    await expect(search).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(search).toHaveCount(0)
    if (width === 320) await button('Навигация').click()
    await button('новости').click()
    const draft = page.getByLabel('Сообщение', { exact: true })
    await draft.fill('Привет')
    await draft.press('Shift+Enter')
    await draft.press('Enter')
    await expect(page.locator('.message')).toHaveCount(1)
    await button('Участники').click()
    await expect(page.locator('.person')).toHaveCount(5)
  })
}
test('Без WebGL2', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null
  })
  await mockApi(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Профиль' }).click()
  await page.getByRole('button', { name: 'Оформление' }).click()
  await expect(page.getByRole('switch', { name: 'Стекло' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.locator('.server').click()
  await page.locator('.popup').getByText('Создать канал').click()
  await page.getByLabel('Название канала').fill('книги')
  await page.getByRole('button', { name: 'Создать', exact: true }).click()
  await expect(page.locator('h1')).toHaveText('книги')
})
test('Переключение оформления сохраняет запрос и черновик', async ({
  page,
}) => {
  await mockApi(page)
  await page.goto('/')
  const search = page.getByLabel('Поиск в канале')
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await search.fill('навигацию')
  const draft = page.getByLabel('Сообщение', { exact: true })
  await draft.fill('черновик')
  await expect(page.locator('header').getByRole('switch')).toHaveCount(0)
  await page.getByRole('button', { name: 'Профиль' }).click()
  await page.getByRole('button', { name: 'Оформление' }).click()
  const glass = page.getByRole('switch', { name: 'Стекло' })
  await expect(glass).toBeChecked()
  await glass.click()
  await expect(glass).not.toBeChecked()
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('навигацию')
  await expect(draft).toHaveValue('черновик')
  await page.getByRole('button', { name: 'игры', exact: true }).click()
  await expect(search).toHaveValue('')
  await expect(draft).toHaveValue('')
  await page.getByRole('button', { name: 'общий', exact: true }).click()
  await expect(draft).toHaveValue('черновик')
  await page.reload()
  await page.getByRole('button', { name: 'Профиль' }).click()
  await page.getByRole('button', { name: 'Оформление' }).click()
  await expect(glass).not.toBeChecked()
  await glass.click()
  await expect(glass).toBeChecked()
})
