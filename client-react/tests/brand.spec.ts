import { expect, test } from '@playwright/test'
import { mockApi } from './api'

for (const colorScheme of ['light', 'dark'] as const) {
  test('Звонли — вход и иконки, ' + colorScheme, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme })
    await mockApi(page, { signedIn: false, empty: true, owner: true })
    await page.goto('/')
    await expect(page).toHaveTitle('Звонли')
    const heading = page.getByRole('heading', { name: 'Звонли' })
    await expect(heading).toBeVisible()
    const icon = await page.locator('link[rel="icon"]').getAttribute('href')
    await expect(heading.locator('img')).toHaveAttribute('src', icon!)
    await expect(heading.locator('img')).toHaveJSProperty('naturalWidth', 100)
    const touch = await page
      .locator('link[rel="apple-touch-icon"]')
      .getAttribute('href')
    expect((await page.request.get(touch!)).headers()['content-type']).toBe(
      'image/png',
    )
    await page.screenshot({
      path: info.outputPath(colorScheme + '.png'),
      animations: 'disabled',
    })
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(page.getByRole('alert')).toBeVisible()
  })
}
