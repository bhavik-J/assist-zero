# Two exam versions, and a mode for language papers

## Why
Competitive exams are multiple choice, and the app could only take written answers. In English papers spelling and
punctuation are marked, so software that corrects or predicts them gives marks the student did not earn. And marks such
as "next paragraph" were written into the answer as words.

## What was asked, and decided
1. **Two versions:** one website. The first page asks "Written exam" or "MCQ exam", and each has its own link.
2. **English papers:** no auto-correct and no predictive text. Speech recognition always predicts: with 30 recordings of
   wrong sentences it changed 12. So the student speaks, spells the words that matter, hears every sentence read back
   exactly, and the answer script shows the examiner which words the student spelled.
3. **Two modes for written papers:** normal subjects are helped, language papers are not. English only for now.
4. **Spoken marks are commands,** never words.
5. **MCQ answers are only recorded.** Marking stays with the exam body, so the app holds no answer key.

## Approaches
- *Mode chosen on the setup page*: simple, but a student could choose the easier one. Not taken.
- *Mode set by the paper* (**chosen**): `kind` and `language_paper` in the paper's file, signed in audit entry #1.
- *English papers without speech* (typing only): the strictest, but it shuts out students who cannot type. Not taken.

## Calls made while building
- Normal subjects keep the recogniser's punctuation and capitals. A mark the student says replaces the one before it.
- "the colon" and "a new line of products" stay words. "a full stop" is a command, because recognition splits names
  ("Priya" comes back as "Pri a"). "word comma" writes the word. "period" is no command: it is a common word in answers.
- Capitals in language papers: "capital letter Delhi". Only "I" and abbreviations have them by themselves.
- "Spell H for hat, O for orange": the sample words are recognised far better than letters. A recording that starts with
  "spell" is listened to a second time, expecting "A for apple", "B for ball" and so on: 65 of 68 words right, against 56
  of 64 without it and 18 of 24 with single letters. Unclear letters write nothing.
- Options count only as whole phrases ("option B"), and never through Claude.
- Typed words count as the student's own spelling, so text from elsewhere cannot be pasted into a language paper. Words
  that the software had written before do not count, because they can be cut or copied.

## Known limits
- Phones, tablets and Macs can ignore a web page that asks for no predictive text. The approval page tells the
  invigilator to switch it off in the keyboard settings.
- A student who can see the screen can copy the spelling of a word they dictated before, by spelling it aloud.
- One right answer per question; no numerical answers yet.
