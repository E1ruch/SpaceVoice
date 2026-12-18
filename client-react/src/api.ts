import { useQuery } from '@tanstack/react-query'

export type User = {
  id: string
  email: string
  display_name: string
  avatar?: string
}
export type Space = {
  id: string
  name: string
  role: 'owner' | 'member'
  temporary?: boolean
  manage_channels?: boolean
  manage_roles?: boolean
  manage_invites?: boolean
  logo?: string
  description?: string
}
export function accessFor(space?: Space) {
  const owner = space?.role === 'owner'
  return {
    owner,
    channels: owner || !!space?.manage_channels,
    roles: owner || !!space?.manage_roles,
    invites: owner || !!space?.manage_invites,
  }
}
export type Member = Pick<User, 'id' | 'display_name' | 'avatar'> &
  Pick<Space, 'role'> & { role_ids?: string[]; color?: string }
export type Channel = {
  id: string
  space_id: string
  kind: 'voice' | 'text'
  name: string
  private: boolean
  topic?: string
  slow_mode_seconds?: number
}
export type Message = {
  pinned?: boolean
  revision?: number
  deleted?: boolean
  edited?: boolean
  reactions?: Record<string, string>
  forwarded_author?: string
  reply_to?: string
  quote?: {
    author_id: string
    text: string
    deleted?: boolean
    revision: number
  }
  id: string
  seq: number
  channel_id: string
  file_name?: string
  file_size?: number
  author_id: string
  text: string
  created_at: string
}

const errors: Record<string, string> = {
  invalid_origin: 'Проверьте адрес приложения и APP_ORIGIN на сервере.',
  invalid_credentials: 'Неверная почта или пароль.',
  invalid_credentials_format: 'Проверьте почту и длину пароля.',
  invalid_avatar: 'Не удалось сохранить аватар. Выберите другое изображение.',
  invalid_display_name: 'Имя должно содержать от 1 до 40 символов.',
  email_in_use: 'Эта почта уже зарегистрирована.',
  auth_rate_limited: 'Слишком много попыток. Попробуйте через минуту.',
  auth_busy: 'Сервер занят. Попробуйте ещё раз.',
  invalid_session: 'Сессия истекла. Войдите снова.',
  invalid_name: 'Введите название длиной до 80 символов.',
  invalid_logo: 'Не удалось обработать логотип.',
  invalid_invite: 'Проверьте параметры приглашения.',
  invalid_invite_roles:
    'Выбранная роль больше недоступна. Обновите список ролей.',
  invite_not_found: 'Код неверный, уже использован или истёк.',
  already_member: 'Вы уже на этом сервере.',
  invalid_description: 'Описание должно содержать до 1024 символов.',
  invalid_role: 'Выберите другое название роли длиной до 40 символов.',
  role_exists: 'Роль с таким названием уже есть.',
  setting_not_found: 'Запись больше недоступна. Откройте настройки заново.',
  confirmation_mismatch:
    'Название сервера изменилось. Откройте настройки заново.',
  space_banned: 'Вам заблокирован доступ к этому серверу.',
  send_denied: 'Ваша роль не позволяет отправлять сообщения.',
  voice_unavailable: 'Голосовой сервис пока недоступен. Попробуйте позже.',
  voice_denied: 'Ваша роль не позволяет подключаться к голосовым каналам.',
  permission_denied: 'Недостаточно прав для этого действия.',
  owner_required: 'Это действие доступно только владельцу.',
  space_not_found: 'Сервер недоступен.',
  channel_not_found: 'Канал недоступен.',
  channel_exists: 'Такой канал уже существует.',
  invalid_channel: 'Проверьте тип и название канала (до 80 символов).',
  invalid_channel_members: 'Проверьте выбранных участников.',
  channel_member_unavailable: 'Доступ уже есть или участник недоступен.',
  invalid_topic: 'Тема канала может содержать до 1024 символов.',
  invalid_slow_mode: 'Проверьте интервал медленного режима.',
  slow_mode:
    'В канале включён медленный режим. Подождите перед отправкой следующего сообщения.',
  file_too_large: 'Файл больше 20 МБ. Выберите файл поменьше.',
  invalid_file: 'Не удалось прочитать файл. Проверьте имя и размер.',
  message_not_found: 'Сообщение удалено или недоступно.',
  invalid_reaction: 'Эта реакция недоступна.',
  invalid_feedback: 'Введите текст до 2000 символов.',
  invalid_message: 'Введите сообщение длиной до 2000 символов.',
  body_too_large: 'Слишком большой объём данных.',
}
export class ApiError extends Error {
  constructor(readonly code: string) {
    super(errors[code] ?? 'Сервер недоступен. Повторите попытку.')
  }
}

export async function api<T>(
  path: string,
  body?: object,
  method = body ? 'POST' : 'GET',
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/v1/' + path, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    headers:
      body && !(body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : undefined,
    body: body instanceof FormData ? body : JSON.stringify(body),
  })
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null)
    throw new ApiError(data?.error ?? 'unavailable')
  return data
}

export async function list<T extends { id: string }>(
  path: string,
  signal: AbortSignal,
) {
  const result: T[] = []
  let cursor = ''
  for (;;) {
    const page = await api<T[]>(path + cursor, undefined, 'GET', signal)
    result.push(...page)
    if (page.length < 100) return result
    const next = '?after_id=' + encodeURIComponent(page[page.length - 1].id)
    if (next === cursor) throw new ApiError('invalid_cursor')
    cursor = next
  }
}

export function useList<T extends { id: string }>(user: User, path: string) {
  return useQuery({
    queryKey: [user.id, path],
    enabled: !!path,
    queryFn: ({ signal }) => list<T>(path, signal),
  })
}
export function explain(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : 'Не удалось связаться с сервером. Проверьте соединение.'
}

export async function logoutUser(endSession: () => void) {
  try {
    await api('auth/logout', {})
  } catch (error) {
    if (!(error instanceof ApiError && error.code === 'invalid_session'))
      throw error
  }
  endSession()
}
