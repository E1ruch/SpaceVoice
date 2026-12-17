import { test, expect } from '@playwright/test'
import { mockApi } from './api'

for (const glass of [true, false]) {
  test(
    'Шапка и обратная связь ' + (glass ? 'Glass' : 'без стекла'),
    async ({ page }, info) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      if (!glass)
        await page.addInitScript(() =>
          localStorage.setItem('spacevoice.glass', 'off'),
        )
      await mockApi(page)
      let fail = true
      const saved: unknown[] = []
      await page.route('**/v1/feedback', (route) => {
        if (fail) {
          fail = false
          return route.fulfill({ status: 503, json: { error: 'server_busy' } })
        }
        saved.push(route.request().postDataJSON())
        return route.fulfill({ status: 204 })
      })
      await page.goto('/')
      const header = page.locator('header')
      const button = (name: string) =>
        header.getByRole('button', { name, exact: true })
      await button('Профиль').click()
      await expect(page.getByText('Настройки', { exact: true })).toBeVisible()
      await expect(page.getByText('Выход', { exact: true })).toBeVisible()
      await page.waitForTimeout(600)
      await page.screenshot({
        path: info.outputPath('account.png'),
        animations: 'disabled',
        clip: { x: 1050, y: 0, width: 390, height: 255 },
      })
      await page.keyboard.press('Escape')
      for (const [kind, title] of [
        ['bug', 'Сообщить об ошибке'],
        ['suggestion', 'Предложить идею'],
      ]) {
        const icon = button(title)
        await icon.hover()
        await expect(icon.locator('svg')).toHaveCSS(
          'animation-name',
          kind === 'bug' ? 'bugWiggle' : 'ideaGlow',
        )
        await icon.click()
        const modal = page.getByRole('dialog', { name: title })
        await expect(modal).toBeVisible()
        const send = modal.getByRole('button', { name: 'Отправить' })
        const text = modal.getByRole('textbox')
        await expect(send).toBeDisabled()
        await text.fill('Проверка')
        await page.screenshot({
          path: info.outputPath(kind + '.png'),
          animations: 'disabled',
          clip: { x: 430, y: 180, width: 580, height: 540 },
        })
        await send.click()
        if (kind === 'bug') {
          await expect(modal.getByRole('alert')).toBeVisible()
          await expect(text).toHaveValue('Проверка')
          await send.click()
        }
        await expect(modal).toHaveCount(0)
        await expect(page.locator('.headerNotice')).toContainText('Спасибо')
      }
      expect(saved).toEqual([
        { kind: 'bug', text: 'Проверка' },
        { kind: 'suggestion', text: 'Проверка' },
      ])
      await button('Предложить идею').click()
      await page.getByRole('button', { name: 'Отмена', exact: true }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    },
  )
}
