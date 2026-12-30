# On-device speech, English only

Approved on 30 December 2026.

## Why
Assist Zero should listen and speak without depending on online speech services. Today speech goes to Wispr Flow
(when its key is set; the live server has none) or to the browser's recogniser, which in Chrome sends the student's
voice to Google. Read-back uses whatever voice the browser has.

## What we build
1. **Listening.** [tinyasr](https://github.com/dkaraush/tinyasr) (Apache-2.0, `en-ru-uk` model, about 36 MB with its
   voice detector) runs in the browser. The setup page downloads it once and the browser keeps it. Hosted sites fetch it
   from our public GitHub repository (their free plans include only a few GB a month), or else from their own copy.
   The student's voice never leaves the device.
2. **Hints.** The invigilator-approved word list goes to tinyasr as recognition hints, as it does for Wispr Flow.
3. **Clean-up.** tinyasr adds commas, capitals and written forms ("2x", "dx") by itself. A clean-up step undoes that,
   so spoken punctuation, maths and code keep working. Words stay as they were heard, except for a few mishearings in
   dictated code that cannot be code there; code is read back to the student.
4. **Speaking.** A voice inside the app: Piper "Cori" (British, public domain, about 19 MB).
5. **Fallbacks.** Listening: tinyasr, then Wispr Flow if its key is set, then the browser's recogniser. Speaking: the
   app's voice, then the device's own voice, then the on-screen announcement for screen readers. Typing always works.
6. **English only.** Hindi, Kannada and Hinglish go away everywhere: setup, commands, refusals, README. Text typed in
   another script (a name, a quote) still counts and prints correctly.
7. **Extras.** Wispr Flow and Claude stay, and only run if their keys are set.

## Limits we accept
- In a test with 102 computer-voice recordings of exam phrases, 83 came out exactly as if typed (finished app, 294
  recordings: 227). It has not been tested with real students yet.
- The app's voice needs eSpeak NG (GPL-3.0) to turn text into sounds.

## Not included
- No server-side speech, no accounts, no new settings, no other voices or languages.

## Approaches considered
- **Speech engine on our backend:** the free Render plan (0.1 CPU, 512 MB) cannot run it, and the voice would leave the
  device.
- **The device's own voice only:** nothing to download, but it sounds different on every device. Kept as the fallback.
- **Kokoro voice:** the most natural, but about 75 MB more to download and three times slower to say "Added.".
