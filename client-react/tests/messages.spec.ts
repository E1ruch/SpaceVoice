import { test, expect, type WebSocketRoute, type Page } from '@playwright/test'
import { mockApi } from './api'

function message(seq: number, channel_id = '0', text = 'Строка ' + seq) {
  return {
    id: channel_id + '-' + seq,
    channel_id,
    seq,
    author_id: '4',
    created_at: '2026-12-13T10:00:00Z',
    text,
  }
}
function ack(socket: WebSocketRoute, channel_id: string) {
  socket.send(JSON.stringify({ type: 'subscribed', channel_id }))
}
function publish(socket: WebSocketRoute, m: ReturnType<typeof message>) {
  socket.send(
    JSON.stringify({
      type: 'message.created',
      channel_id: m.channel_id,
      message: m,
    }),
  )
}
const feed = (page: Page) => page.getByRole('list', { name: 'Переписка' })
const input = (page: Page) => page.getByLabel('Сообщение', { exact: true })

test('Два окна получают одно сообщение при совпадении REST и событий', async ({
  page,
  context,
}) => {
  const other = await context.newPage()
  const sockets: WebSocketRoute[] = []
  for (const current of [page, other]) {
    await mockApi(current, undefined, (ws, id) => {
      sockets.push(ws)
      ack(ws, id)
    })
    await current.route('**/v1/channels/0/messages', async (route) => {
      if (route.request().method() === 'GET') return route.fallback()
      const saved = message(7, '0', route.request().postDataJSON().text)
      sockets.forEach((ws) => {
        publish(ws, saved)
        publish(ws, saved)
      })
      await route.fulfill({ json: saved, status: 201 })
    })
    await current.goto('/')
  }
  await expect.poll(() => sockets.length).toBe(2)
  await input(page).fill('Проверка двух окон')
  await input(page).press('Enter')
  for (const current of [page, other]) {
    await expect(current.getByText('Проверка двух окон')).toHaveCount(1)
    await expect(current.locator('.message')).toHaveCount(8)
  }
  await expect(input(page)).toHaveValue('')
})

test('Повторная подписка дочитывает несколько страниц, пока приходит новое событие', async ({
  page,
}) => {
  let current: WebSocketRoute | undefined
  const cursors: number[] = []
  await mockApi(page, undefined, (ws, id) => {
    current = ws
    ack(ws, id)
  })
  await page.route('**/v1/channels/0/messages?after_seq=*', async (route) => {
    const cursor = Number(
      new URL(route.request().url()).searchParams.get('after_seq'),
    )
    cursors.push(cursor)
    if (cursors.length === 1) return route.fulfill({ json: [] })
    if (cursor === 6) {
      publish(current!, message(109))
      return route.fulfill({
        json: Array.from({ length: 100 }, (_, i) => message(7 + i)),
      })
    }
    return route.fulfill({ json: [message(107), message(108), message(109)] })
  })
  await page.goto('/')
  await expect.poll(() => cursors).toEqual([6])
  await current!.close()
  await expect(page.locator('.message')).toHaveCount(110)
  expect(cursors).toEqual([6, 6, 106])
  await expect(page.locator('[data-seq]').last()).toHaveAttribute(
    'data-seq',
    '109',
  )
  await expect(page.locator('.connection')).toHaveCount(0)
})

test('Предыдущая страница сохраняет позицию, поиск видит загруженные сообщения', async ({
  page,
}) => {
  let socket: WebSocketRoute | undefined
  await mockApi(page, undefined, (ws, id) => {
    socket = ws
    ack(ws, id)
  })
  await page.route('**/v1/channels/0/messages', (route) =>
    route.fulfill({
      json: Array.from({ length: 100 }, (_, i) => message(i + 101)),
    }),
  )
  await page.route('**/v1/channels/0/messages?before_seq=101', (route) =>
    route.fulfill({
      json: Array.from({ length: 100 }, (_, i) => message(i + 1)),
    }),
  )
  await page.goto('/')
  await expect(page.locator('.message')).toHaveCount(100)
  await expect(page.locator('.connection')).toHaveCount(0)
  const list = feed(page)
  await list.evaluate((el) => (el.scrollTop = 0))
  const first = page.locator('[data-seq="101"] .message')
  const top = await first.evaluate((el) => el.getBoundingClientRect().top)
  await page.getByText('Загрузить предыдущие сообщения').click()
  await expect(page.locator('.message')).toHaveCount(200)
  expect(
    Math.abs(
      (await first.evaluate((el) => el.getBoundingClientRect().top)) - top,
    ),
  ).toBeLessThan(2)
  publish(socket!, message(201))
  await expect(page.locator('.message')).toHaveCount(201)
  expect(
    Math.abs(
      (await first.evaluate((el) => el.getBoundingClientRect().top)) - top,
    ),
  ).toBeLessThan(2)
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await page.getByLabel('Поиск в канале').fill('СТРОКА 99')
  await expect(page.locator('.message')).toHaveCount(1)
  await page.getByLabel('Очистить поиск').click()
  await expect(page.locator('.message')).toHaveCount(201)
  await input(page).fill('С конца')
  await page.route('**/v1/channels/0/messages', (route) =>
    route.fulfill({ json: message(202, '0', 'С конца') }),
  )
  await input(page).press('Enter')
  await expect(page.getByText('С конца')).toBeInViewport()
})

test('Смена на приватный канал изолирует запросы, события и поиск', async ({
  page,
}) => {
  let active: WebSocketRoute | undefined
  const subscriptions: string[] = []
  await mockApi(page, undefined, (ws, id) => {
    active = ws
    subscriptions.push(id)
    ack(ws, id)
  })
  await page.goto('/')
  await expect.poll(() => subscriptions).toEqual(['0'])
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await page.getByLabel('Поиск в канале').fill('навиг')
  await page.getByRole('button', { name: 'для своих', exact: true }).click()
  await expect.poll(() => subscriptions).toEqual(['0', '4'])
  await expect(page.getByLabel('Поиск в канале')).toHaveValue('')
  publish(active!, message(7, '0', 'Постороннее сообщение'))
  publish(active!, message(1, '4', 'Свой канал'))
  await expect(page.locator('.message')).toHaveCount(1)
  await expect(page.locator('.message')).toContainText('Свой канал')
  await page.getByRole('button', { name: 'общий', exact: true }).click()
  await expect(page.locator('.message')).toHaveCount(7)
  await expect.poll(() => subscriptions).toEqual(['0', '4', '0'])
})

test('После неопределённого результата повтор использует исходный идентификатор', async ({
  page,
}) => {
  const ids: string[] = []
  await mockApi(page)
  await page.route('**/v1/channels/0/messages', (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    ids.push(route.request().postDataJSON().client_message_id)
    if (ids.length === 1) return route.abort()
    return route.fulfill({ json: message(7, '0', 'Повтор') })
  })
  await page.goto('/')
  await expect(page.locator('.message')).toHaveCount(7)
  await input(page).fill('Повтор')
  await input(page).press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(input(page)).toHaveValue('Повтор')
  expect(ids).toHaveLength(1)
  await input(page).press('Enter')
  await expect(input(page)).toHaveValue('')
  expect(ids).toEqual([expect.any(String), ids[0]])
  await expect(page.getByText('Повтор', { exact: true })).toHaveCount(1)
})

test('Отказ в подписке скрывает историю и запрещает отправку', async ({
  page,
}) => {
  await mockApi(page, undefined, (ws, id) =>
    ws.send(
      JSON.stringify({
        type: 'error',
        channel_id: id,
        error: 'channel_not_found',
      }),
    ),
  )
  await page.goto('/')
  await expect(page.getByRole('alert')).toHaveText('Канал недоступен.')
  await expect(input(page)).toHaveCount(0)
  await expect(page.locator('.message')).toHaveCount(0)
})

test('Поиск расширяется при загрузке истории, обрыв запроса допускает повтор', async ({
  page,
}) => {
  await mockApi(page)
  await page.route('**/v1/channels/0/messages', (route) =>
    route.fulfill({
      json: Array.from({ length: 100 }, (_, i) => message(i + 2)),
    }),
  )
  let count = 0
  await page.route('**/v1/channels/0/messages?before_seq=2', (route) =>
    ++count === 1
      ? route.abort()
      : route.fulfill({ json: [message(1, '0', 'Старая запись')] }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await page.getByLabel('Поиск в канале').fill('старая')
  await expect(page.getByText('Ничего не найдено')).toBeVisible()
  const more = page.getByText('Загрузить предыдущие сообщения')
  await more.click()
  await expect(page.getByRole('alert')).toBeVisible()
  await more.click()
  await expect(page.getByText('Старая запись')).toBeVisible()
  await expect(more).toHaveCount(0)
})

test('Загрузка истории и подтверждение подписки предшествуют догрузке', async ({
  page,
}) => {
  let ws: WebSocketRoute | undefined
  const requests = await mockApi(page, undefined, (socket) => {
    ws = socket
  })
  await page.goto('/')
  await expect.poll(() => !!ws).toBe(true)
  expect(
    requests.filter((r) => r.path.includes('/messages')).map((r) => r.path),
  ).toEqual(['channels/0/messages'])
  ack(ws!, '0')
  await expect
    .poll(() => requests.some((r) => r.path.endsWith('after_seq=6')))
    .toBe(true)
  await page.context().setOffline(true)
  await expect(page.getByText('Нет сети', { exact: true })).toBeVisible()
  const first = ws
  await page.context().setOffline(false)

  await expect.poll(() => ws !== first).toBe(true)
  ack(ws!, '0')
  await expect
    .poll(() => requests.filter((r) => r.path.endsWith('after_seq=6')).length)
    .toBe(2)
})

test('Ошибка отправки сохраняется с черновиком при смене канала', async ({
  page,
}) => {
  await mockApi(page)
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/v1/channels/0/messages', async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    await pending
    await route.abort()
  })
  await page.goto('/')
  await input(page).fill('Проверка черновика')
  await input(page).press('Enter')
  await expect(input(page)).not.toBeEditable()
  await page.getByRole('button', { name: 'игры', exact: true }).click()
  await expect(input(page)).toHaveValue('')
  const failed = page.waitForEvent(
    'requestfailed',
    (req) => req.method() === 'POST',
  )
  release()
  await failed
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'общий', exact: true }).click()
  await expect(input(page)).toHaveValue('Проверка черновика')
  await expect(input(page)).toBeEditable()
  await expect(page.getByRole('alert')).toContainText('Не удалось связаться')
})
