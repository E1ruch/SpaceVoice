import { type Page, type WebSocketRoute } from '@playwright/test'
import { messages, people } from './data'
export async function mockApi(
  page: Page,
  opts = { signedIn: true, empty: false, owner: true },
  subscribe?: (socket: WebSocketRoute, id: string) => void,
) {
  const requests: {
    path: string
    method: string
    body: Record<string, unknown>
  }[] = []
  const user = {
    id: '4',
    display_name: people[4],
    email: 'demo@example.org',
    avatar: '',
  }
  const spaces = opts.empty
    ? []
    : [{ id: 'a', name: 'Орбита', role: opts.owner ? 'owner' : 'member' }]
  const channels = [
    'общий',
    'новости',
    'игры',
    'музыка',
    'для своих',
    'Лобби',
  ].map((name, i) => ({
    id: String(i),
    space_id: 'a',
    name,
    kind: i === 5 ? 'voice' : 'text',
    private: i === 4,
    member_ids: i === 4 ? ['0'] : [],
  }))
  const history = messages.map(([author, time, text], seq) => ({
    id: String(seq),
    channel_id: '0',
    author_id: String(author),
    text,
    seq,
    created_at: '2026-12-13T' + time + ':00Z',
  }))
  await page.routeWebSocket('**/v1/events', (socket) => {
    socket.onMessage((raw) => {
      const event = JSON.parse(String(raw))
      if (event.type !== 'subscribe') return
      if (subscribe) subscribe(socket, event.channel_id)
      else
        socket.send(
          JSON.stringify({ type: 'subscribed', channel_id: event.channel_id }),
        )
    })
  })
  await page.route('**/v1/**', async (route) => {
    const req = route.request()
    const path = req.url().split('/v1/')[1]
    const method = req.method()
    const body = req.postDataJSON() ?? {}
    requests.push({ path, method, body })
    const send = (json: unknown, status = 200) =>
      route.fulfill({ json, status })
    if (path === 'auth/register') return send(user, 201)
    if (path === 'auth/login') {
      opts.signedIn = true
      return send({ user })
    }
    if (!opts.signedIn) return send({ error: 'invalid_session' }, 401)
    if (path === 'activity') return send([])
    if (path.endsWith('/read')) return route.fulfill({ status: 204 })
    if (path === 'auth/logout') {
      opts.signedIn = false
      return route.fulfill({ status: 204 })
    }
    if (path === 'me') {
      if (method === 'PATCH') Object.assign(user, body)
      return send(user)
    }
    if (path === 'spaces' && method === 'GET') return send(spaces)
    if (path === 'spaces') {
      spaces.push({ id: 'b', role: 'owner', ...body })
      return send(spaces.at(-1), 201)
    }
    if (path === 'invites/accept') {
      spaces.push({ id: 'c', name: 'Вторая группа', role: 'member' })
      return send({ space_id: 'c' })
    }
    if (path.endsWith('/voice-presence')) return send({})
    if (path.endsWith('/roles')) return send([])
    if (path.endsWith('/invites'))
      return send({ code: 'ABC', expires_at: '2027-01-01T10:00:00Z' }, 201)
    if (path.endsWith('/channels')) {
      if (method === 'GET') return send(channels)
      channels.push({ ...body, id: '6', space_id: 'a' })
      return send(channels.at(-1), 201)
    }
    if (path.endsWith('/copy') && method === 'POST') {
      const c = channels.find((c) => 'channels/' + c.id + '/copy' === path)!
      const copy = { ...c, id: 'copy', name: c.name + ' (копия)' }
      channels.push(copy)
      return send(copy, 201)
    }
    if (method === 'DELETE') {
      const index = channels.findIndex((c) => 'channels/' + c.id === path)
      if (index < 0) return send({ error: 'channel_not_found' }, 404)
      channels.splice(index, 1)
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith('/permissions')) {
      const c = channels.find(
        (c) => 'channels/' + c.id + '/permissions' === path,
      )!
      return send({ private: c.private, member_ids: c.member_ids })
    }
    if (method === 'PATCH') {
      const c = channels.find((c) => 'channels/' + c.id === path)!
      const { permissions, ...rest } = body
      Object.assign(c, rest, permissions)
      return send(c)
    }
    if (path.endsWith('/members') && method === 'POST')
      return route.fulfill({ status: 204 })
    if (path.endsWith('/members'))
      return send(
        people.map((display_name, i) => ({
          id: String(i),
          display_name,
          ...(i === 4
            ? { display_name: user.display_name, avatar: user.avatar }
            : {}),
          role: i === 4 ? 'owner' : 'member',
        })),
      )
    if (path.includes('/messages?')) return send([])
    if (path.endsWith('/messages')) {
      if (method === 'GET')
        return send(path === 'channels/0/messages' ? history : [])
      return send(
        {
          ...history[0],
          ...body,
          channel_id: path.split('/')[1],
          author_id: '4',
          id: '8',
          seq: path === 'channels/0/messages' ? 7 : 1,
        },
        201,
      )
    }
    return send({ error: 'route_not_found' }, 404)
  })
  return requests
}
