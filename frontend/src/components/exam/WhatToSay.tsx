import type { QuestionType } from '../../lib/types'

const MARKS = ['comma', 'full stop', 'question mark', 'exclamation mark', 'colon', 'semicolon', 'apostrophe', 'hyphen', 'dash',
  'open bracket', 'close bracket', 'open quotes', 'close quotes', 'next line', 'next paragraph']
const COMMANDS = ['go to question 3', 'read my answer', 'read my last sentence', 'delete last word', 'delete last sentence',
  'replace dog with cat', 'mark for review', 'how much time is left']
const MCQ = ['option B', 'option B for ball', 'clear my answer', 'read the options', 'read option C', 'next question', 'skip this question',
  'go to question 3', 'mark for review', 'how much time is left']

/** What can be said on this question, for the student and for the invigilator who explains it. */
export function WhatToSay({ type, languagePaper }: { type: QuestionType; languagePaper: boolean }) {
  const lists: [string, string[]][] = type === 'mcq' ? [['Hold the button and say', MCQ]] : [
    ...(type === 'essay' || type === 'data' ? [
      ['While you dictate, these are written as marks, never as words', MARKS],
      ['To write one of these as a word, say “word” before it', ['word comma']],
      ...(languagePaper ? [['For a capital letter, say it before the word', ['capital letter Delhi']] satisfies [string, string[]]] : []),
      ['To spell a word yourself, start a new recording with “spell” and let go after the last letter',
        ['spell H for hat, O for orange, M for mango, E for egg', ...(languagePaper ? ['spell capital R for rabbit, A for apple, V for van, I for ink'] : [])]],
    ] satisfies [string, string[]][] : []),
    ['With the command button', COMMANDS],
  ]
  return (
    <details className="rounded-md border border-line bg-bg p-3">
      <summary className="cursor-pointer font-medium">What you can say</summary>
      <dl className="mt-3 space-y-3 text-sm">
        {lists.map(([when, words]) => (
          <div key={when}><dt className="font-medium">{when}</dt><dd className="text-muted">{words.map((w) => `“${w}”`).join(', ')}</dd></div>
        ))}
      </dl>
    </details>
  )
}
