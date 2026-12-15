import { test, expect } from '@playwright/test'
import { mockApi } from './api'

for (const glass of [true, false]) {
  test(
    'Права доступа ' + (glass ? 'со стеклом' : 'на узком экране'),
    async ({ page }, info) => {
      if (!glass) {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.setViewportSize({ width: 320, height: 720 })
      }
      const requests = await mockApi(page)
      await page.goto('/')
      if (!glass) await page.getByLabel('Навигация').click()
      const dialog = page.getByRole('dialog')
      const permissions = dialog.getByRole('radio', { name: 'Права доступа' })
      const overview = dialog.getByRole('radio', { name: 'Обзор' })
      const toggle = dialog.getByRole('switch', { name: 'Приватный канал' })
      const save = dialog.getByRole('button', { name: 'Сохранить' })
      const member = (name: string) => dialog.getByRole('checkbox', { name })
      const open = async () => {
        await page
          .getByRole('button', { name: 'для своих', exact: true })
          .hover()
        await page.getByLabel('Настройки канала · для своих').click()
        await permissions.click()
        await expect(toggle).toBeVisible()
      }
      await open()
      await expect(toggle).toBeChecked()
      await expect(member('Алина Белова')).toBeChecked()
      await expect(member('Саша Миронов')).toHaveCount(0)
      await member('Алина Белова').click()
      const filter = dialog.getByRole('searchbox')
      await filter.fill('ким')
      await member('Денис Ким').click()
      await filter.clear()
      await overview.click()
      await dialog.getByLabel('Тема канала').fill('Рабочая группа')
      await permissions.click()
      await expect(member('Денис Ким')).toBeChecked()
      await expect(member('Алина Белова')).not.toBeChecked()
      await expect(dialog).toBeInViewport({ ratio: 1 })
      await expect(permissions).toBeChecked()
      await expect(dialog.locator('[data-glass-moving]')).toHaveCount(0)
      await dialog.screenshot({ path: info.outputPath('permissions.png') })
      await save.click()
      await expect(dialog).toBeHidden()
      expect(requests.find((r) => r.method === 'PATCH')?.body).toMatchObject({
        topic: 'Рабочая группа',
        permissions: { private: true, member_ids: ['1'] },
      })
      await open()
      await expect(member('Денис Ким')).toBeChecked()
      await toggle.click()
      await expect(member('Алина Белова')).toBeDisabled()
      await save.click()
      await expect(dialog).toBeHidden()
      await open()
      await expect(toggle).not.toBeChecked()
      await toggle.click()
      await expect(member('Денис Ким')).not.toBeChecked()
      await member('Вера Соколова').click()
      await overview.click()
      await save.click()
      await expect(dialog).toBeHidden()
      expect(
        requests
          .filter((r) => r.method === 'PATCH')
          .map((r) => r.body.permissions),
      ).toEqual([
        { private: true, member_ids: ['1'] },
        { private: false, member_ids: [] },
        { private: true, member_ids: ['3'] },
      ])
    },
  )
}
