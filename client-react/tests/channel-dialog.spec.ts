import { test, expect } from '@playwright/test'
import { mockApi } from './api'

for (const width of [320, 1100]) {
  test(
    'Создание канала без сдвига при ширине ' + width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 720 })
      const requests = await mockApi(page)
      await page.goto('/')
      if (width === 320)
        await page.getByRole('button', { name: 'Навигация' }).click()
      await page
        .getByRole('button', { name: 'Создать канал', exact: true })
        .last()
        .click()
      const dialog = page.getByRole('dialog', { name: 'Создать канал' })
      const submit = dialog.getByRole('button', {
        name: 'Создать',
        exact: true,
      })
      await expect(
        dialog.getByRole('radio', { name: 'Голосовой' }),
      ).toBeChecked()
      await expect(dialog).toBeInViewport({ ratio: 1 })
      const rect = await dialog.boundingBox()
      const button = await submit.boundingBox()
      await dialog.screenshot({ path: info.outputPath('channel.png') })
      await dialog.getByRole('radio', { name: 'Текстовый' }).click()
      await expect(dialog.getByLabel('Эмодзи')).toHaveCount(0)
      const lens = dialog.locator('[data-glass-highlight]')
      if (await lens.count()) {
        await expect(lens).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(lens).toHaveCSS('box-shadow', 'none')
      }
      await dialog.getByLabel('Название канала').fill('Музыка')
      await dialog.getByRole('checkbox', { name: 'Приватный канал' }).click()
      await expect(dialog.locator('[data-glass-moving]')).toHaveCount(0)
      await dialog.screenshot({ path: info.outputPath('private.png') })
      expect(await dialog.boundingBox()).toEqual(rect)
      await expect(dialog.getByText(/Все с ролью/)).toHaveCount(0)
      await dialog.getByRole('checkbox', { name: 'Алина Белова' }).click()
      const keepPrivate = width === 1100
      if (!keepPrivate)
        await dialog.getByRole('checkbox', { name: 'Приватный канал' }).click()
      expect(await submit.boundingBox()).toEqual(button)
      await submit.click()
      await expect(dialog).toBeHidden()
      expect(
        requests.find(
          (r) => r.path === 'spaces/a/channels' && r.method === 'POST',
        )?.body,
      ).toEqual({
        kind: 'text',
        name: 'Музыка',
        private: keepPrivate,
        allow_members: false,
        member_ids: keepPrivate ? ['0'] : [],
      })
    },
  )
}

test('Канал без других участников и фокус на названии', async ({
  page,
}, info) => {
  await mockApi(page)
  await page.route('**/v1/spaces/a/members', (route) =>
    route.fulfill({
      json: [{ id: '4', display_name: 'Владелец', role: 'owner' }],
    }),
  )
  await page.goto('/')
  await page
    .getByRole('button', { name: 'Создать канал', exact: true })
    .last()
    .click()
  const dialog = page.getByRole('dialog', { name: 'Создать канал' })
  const rect = await dialog.boundingBox()
  await dialog.getByRole('checkbox', { name: 'Приватный канал' }).click()
  await expect(
    dialog.getByText(/Нет участников|только у владельца/),
  ).toHaveCount(0)
  expect(await dialog.boundingBox()).toEqual(rect)
  const input = dialog.getByLabel('Название канала')
  await input.fill('Лобби')
  await expect(input).toHaveCSS('outline-style', 'none')
  await expect(dialog.locator('.dialogInput')).toHaveCSS(
    'outline-style',
    'none',
  )
  await dialog.getByRole('button', { name: 'Очистить название' }).click()
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
  await expect(dialog.locator('.dialogInput')).toHaveCSS(
    'outline-style',
    'none',
  )
  await dialog.screenshot({ path: info.outputPath('focus.png') })
})

test('Переименование канала сохраняет только новое название', async ({
  page,
}, info) => {
  const requests = await mockApi(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'новости', exact: true }).hover()
  await page.getByLabel('Переименовать канал · новости').click()
  const dialog = page.getByRole('dialog', { name: 'Переименовать канал' })
  const input = dialog.getByLabel('Название канала')
  const save = dialog.getByRole('button', { name: 'Сохранить' })
  await expect(input).toHaveValue('новости')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await expect(dialog.getByRole('radio')).toHaveCount(0)
  const rect = await dialog.boundingBox()
  await dialog.getByRole('button', { name: 'Очистить название' }).click()
  await expect(save).toBeDisabled()
  await input.fill('Объявления')
  await expect(input).toHaveCSS('outline-style', 'none')
  expect(await dialog.boundingBox()).toEqual(rect)
  await dialog.screenshot({
    path: info.outputPath('rename.png'),
    animations: 'disabled',
  })
  await input.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(
    page.getByRole('button', { name: 'Объявления', exact: true }),
  ).toBeVisible()
  expect(requests.filter((r) => r.method === 'PATCH')).toEqual([
    { path: 'channels/1', method: 'PATCH', body: { name: 'Объявления' } },
  ])
})
