// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { filterMessages } from './Chat'
import { checkSize } from './logo'
import { list } from './api'
import { vi } from 'vitest'
import { Search } from './glass'
import { initialHistory, merge } from './history'

const messages = ['текст', 'Две команды'].map((text, seq) => ({
  text,
  seq,
  id: String(seq),
  channel_id: 'a',
  author_id: 'b',
  created_at: '',
}))
test('Лимиты логотипа симметричны', () => {
  expect(() => checkSize(6000, 4000)).not.toThrow()
  for (const [w, h] of [
    [6001, 4000],
    [1, 33],
    [33, 1],
    [0, 1],
  ])
    expect(() => checkSize(w, h)).toThrow()
})
test('Следующая страница начинается после последнего id', async () => {
  const rows = Array.from({ length: 100 }, (_, id) => ({ id: String(id) }))
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(rows))
    .mockResolvedValueOnce(Response.json([{ id: '100' }]))
  vi.stubGlobal('fetch', fetcher)
  try {
    expect(await list('spaces', new AbortController().signal)).toHaveLength(101)
    expect(fetcher.mock.calls[1][0]).toBe('/v1/spaces?after_id=99')
  } finally {
    vi.unstubAllGlobals()
  }
})

test('Поиск по тексту учитывает русский регистр и пробелы', () => {
  expect(filterMessages(messages, '  КОМАНДЫ ')).toEqual([messages[1]])
  expect(filterMessages(messages, '   ')).toEqual(messages)
})
test('Очистка возвращает фокус в обычное поле', () => {
  let query = 'игры'
  const view = render(
    <Search
      glass={false}
      value={query}
      change={(value) => {
        query = value
      }}
    />,
  )
  fireEvent.click(view.getByLabelText('Очистить поиск'))
  expect(query).toBe('')
  expect(document.activeElement).toBe(view.getByRole('textbox'))
})

test('Курсор не перескакивает через пропуски или чужие сообщения', () => {
  const make = (seq: number) => ({ ...messages[0], id: String(seq), seq })
  const initial = initialHistory([make(1)])
  const gap = merge(initial, 'a', [make(4), { ...make(2), channel_id: 'b' }])
  expect(gap.through).toBe(1)
  const restored = merge(gap, 'a', [make(2), make(3), make(3)])
  expect(restored.through).toBe(4)
  expect(restored.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4])
  expect(merge(restored, 'a', [make(4)])).toBe(restored)
})

test('Запоздалый дубль не сдвигает границу предыдущей страницы', () => {
  const page = (start: number) =>
    Array.from({ length: 100 }, (_, i) => ({
      ...messages[0],
      seq: start + i,
      id: String(start + i),
    }))
  const initial = initialHistory(page(201))
  const duplicate = merge(initial, 'a', [page(1)[0]])
  expect(duplicate).toBe(initial)
  const older = merge(duplicate, 'a', page(101), true)
  expect(older.messages[0].seq).toBe(101)
  expect(older.earlier).toBe(true)
  const complete = merge(older, 'a', page(1), true)
  expect(complete.messages).toHaveLength(300)
  expect(complete.earlier).toBe(false)
  expect(complete.through).toBe(300)
})

test('Правка и удаление обновляют цитаты, запоздалый ответ не возвращает текст', () => {
  const source = { ...messages[0], seq: 1, revision: 1 }
  const reply = {
    ...messages[1],
    seq: 2,
    revision: 1,
    reply_to: source.id,
    quote: { author_id: 'b', text: source.text, revision: 1 },
  }
  const edited = { ...source, text: 'правка', revision: 2 }
  const updated = merge(initialHistory([source, reply]), 'a', [edited])
  expect(updated.messages[1].quote?.text).toBe('правка')
  const removed = merge(updated, 'a', [
    { ...edited, text: '', deleted: true, revision: 3 },
  ])
  expect(removed.messages[1].quote?.deleted).toBe(true)
  expect(merge(removed, 'a', [edited, reply])).toBe(removed)
  expect(removed.through).toBe(2)
})
