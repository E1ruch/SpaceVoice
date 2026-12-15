import { test, expect } from '@playwright/test'
import { mockApi } from './api'
for (const width of [1150, 320]) {
  test('Иерархия ролей ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 820 })
    await mockApi(page)
    let roles = ['Организаторы', 'Модераторы', 'Поддержка', 'Гости'].map(
      (name, i) => ({
        id: String(i),
        name,
        color: ['#F5C74A', '#F071C0', '#55D4D0', '#ABB3C1'][i],
        can_send: i === 3 ? false : null,
        can_voice: null,
      }),
    )
    let defaults = { can_send: true, can_voice: true }
    const members = [
      'Алина Белова',
      'Денис Ким',
      'Вера Соколова',
      'Саша Миронов',
    ].map((display_name, i) => ({
      id: String(i),
      display_name,
      role: i === 3 ? 'owner' : 'member',
      role_ids: [['0', '1'], ['1'], ['3'], []][i],
    }))
    await page.route('**/v1/spaces/a/**', (route) => {
      const req = route.request()
      const path = req.url().split('/spaces/a/')[1]
      const body = req.postDataJSON()
      const send = (json: unknown) => route.fulfill({ json })
      if (path === 'members') return send(members)
      if (path.startsWith('members/'))
        members[Number(path.split('/')[1])].role_ids = body.role_ids
      else if (path === 'roles/defaults') {
        if (req.method() === 'GET') return send(defaults)
        defaults = body
      } else if (path === 'roles/order') {
        roles = body.role_ids.map((id: string) =>
          roles.find((r) => r.id === id),
        )
      } else if (path === 'roles') {
        if (req.method() === 'GET') return send(roles)
        const role = { ...body, id: '4' }
        roles.push(role)
        return send(role)
      } else if (path.startsWith('roles/')) {
        const id = path.split('/')[1]
        if (req.method() === 'DELETE') roles = roles.filter((r) => r.id !== id)
        else {
          const role = roles.find((r) => r.id === id)!
          Object.assign(role, body)
          return send(role)
        }
      } else return route.fallback()
      return route.fulfill({ status: 204 })
    })
    await page.goto('/')
    if (width === 320) await page.getByLabel('Навигация').click()
    await page.locator('.server').click()
    await page.locator('.popup').getByText('Настройки сервера').click()
    const d = page.getByRole('dialog')
    const btn = (name: string) => d.getByRole('button', { name, exact: true })
    await btn('Роли').click()
    await expect(btn('Организаторы')).toBeVisible()
    await expect(btn('Участники роли · Модераторы · 2')).toBeVisible()
    await expect(d.locator('.settingsBody')).toBeVisible()
    expect(await d.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    )
    await d.screenshot({ path: info.outputPath('roles.png') })
    await d
      .getByRole('searchbox')
      .or(d.getByPlaceholder('Поиск роли'))
      .fill('под')
    await expect(btn('Гости')).toHaveCount(0)
    await d.getByPlaceholder('Поиск роли').fill('')
    await btn('Участники роли · Организаторы · 1').click()
    await d.getByRole('checkbox', { name: 'Денис Ким' }).click()
    await expect(btn('Участники роли · Организаторы · 2')).toBeVisible()
    await btn('Участники роли · Организаторы · 2').click()
    const first = btn('Переместить роль · Организаторы')
    if (width > 320) await first.dragTo(btn('Переместить роль · Модераторы'))
    else await first.press('ArrowDown')
    await expect(d.locator('.roleName').first()).toHaveText('Модераторы')
    await btn('Действия с ролью · Модераторы').click()
    await expect(d.getByRole('menuitem')).toHaveText([
      'Дублировать роль',
      'Удалить',
    ])
    await page.waitForTimeout(800)
    await d.screenshot({ path: info.outputPath('menu.png') })
    await d.getByRole('menuitem', { name: 'Дублировать роль' }).click()
    await expect(btn('Модераторы (копия)')).toBeVisible()
    expect(roles.at(-1)?.color).toBe('#F071C0')
    await btn('Действия с ролью · Модераторы (копия)').click()
    await d
      .getByRole('menu', { name: 'Действия с ролью · Модераторы (копия)' })
      .getByRole('menuitem', { name: 'Удалить' })
      .click()
    await btn('Удалить роль').click()
    await expect(btn('Модераторы (копия)')).toHaveCount(0)
    await btn('Изменить роль · Гости').click()
    await btn('Цвет #FF985D').click()
    await d.screenshot({ path: info.outputPath('editor.png') })
    await btn('Сохранить').click()
    await expect(btn('Гости')).toBeVisible()
    expect(roles.find((r) => r.id === '3')?.color).toBe('#FF985D')
    await d.getByRole('button', { name: /Права по умолчанию/ }).click()
    await d
      .getByRole('radiogroup', { name: 'Входить в голосовые каналы' })
      .getByRole('radio', { name: 'Запретить' })
      .click()
    await btn('Сохранить').click()
    await expect(btn('Гости')).toBeVisible()
    expect(defaults.can_voice).toBe(false)
  })
}
