import { test, expect } from '@playwright/test'
import { mockApi } from './api'
test('Параметры, копирование и замена приглашения', async ({ page }, info) => {
  await mockApi(page)
  await page.setViewportSize({ width: 1280, height: 840 })
  await page.route('**/v1/spaces/a/roles', (route) =>
    route.fulfill({
      json: [
        { id: 'one', name: 'Дизайнеры', color: '#ed86af' },
        { id: 'two', name: 'Гости', color: '#58b8ff' },
      ],
    }),
  )
  const bodies: Record<string, unknown>[] = []
  await page.route('**/v1/spaces/a/invites', (route) => {
    bodies.push(route.request().postDataJSON())
    return route.fulfill({
      json: {
        id: String(bodies.length),
        code: 'eWeL5Br4gxDd5dG' + bodies.length,
        expires_at: null,
      },
    })
  })
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (text: string) => sessionStorage.setItem('invite', text),
      },
    }),
  )
  await page.goto('/')
  await page
    .getByRole('button', { name: 'Пригласить на сервер', exact: true })
    .click()
  const d = page.locator('.inviteDialog')
  await expect(d.getByLabel('Ссылка-приглашение')).toHaveValue(
    /#i=eWeL5Br4gxDd5dG1$/,
  )
  expect(bodies).toEqual([
    {
      quick: true,
      expires_minutes: 43200,
      max_uses: 0,
      temporary: false,
      role_ids: [],
    },
  ])
  await expect(d.getByRole('combobox')).toHaveCount(0)
  await d.getByText('Изменить ссылку-приглашение').click()
  await expect(d.getByText('Выберите роли')).toBeVisible()
  await d.getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'Бессрочно' }).click()
  await d.getByRole('combobox').last().click()
  await page.getByRole('option', { name: '5 раз', exact: true }).click()
  await d.getByText('Выберите роли').click()
  await d.getByLabel('Дизайнеры').click()
  await d.getByLabel('Гости').click()
  await page.waitForTimeout(500)
  await d.screenshot({ path: info.outputPath('options.png') })
  await d.getByRole('button', { name: 'Создать новую ссылку' }).click()
  await expect(d.getByLabel('Ссылка-приглашение')).toHaveValue(
    /#i=eWeL5Br4gxDd5dG2$/,
  )
  expect(bodies[1]).toEqual({
    replace_id: '1',
    expires_minutes: 0,
    max_uses: 5,
    role_ids: ['one', 'two'],
    temporary: false,
  })
  await d.screenshot({ path: info.outputPath('link.png') })
  await d.getByRole('button', { name: 'Копировать', exact: true }).click()
  expect(await page.evaluate(() => sessionStorage.getItem('invite'))).toBe(
    await d.getByLabel('Ссылка-приглашение').inputValue(),
  )
  await d.getByText('Изменить ссылку-приглашение').click()
  await d.getByText('Отмена').click()
  expect(bodies.length).toBe(2)
  await d.getByText('Изменить ссылку-приглашение').click()
  await d.locator('summary').click()
  await d.getByLabel('Дизайнеры').click()
  await d.getByLabel('Гости').click()
  await d.getByRole('switch').click()
  await d.getByText('Создать новую ссылку').click()
  await expect(d.getByLabel('Код приглашения')).toHaveValue('eWeL5Br4gxDd5dG3')
  expect(bodies[2]).toMatchObject({
    replace_id: '2',
    temporary: true,
    role_ids: [],
  })
  await page.goto('/#i=eWeL5Br4gxDd5dG3')

  await expect(page.getByLabel('Код приглашения')).toHaveValue(
    'eWeL5Br4gxDd5dG3',
  )
})
