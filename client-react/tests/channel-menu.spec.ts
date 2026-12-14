import { test, expect } from '@playwright/test'
import { mockApi } from './api'

for (const glass of [true, false]) {
  test(
    'Действия с каналом ' + (glass ? 'со стеклом' : 'без стекла'),
    async ({ page }, info) => {
      if (!glass) {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.setViewportSize({ width: 320, height: 720 })
      }
      const requests = await mockApi(page)
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined })
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: (value: string) => sessionStorage.setItem('link', value),
          },
        })
      })
      await page.goto('/')
      const open = async (name: string) => {
        if (!glass) await page.getByLabel('Навигация').click()
        await page.getByRole('button', { name, exact: true }).hover()
        await page.getByLabel('Настройки канала · ' + name).click()
      }
      await open('новости')
      const trigger = page.getByRole('button', { name: 'Действия с каналом' })
      await trigger.click()
      const item = (name: string) => page.getByRole('menuitem', { name })
      await expect(item('Дублировать')).toBeVisible()
      const menu = page.getByRole('menu')
      await expect(menu.getByRole('separator')).toBeVisible()
      await expect(menu.getByRole('menuitem')).toHaveText([
        'Дублировать',
        'Поделиться',
        'Удалить',
      ])
      await item('Удалить').hover()
      await page.mouse.move(0, 0)
      // Capture the settled glass surface after the opening spring.
      if (glass) await page.waitForTimeout(1000)
      await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 })
      await page
        .getByRole('dialog')
        .screenshot({ path: info.outputPath('menu.png') })
      await item('Поделиться').click()
      await expect(page.getByText('Ссылка на канал скопирована.')).toBeVisible()
      const link = await page.evaluate(() => sessionStorage.getItem('link'))
      await trigger.click()
      await item('Дублировать').click()
      await expect(
        page.getByRole('heading', { name: 'новости (копия)' }),
      ).toBeVisible()
      await open('новости (копия)')
      await trigger.click()
      await item('Удалить').click()
      await page.getByRole('button', { name: 'Отмена' }).click()
      expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
      await trigger.click()
      await item('Удалить').click()
      await page.getByRole('button', { name: 'Удалить', exact: true }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(
        requests.filter((r) => r.method === 'DELETE').map((r) => r.path),
      ).toEqual(['channels/copy'])
      await page.goto(link!)
      await expect(
        page.getByRole('heading', { name: 'новости', exact: true }),
      ).toBeVisible()
    },
  )
}
