import { test, expect } from '@playwright/test'
import { mockApi } from './api'
for (const width of [1100, 320]) {
  test('Настройки сервера ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 740 })
    if (width === 320) await page.emulateMedia({ reducedMotion: 'reduce' })
    await mockApi(page)
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: (v: string) => sessionStorage.setItem('copy', v) },
      }),
    )
    let deleted = false
    let server = {
      id: 'a',
      name: 'Орбита',
      description: 'Место для тех, кто любит космос, игры и разговоры до утра.',
      role: 'owner',
    }
    const roles: Record<string, unknown>[] = []
    const members = [
      {
        id: '4',
        display_name: 'Саша',
        role: 'owner',
        role_ids: [] as string[],
      },
      {
        id: '1',
        display_name: 'Алина Белова',
        role: 'member',
        role_ids: [] as string[],
      },
    ]
    const bans: typeof members = []
    const invites: { id: string; expires_at: string }[] = []
    await page.route('**/v1/spaces**', (route) => {
      const req = route.request()
      const path = req.url().split('/v1/spaces')[1]
      const body = req.postDataJSON()
      const method = req.method()
      const send = (json: unknown) => route.fulfill({ json })
      if (path === '') return send(deleted ? [] : [server])
      if (path === '/a' && method === 'PATCH') {
        server = { ...server, ...body }
        return send(server)
      }
      if (path === '/a' && method === 'DELETE') {
        expect(body).toEqual({ name: 'Луна' })
        deleted = true
      } else if (path === '/a/roles/defaults')
        return send({ can_send: true, can_voice: true })
      else if (path === '/a/roles') {
        if (method === 'GET') return send(roles)
        roles.push({ ...body, id: 'r' })
        return send(roles[0])
      } else if (path === '/a/members') return send(members)
      else if (path === '/a/members/1') members[1].role_ids = body.role_ids
      else if (path === '/a/bans') return send(bans)
      else if (path === '/a/bans/1') {
        if (method === 'POST') bans.push(members.pop()!)
        else bans.pop()
      } else if (path === '/a/invites') {
        if (method === 'GET') return send(invites)
        invites.push({ id: 'i', expires_at: '2027-01-01T10:00:00Z' })
        return send({ ...invites[0], code: 'abcdef' })
      } else if (path === '/a/invites/i/copy') return send({ code: 'abcdef' })
      else if (path === '/a/invites/i') invites.pop()
      else return route.fallback()
      return route.fulfill({ status: 204 })
    })
    await page.goto('/')
    if (width === 320) await page.getByLabel('Навигация').click()
    const d = page.getByRole('dialog', { name: 'Настройки сервера' })
    const open = async () => {
      await page.locator('.server').click()
      await page.locator('.popup').getByText('Настройки сервера').click()
      await expect(d).toBeVisible()
    }
    const button = (name: string) =>
      d.getByRole('button', { name, exact: true })
    const tab = (name: string) =>
      d
        .getByRole('group', { name: 'Разделы настроек сервера' })
        .getByRole('button', { name, exact: true })
    await open()
    await expect(d).toBeInViewport({ ratio: 1 })
    if (width >= 1004) expect((await d.boundingBox())!.width).toBe(980)
    expect(await d.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    )
    await d.screenshot({ path: info.outputPath('overview.png') })
    await d.getByLabel('Название сервера').fill('Луна')
    await d.getByLabel('Описание сервера').fill('Лунная станция')
    await tab('Роли').click()
    await button('Создать роль').click()
    await d.getByLabel('Название роли').fill('Читатель')
    await d.getByRole('button', { name: /Общение/ }).click()
    await d
      .getByRole('radiogroup', { name: 'Отправлять сообщения' })
      .getByRole('radio', { name: 'Запретить' })
      .click()
    await button('Сохранить').click()
    await expect(d.getByText('Читатель', { exact: true })).toBeVisible()
    expect(roles[0]).toMatchObject({ name: 'Читатель', can_send: false })
    await tab('Участники').click()
    await d.getByRole('searchbox').fill('белова')
    await d.getByText('Участник', { exact: true }).click()
    await d.getByRole('checkbox', { name: 'Читатель' }).click()
    await expect(d.getByRole('checkbox', { name: 'Читатель' })).toBeChecked()
    await button('Заблокировать').click()
    await button('Заблокировать').click()
    await expect(d.getByText('Никого не нашли')).toBeVisible()
    await tab('Модерация').click()
    await button('Разблокировать').click()
    await expect(
      d.getByText('Нет заблокированных пользователей.'),
    ).toBeVisible()
    await tab('Приглашения').click()
    await button('Создать ссылку').click()
    await page.locator('.inviteDialog').getByText('Создать ссылку').click()
    await expect(page.getByLabel('Код приглашения')).toHaveValue('abcdef')
    await page.locator('.inviteDialog').getByLabel('Закрыть').click()
    await d.screenshot({ path: info.outputPath('copy.png') })
    await button('Копировать ссылку').click()
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem('copy')))
      .toMatch(/\/#i=abcdef$/)
    await button('Копировать код').click()
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem('copy')))
      .toBe('abcdef')
    await button('Отозвать').click()
    await button('Отозвать').click()
    await expect(d.getByText('Нет активных приглашений.')).toBeVisible()
    await tab('Обзор').click()
    await expect(d.getByLabel('Название сервера')).toHaveValue('Луна')
    await button('Сохранить').click()
    await expect(d).toBeHidden()
    await expect(page.locator('.server')).toHaveText('Луна')
    await open()
    await expect(d.getByLabel('Описание сервера')).toHaveValue('Лунная станция')
    await tab('Удалить сервер').click()
    const remove = d.locator('button[type=submit]')
    await expect(remove).toBeDisabled()
    await d.getByLabel(/Для подтверждения/).fill('Луна')
    await button('Отмена').click()
    expect(deleted).toBe(false)
    await tab('Удалить сервер').click()
    await expect(remove).toBeDisabled()
    await d.getByLabel(/Для подтверждения/).fill('Луна')
    await remove.click()
    await expect(d).toBeHidden()
    expect(deleted).toBe(true)
  })
}
