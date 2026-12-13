// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { filterMessages, messages } from './demo'
import { Search } from './glass'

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
