/** What the words are for. "prose": an answer in a normal subject. "plain": only the words, for commands and for language
 *  papers, where every mark must come from the student. `sentenceStart`: the next word begins a sentence of the answer. */
export interface SpeechContext { kind: 'prose' | 'plain' | 'math' | 'code'; sentenceStart: boolean }

/** Commands keep their words: only dictated code has its mishearings read as code. */
export function speechContext(mode: 'DICTATE' | 'COMMAND', questionType: string | undefined, answer: string, languagePaper = false): SpeechContext {
  const dictated = mode === 'DICTATE'
  const kind = questionType === 'math' || (questionType === 'code' && dictated) ? questionType
    : dictated && !languagePaper && questionType !== 'mcq' ? 'prose' : 'plain'
  return { kind, sentenceStart: kind === 'prose' && /(^|[.?!\n])\s*$/.test(answer) }
}

/** tinyasr writes like a typist: it adds punctuation and capitals nobody dictated, and turns "2 x" into "2x". Prose in a
 *  normal subject keeps that, everything else gets the words as spoken. Words stay as they were heard, except for the
 *  mishearings in dictated code listed at `code` below. */
export function tidy(heard: string, { kind, sentenceStart }: SpeechContext, terms: string[]): string {
  const text = heard.replace(/(\d),(?=\d{3}\b)/g, '$1') // 1,000 -> 1000
  if (kind === 'math' || kind === 'code') return (kind === 'math' ? math : code)(plain(text.replace(SYMBOL, (s) => ` ${SPOKEN[s]} `).replace(MINUS, ' minus ')).toLowerCase())

  const prose = text.replace(/\.{2,}|…/g, '').trim() // "..." only means tinyasr is not sure that a sentence ended
  const words = kind === 'plain' ? plainWords(text) : sentenceStart ? prose : lowerFirst(prose)
  // The approved list decides how its terms are written, apart from the capital that begins a sentence.
  return terms.reduce((s, term) => s.replace(new RegExp(`(?<![\\p{L}\\d])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'giu'), (found, at: number) => {
    const starts = at ? SENTENCE_END.test(s.slice(0, at)) : sentenceStart
    return starts && found[0] !== found[0].toLowerCase() ? term[0].toUpperCase() + term.slice(1) : term
  }), words)
}

/** Without a capital that only opens a sentence. "I" and abbreviations keep theirs. */
const lowerFirst = (s: string) => /^(I\b|\S*\p{Lu}\S*\p{Lu})/u.test(s) ? s : s.slice(0, 1).toLowerCase() + s.slice(1)

function plainWords(text: string): string {
  let opens = true // tinyasr begins a sentence here; other capitals are names and stay
  return text.split(/\s+/).map((raw) => {
    const word = opens ? lowerFirst(plain(raw)) : plain(raw)
    opens = /[.?!…]$/.test(raw)
    return word
  }).filter(Boolean).join(' ')
}

const SENTENCE_END = /(?:[.?!]|full stop|question mark|exclamation mark|(?:new|next) (?:paragraph|line))\W*$/i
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
