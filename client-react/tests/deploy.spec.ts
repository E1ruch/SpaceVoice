import { test, expect } from '@playwright/test'

test('Deploy runs the local preview once and draws the success check', async ({
  page,
}, info) => {
  const writes: string[] = []
  page.on('request', (req) => {
    if (req.method() !== 'GET') writes.push(req.url())
  })
  await page.goto('/?demo=deploy')
  const button = page.getByRole('button', { name: 'Deploy', exact: true })
  await expect(button).toBeEnabled()
  await button.click()
  await expect(button).toHaveAttribute('aria-busy', 'true')
  await expect(button.getByRole('status')).toHaveText('Deploying…')
  await expect(button).toBeDisabled()
  await expect(button.getByRole('status')).toHaveText('Deployed')
  await expect(button).toHaveAttribute('data-state', 'success')
  await expect(button.locator('[data-glass-drop] svg')).toBeVisible()
  expect(writes).toEqual([])
  await page.waitForTimeout(700)
  await page
    .locator('section')
    .screenshot({ path: info.outputPath('success.png') })
})
