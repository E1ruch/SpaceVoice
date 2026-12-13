export const people = [
  'Алина Белова',
  'Денис Ким',
  'Марк Волков',
  'Вера Соколова',
  'Саша Миронов',
]
export const spaces = ['Орбита', 'Полночь', 'Игровая']
export type Message = [author: number, time: string, text: string]
export const messages: Message[] = [
  [0, '17:42', 'Всем привет! Сегодня собираемся в восемь?'],
  [
    1,
    '17:43',
    'Я с вами. Давайте сначала в лобби, а там разделимся на команды.',
  ],
  [2, '17:46', 'Отлично, я как раз успею к началу. Во что играем?'],
  [
    3,
    '17:48',
    'Может, снова в кооператив? В прошлый раз мы остановились прямо перед финалом.',
  ],
  [
    0,
    '17:50',
    'Да, я сохранила прогресс. Осталась последняя станция и выход на орбиту.',
  ],
  [4, '17:52', 'Тогда я беру на себя навигацию.'],
  [1, '17:54', 'Договорились! Встречаемся в лобби в 20:00.'],
]
export function filterMessages(items: Message[], query: string) {
  const needle = query.trim().toLocaleLowerCase('ru')
  return items.filter(([, , text]) =>
    text.toLocaleLowerCase('ru').includes(needle),
  )
}
