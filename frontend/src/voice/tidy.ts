/** What the student is dictating into. `sentenceStart`: the next word begins a sentence of the answer. */
export interface SpeechContext { kind: 'prose' | 'math' | 'code'; sentenceStart: boolean }

/** Commands keep their words: only dictated code has its mishearings read as code. */
export function speechContext(mode: 'DICTATE' | 'COMMAND', questionType: string | undefined, answer: string): SpeechContext {
  const dictated = mode === 'DICTATE'
  return { kind: questionType === 'math' || (questionType === 'code' && dictated) ? questionType : 'prose', sentenceStart: dictated && /(^|[.?!\n])\s*$/.test(answer) }
}

/** tinyasr writes like a typist: it adds commas and capitals nobody dictated, and turns "2 x" into "2x". The exam's
 *  grammars expect the words as spoken, so this undoes it. Words stay as they were heard, except for the mishearings in dictated code listed at `code` below. */
export function tidy(heard: string, { kind, sentenceStart }: SpeechContext, terms: string[]): string {
  const text = heard.replace(/(\d),(?=\d{3}\b)/g, '$1') // 1,000 -> 1000
  if (kind !== 'prose') return (kind === 'math' ? math : code)(plain(text.replace(SYMBOL, (s) => ` ${SPOKEN[s]} `).replace(MINUS, ' minus ')).toLowerCase())

  const words: string[] = []
  let engineStart = true // tinyasr begins a sentence here
  for (const raw of text.split(/\s+/).filter(Boolean)) {
    const word = plain(raw)
    const starts = words.length ? SENTENCE_END.test(words.join(' ')) : sentenceStart
    // Mid-sentence capitals are names and stay; one that only opens tinyasr's own sentence goes.
    if (word) words.push(engineStart && !starts && !/^(I\b|\S*\p{Lu}\S*\p{Lu})/u.test(word) ? word[0].toLowerCase() + word.slice(1) : word)
    engineStart = /[.?!…]$/.test(raw)
  }
  // The approved list decides how its terms are written, apart from the capital that begins a sentence.
  return terms.reduce((s, term) => s.replace(new RegExp(`(?<![\\p{L}\\d])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'giu'), (found, at: number) => {
    const starts = at ? SENTENCE_END.test(s.slice(0, at).trimEnd()) : sentenceStart
    return starts && found[0] !== found[0].toLowerCase() ? term[0].toUpperCase() + term.slice(1) : term
  }), words.join(' '))
}

const SENTENCE_END = /(?:full stop|question mark|exclamation mark|new paragraph|new line)$/i
const SPOKEN: Record<string, string> = { '+': 'plus', '=': 'equals', '%': 'percent' }
const SYMBOL = /[+=%]/g
const MINUS = /(?<=\b[a-z\d])\s?[-−]\s?(?=[a-z\d]\b)/gi

/** Without punctuation, except a decimal point; hyphens become spaces. */
const plain = (s: string) => s.replace(/(?<!\d)[.,]|[.,](?!\d)|[?!…;:"“”]/g, ' ').replace(/(?<=\p{L})-(?=\p{L})/gu, ' ').replace(/\s+/g, ' ').trim()

const math = (s: string) => s
  .replace(/(\d)([a-z])\b/g, '$1 $2').replace(/\bd([xyt])\b/g, 'd $1') // 2x, dx
  .replace(/\bt of\b/g, 'T of').replace(/\bbig o\b/g, 'big O') // how these are written

/** Only mishearings that cannot be code in that place. The student hears every line of code read back. */
const code = (s: string) => s
  .replace(/\bperen\b/g, 'paren').replace(/\bparen(?!s\b)(?=[a-z])/g, 'paren ').replace(/\bex closed?\b/g, 'x close')
  .replace(/(^|new line )dev (?=.*\bopen paren\b)/g, '$1def ')
  .replace(/\bnew line (?:in dent|in then|intent)\b(?! (?:equals|dot|open|comma|colon|plus|minus|times)\b)/g, 'new line indent')
  .replace(/\bopen paren and close paren\b/g, 'open paren n close paren')
