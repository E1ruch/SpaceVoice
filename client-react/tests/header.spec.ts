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
      await expect(header.getByText('Звонли')).toBeVisible()
      await expect(header.locator('.brand img')).toHaveJSProperty(
        'naturalWidth',
        100,
      )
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

test('Шапка канала показывает только присутствие текущего канала и сохраняет поиск', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApi(page, undefined, (socket, id) => {
    socket.send(JSON.stringify({ type: 'subscribed', channel_id: id }))
    socket.send(
      JSON.stringify({
        type: 'channel.presence',
        channel_id: id,
        online: id === '0' ? 5 : 2,
      }),
    )
    socket.send(
      JSON.stringify({
        type: 'channel.presence',
        channel_id: 'other',
        online: 99,
      }),
    )
  })
  await page.goto('/')
  const bar = page.locator('.bar')
  await expect(bar.getByText('5 в сети')).toBeVisible()
  const tools = bar.getByLabel('Инструменты канала')
  await expect(tools.getByRole('button')).toHaveCount(4)
  await expect(page.getByText('Подключение…')).toHaveCount(0)
  await expect(page.locator('.message')).toHaveCount(7)
  await page.screenshot({
    path: info.outputPath('channel.png'),
    animations: 'disabled',
    clip: { x: 330, y: 60, width: 1110, height: 150 },
  })
  const search = tools.getByRole('button', { name: 'Поиск', exact: true })
  await search.click()
  await expect(bar.getByLabel('Поиск в канале')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(search).toBeFocused()
  await page.getByRole('button', { name: 'новости', exact: true }).click()
  await expect(bar.getByText('2 в сети')).toBeVisible()
  await page.context().setOffline(true)
  await expect(bar.getByText('2 в сети')).toHaveCount(0)
})
