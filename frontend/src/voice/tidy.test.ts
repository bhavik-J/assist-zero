import { expect, test } from 'vitest'
import { speechContext, tidy } from './tidy'

// Left: what tinyasr really wrote for recordings of the phrase on the right.
const TERMS = ['deadlock', 'Dijkstra', 'TCP', 'UDP', 'SJF', 'big O', 'AVL tree', 'round robin']
const prose = (heard: string, sentenceStart = false) => tidy(heard, { kind: 'prose', sentenceStart }, TERMS)
const plain = (heard: string) => tidy(heard, { kind: 'plain', sentenceStart: false }, TERMS)
const math = (heard: string) => tidy(heard, { kind: 'math', sentenceStart: true }, TERMS)
const code = (heard: string) => tidy(heard, { kind: 'code', sentenceStart: true }, TERMS)

test.each([
  ['Deadlock needs mutual exclusion, comma, hold and wait comma, no preemption, and circular wait full stop.', 'deadlock needs mutual exclusion comma hold and wait comma no preemption and circular wait full stop'],
  ['Paging avoids external fragmentation.', 'paging avoids external fragmentation'],
  ['TCP is connection-oriented, and UDP is connectionless.', 'TCP is connection oriented and UDP is connectionless'],
  ['I think Linux uses a completely fair scheduler.', 'I think Linux uses a completely fair scheduler'],
  ['There are 1,000 processes and 3 queues...', 'there are 1000 processes and 3 queues'],
  ['The average waiting time is 17.4 milliseconds.', 'the average waiting time is 17.4 milliseconds'],
  ['It takes 5% more memory.', 'it takes 5% more memory'],
  ['The path by dijkstra is short.', 'the path by Dijkstra is short'],
  ['It uses Round Robin scheduling.', 'it uses round robin scheduling'],
  // spelled words reach the server as letters
  ['Spell R-E-C-E-I-V-E.', 'spell R E C E I V E'],
  ['Spell NEC ESS ARY.', 'spell NEC ESS ARY'],
])('commands and language papers: only the words, without the punctuation and capitals tinyasr adds: %s', (heard, said) => { expect(plain(heard)).toBe(said) })

test.each([
  ['Paging avoids external fragmentation.', 'Paging avoids external fragmentation.'],
  ['The war ended in 1945, full stop next paragraph, the treaty came later full stop.', 'The war ended in 1945, full stop next paragraph, the treaty came later full stop.'],
  ['There are 1,000 processes and 3 queues...', 'There are 1000 processes and 3 queues'],
  ['It is a heap. It is fast, too.', 'It is a heap. It is fast, too.'],
  ['The path by dijkstra is short.', 'The path by Dijkstra is short.'],
  ['Round Robin is fair. Round Robin is simple.', 'Round robin is fair. Round robin is simple.'],
])('normal subjects: the punctuation and capitals of tinyasr help and stay: %s', (heard, written) => { expect(prose(heard, true)).toBe(written) })

test('normal subjects: no capital where the answer goes on in the middle of a sentence', () => {
  expect(prose('Because it is fast.')).toBe('because it is fast.')
  expect(prose('I think so.')).toBe('I think so.')
  expect(prose('TCP is slower.')).toBe('TCP is slower.')
  expect(prose('Deadlock is bad full stop. Round Robin is fair.')).toBe('deadlock is bad full stop. Round robin is fair.')
})

test.each([
  ['T of n equals 2t of n over 2 plus n.', 'T of n equals 2 T of n over 2 plus n'],
  ['X squared plus 2x plus 1 equals 0.', 'x squared plus 2 x plus 1 equals 0'],
  ['Integral from 0 to 1 of x squared dx.', 'integral from 0 to 1 of x squared d x'],
  ['2+2 equals 4.', '2 plus 2 equals 4'],
  ['T of n-1 = 5.', 'T of n minus 1 equals 5'],
  ['3.14 times R squared.', '3.14 times r squared'],
  ['Big O of n squared.', 'big O of n squared'],
  ['F of x equals 3x plus 2.', 'f of x equals 3 x plus 2'],
])('maths: written forms go back to spoken ones: %s', (heard, said) => { expect(math(heard)).toBe(said) })

test.each([
  ['Dev F open paren ex-closed paren colon.', 'def f open paren x close paren colon'],
  ['Dev binary underscore search open paren R, comma target close paren colon.', 'def binary underscore search open paren r comma target close paren colon'],
  ['New line in dent return x plus 1.', 'new line indent return x plus 1'],
  ['New line intent return x plus 1.', 'new line indent return x plus 1'],
  ['For I in range, open paren and close paren colon.', 'for i in range open paren n close paren colon'],
  ['Print Open Peren X Close Peren.', 'print open paren x close paren'],
  ['Print open paren x close parencolon.', 'print open paren x close paren colon'],
  ['Dev equals 5.', 'dev equals 5'],
  ['Intent equals 1.', 'intent equals 1'],
  ['New line intent equals 1.', 'new line intent equals 1'],
])('code: capitals go, and mishearings that cannot be code are read as code: %s', (heard, said) => { expect(code(heard)).toBe(said) })

test('nothing heard stays nothing', () => { expect(prose('')).toBe(''); expect(plain('...')).toBe(''); expect(math('...')).toBe('') })

test('only dictated code has its mishearings read as code: the words of a command are left alone', () => {
  expect(speechContext('DICTATE', 'code', '').kind).toBe('code')
  const command = speechContext('COMMAND', 'code', '')
  expect(tidy('Write open paren and close paren.', command, TERMS)).toBe('write open paren and close paren')
  expect(tidy('Replace 2x with 3x.', speechContext('COMMAND', 'math', ''), TERMS)).toBe('replace 2 x with 3 x') // as the answer has it
})

test('a sentence starts in an empty answer, after its end, or on a new line', () => {
  const starts = (answer: string) => speechContext('DICTATE', 'essay', answer).sentenceStart
  expect([starts(''), starts('It is a heap. '), starts('Why?\n'), starts('It is a'), starts('It is a heap,')]).toEqual([true, true, true, false, false])
  expect(speechContext('COMMAND', 'essay', '').sentenceStart).toBe(false)
})

test('only dictated prose in a normal subject is helped with punctuation', () => {
  const kind = (...args: Parameters<typeof speechContext>) => speechContext(...args).kind
  expect([kind('DICTATE', 'essay', ''), kind('DICTATE', 'data', '')]).toEqual(['prose', 'prose'])
  expect([kind('DICTATE', 'essay', '', true), kind('COMMAND', 'essay', ''), kind('DICTATE', 'mcq', '')]).toEqual(['plain', 'plain', 'plain'])
})
