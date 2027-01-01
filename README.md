<div align="center">

# Assist Zero

**Voice-first digital exam scribe for blind and low-vision students.**  
*The student supplies every word. The AI never answers. Every action is signed, so examiners can check instead of trust.*

[![Live Demo](https://img.shields.io/badge/Live%20Demo-assist--zero.netlify.app-2ea44f?style=for-the-badge)](https://assist-zero.netlify.app)
[![API Docs](https://img.shields.io/badge/API%20Docs-Swagger-009688?style=for-the-badge)](https://assist-zero.onrender.com/docs)
[![Python](https://img.shields.io/badge/Python-3.12+-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-Vite-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)

</div>

---

## Live deployment

| Service | URL | Notes |
| :--- | :--- | :--- |
| **Exam workstation** | https://assist-zero.netlify.app | Candidate setup and exam console (Netlify) |
| **Invigilator dashboard** | https://assist-zero.netlify.app/invigilator | Passcode-protected; see [Passcodes](#passcodes) |
| **Mirror** | https://assist-zero-1.onrender.com | The same app on a Render static site |
| **Backend API (Swagger)** | https://assist-zero.onrender.com/docs | FastAPI on Render; both frontends proxy `/api/*` to it |

> **Free-tier notice:** the backend runs on Render's free tier. After 15 minutes without traffic it sleeps, and the first request can take about 50 seconds while it wakes. If the first page load shows a connection error, wait a minute and retry.

---

## The problem

Blind and low-vision students in India sit written exams through human scribes. Scribes are hard to find, mishear technical words, cannot write equations or code, and leave no record of who actually wrote the answer. General AI tools are not allowed in exam halls, because they can generate or hint at answers.

## The solution

Assist Zero lets the student write the exam themselves, by voice, and proves that the AI never helped. It separates two kinds of speech:

* **DICTATE** writes the student's words into the answer, word for word. No AI is involved.
* **COMMAND** is a remote control. It can move between questions, read back, edit and mark for review. The AI may only pick one of six fixed tools, and it can never add words of its own.

Every action is written to a signed, tamper-evident audit trail that the invigilator can verify in one click, and that anyone can re-check with only a public key.

### Two versions, and two modes for written papers

| Version | Link | What the student does |
| :--- | :--- | :--- |
| **Written exam** | `/written` | Dictates or types full answers: essays, maths, code and English papers |
| **MCQ exam** | `/mcq` | Chooses options by voice, keyboard or touch, as in competitive exams |

A written paper is either a normal subject or a language paper. The paper decides, the student cannot change it, and the first entry of the audit trail records it.

| | Normal subject | Language paper (English) |
| :--- | :--- | :--- |
| Spelling and punctuation | Not marked, so the software may help | Marked, so nothing is added that the student did not say |
| Typing | Spell check is on | No spell check, auto-correct or suggestions, and no pasting from elsewhere |
| Speech recognition | Expects the approved word list, and adds punctuation and capitals itself | No word list, no Wispr Flow. Every mark and capital has to be said |
| Commands | Fixed rules. What they do not understand goes to Claude, if its key is set | Fixed rules only, no AI |
| Read-back after dictating | "Added." | The whole sentence, with every mark and capital named |
| Answer script | Plain text | Underlines the words the student spelled, and those typed before the software had written them. The spelling of all others is the software's |

```mermaid
flowchart TD
    A["<b>Student voice / keyboard</b>"]:::input --> B{"<b>Hold DICTATE or COMMAND</b>"}:::decision

    B -->|"DICTATE"| C["<b>Speech recognition on the device</b>"]:::dictate
    C --> D["<b>Verbatim answer</b><br/>spoken punctuation, maths and code formatted, never solved"]:::safe

    B -->|"COMMAND"| F{"<b>Policy guard</b><br/>deterministic rules"}:::decision
    F -->|"Request for answers or hints"| G["<b>Refused and logged</b>"]:::blocked
    F -->|"Allowed"| E["<b>Intent router</b><br/>fixed rules, else Claude picks 1 of 6 tools"]:::command
    E -->|"Navigate / read back / edit"| D

    D --> H[("<b>Signed audit ledger</b><br/>SHA-256 chain + Ed25519, AES-256-GCM at rest")]:::audit
    G --> H
    H --> I["<b>Invigilator dashboard, answer script & audit certificate PDFs</b>"]:::output

    classDef input fill:#1e293b,stroke:#94a3b8,stroke-width:2px,color:#ffffff
    classDef decision fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#ffffff
    classDef dictate fill:#0f766e,stroke:#2dd4bf,stroke-width:2px,color:#ffffff
    classDef command fill:#1d4ed8,stroke:#60a5fa,stroke-width:2px,color:#ffffff
    classDef safe fill:#15803d,stroke:#4ade80,stroke-width:2px,color:#ffffff
    classDef blocked fill:#b91c1c,stroke:#f87171,stroke-width:2px,color:#ffffff
    classDef audit fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#ffffff
    classDef output fill:#0f172a,stroke:#38bdf8,stroke-width:2px,color:#ffffff
```

---

## Key features

* **Hold-to-talk voice control.** Hold **Hold to dictate** (`Ctrl+Shift+D`) or **Hold for command** (`Ctrl+Shift+K`), speak, and release. These two keys can be changed in setup.
* **Keyboard shortcuts for moving around.** `Ctrl+Shift+Q` reads the question aloud. `Ctrl+Shift+Right` or `Down` moves to the next question, and `Ctrl+Shift+Left` or `Up` to the previous one.
* **Made for phones.**
  * A bottom touch bar on phones and tablets gives **Previous**, **Read** and **Next**, plus hold-to-talk **Dictate** and **Command**. The touch controls keep working in Blindfold mode.
  * Hold buttons ignore long-press menus, text selection and scrolling, and the question list uses two columns on small screens.
  * The app can be installed to an Android home screen.
* **Verbatim dictation.** Every word is the student's. Spoken marks are commands, never words: "comma", "full stop", "question mark", "next line", "next paragraph", "open bracket", "open quotes", "hyphen" and more (**What you can say** on the exam screen lists them all). After "the" they stay words ("the colon"), and "word comma" writes the word itself. Spoken maths becomes typeset notation ("T of n equals 2 T of n over 2 plus n" → T(n) = 2T(n/2) + n), and spoken code becomes Python. Neither is ever solved, completed or corrected.
* **Spelling by voice.** "Spell H for hat, O for orange, M for mango, E for egg" writes "home" and reads the letters back. For a name, say "capital" before the letter: "spell capital R for rabbit, A for apple, V for van, I for ink" writes "Ravi". Unclear letters write nothing. Single letters work too, but words are recognised better.
* **MCQs by voice.** "Option B", "clear my answer", "read the options", "skip this question". Every choice is read back with its text. Only whole phrases count, no AI is involved, and the app holds no answer key.
* **Zero-assist policy guard.** A deterministic guard refuses requests for answers, hints, formulas, explanations or code fixes before any AI sees them. Refusals are logged neutrally, not as an accusation. Edits of the student's own words, such as "replace prove with show", are never refused. Fixed rules carry out the allowed commands. Only what they do not understand goes to Claude, if `ANTHROPIC_API_KEY` is set: it may pick one of six tools, and every word it passes on must be copied exactly from what the student said.
* **Pre-exam word list.** The invigilator approves the technical terms the speech engine should expect, such as "Dijkstra", and freezes the list with the approval passcode. That approval, including the exam time, becomes entry #1 of the audit trail.
* **Signed, encrypted audit trail.**
  * Every entry is SHA-256 hash-chained and Ed25519-signed, and the final root is signed at submission.
  * Answers, the scratchpad and audit payloads are encrypted with AES-256-GCM.
  * Every change of an answer signs its fingerprint. An answer that was changed in the database is found, and its answer script is not printed.
  * [`verify_audit.py`](verify_audit.py) re-checks a whole exam with only the public key, without decrypting anything.
* **Invigilator dashboard.**
  * Live progress and an audit feed that refreshes every 3 seconds, showing each change as a diff.
  * Refused requests are marked. One click re-checks every hash, signature and answer.
  * The student's private scratchpad is never shown.
  * If a candidate's browser is gone after time is over, the invigilator can submit the exam on their behalf.
* **Fair timing.**
  * The timer runs on the server and includes compensatory time: 20 minutes per hour by default, rounded the same way the setup screen shows it.
  * Audio alerts announce the time left.
  * Typing autosaves at least every 5 seconds. When time runs out, the answer box closes, and the last typed and spoken words have 5 more seconds to arrive, so a slow network does not lose them.
* **Accessible by design.**
  * Display: contrast themes, font size and zoom.
  * Speech: screen-reader mode, and an adjustable read-back speech rate with a Preview button.
  * Blindfold mode (`Alt+Shift+B`) hides the screen while everything else keeps working.
* **Speech stays on the student's device.** [tinyasr](https://github.com/dkaraush/tinyasr) recognises English in the browser, and the app has its own voice for reading back. Both are fetched once (about 53 MB) and kept, so the student's voice goes to no speech service. If that cannot run, Wispr Flow (with its key) or the browser's own recognition takes over.
* **PDF documents.** An official answer script and an invigilator audit certificate, rendered by headless Chromium.
* **Privacy.** No audio is ever recorded or stored. Speech is recognised on the device, and only the text is kept. Only the fallbacks (Wispr Flow, or the browser's recognition) send audio to another service, and the screen says when one is in use.

---

## What's new

**Ready for a real exam room**
* Computers can be shared. An exam closes 15 minutes after it was submitted, or as soon as the student chooses **Finish and sign out**, so the next student cannot open it.
* Five wrong approval codes lock only that exam, not every computer in the room.
* An answer or a PDF that was changed in the database is found. The dashboard can download the signed log.
* Real exam papers load from a private folder on the server ([how](#real-exam-papers)).
* Commands no longer wait for Claude. If it does not answer, only unusual phrases are not understood.
* An exam is open in one tab at a time, so an old tab cannot overwrite newer answers.
* "Delete last sentence" can no longer delete a whole answer that has no full stop yet.
* In English papers, marks that a browser adds by itself are dropped, names can be spelled with a capital letter, an edit by voice leaves the rest of the answer alone, and words moved by cut and paste do not count as typed.
* A key pressed too early is answered with "One moment", instead of losing the words without a message.

**Written and MCQ versions, and a mode for English papers**
* The first page asks for the kind of exam, and each version has its own link.
* A new MCQ version with a sample paper of 10 questions. It records the answers; marking stays with the exam body.
* A strict mode for language papers, with a sample English paper.
* More spoken marks, which also work with the command key. New commands: "delete last word" (or sentence or paragraph, and in code also line) and "skip this question".
* In normal subjects the recogniser's own punctuation and capitals now stay. A mark the student says replaces the one the software had put there.

**Speech on the device, in English**
* Speech recognition and the read-back voice now run in the browser. The setup page downloads them once and shows how far it is.
* The approved word list tells the recogniser which technical words to expect and how to spell them. For maths, code and commands, a clean-up step undoes what the recogniser adds by itself (commas, capitals, "2x"). In language papers the server does that, so it works for every speech engine. In dictated code it also corrects a few mishearings that cannot be code there, such as "dev f open paren" for "def f open paren"; every line of code is read back, so the student hears the result.
* While speech is still loading, or where it cannot run, the browser's recognition and the device's voice are used, and the exam switches over by itself.
* The app is in English only. Hindi, Kannada and Hinglish are gone, but names and quotes typed in other scripts still count and print correctly.

**Android phones** ([kanikarawat27/assist-zero#4](https://github.com/kanikarawat27/assist-zero/pull/4))
* A bottom touch bar on phones and tablets: Previous, Read, Next, and hold-to-talk Dictate and Command.
* Touch controls in Blindfold mode, since phones have no keyboard shortcuts.
* Hold buttons no longer get cancelled by long-press menus, text selection or scrolling.
* The touch buttons keep their place in Blindfold mode, their labels fit at the largest font size, and the badge that Netlify's free plan adds no longer covers them.
* A two-column question list on small screens.
* The app can be installed to an Android home screen: web app manifest, icon and theme colour.
* New keyboard shortcuts: `Ctrl+Shift+Q` reads the question, and `Ctrl+Shift+Arrow` moves between questions.
* `npm run dev:phone` and `npm run phone:preview` for testing on a real or emulated phone (see [Run it locally](#run-it-locally)).

**Exam-day safety**
* Approvals on the candidate's screen have their own passcode, which does not open the dashboard. Set `APPROVAL_PASSCODE_HASH` as well (see [Passcodes](#passcodes)).
* The approval screen shows the exam time the candidate entered, and the approval signs it.
* Typing around a voice action can no longer erase the spoken words. If typing cannot be saved, dictation, commands and **Submit** say so and wait instead of continuing without it.
* PDFs are made one at a time, so a class downloading together no longer runs the server out of memory.
* Words typed or spoken right up to the end are kept. Before, the last seconds of typing could be lost on a slow network, and so could everything a student was still saying when time ran out.

**Earlier fixes** ([`fd7ae8e`](https://github.com/bhavik-J/assist-zero/commit/fd7ae8e))
* Compensatory time now rounds half up on the server, matching the setup screen. A 50-minute paper at 15 min/hour gets 63 minutes, not 62.
* Voice edits that contain words like "prove", "formula" or "hint" (for example "replace prove with show") are no longer refused and logged as help requests.
* Invigilators can submit an exam whose time is over when the candidate's browser is gone. The signed record and PDFs can then still be produced, and the audit trail records who submitted.

**Audit fixes** ([#3](https://github.com/bhavik-J/assist-zero/pull/3), [#4](https://github.com/bhavik-J/assist-zero/pull/4))
* Typing saves at least every 5 seconds, even when the student never pauses.
* Simultaneous PDF downloads no longer fail.
* Wrong passcodes are counted by address, even behind Render's proxy (`TRUSTED_PROXY_HOPS`, default 1 on Render).
* Dashboard refreshes re-verify only new audit entries, which makes them much faster. **Verify chain integrity** still checks everything.
* The Wispr Flow MCP glossary import now needs a passcode.
* Word counts and integrity checks keep words typed in other scripts whole.
* A blocked microphone no longer causes an unhandled error, and the site has a favicon.

**Reliability** ([#1](https://github.com/bhavik-J/assist-zero/pull/1), [#2](https://github.com/bhavik-J/assist-zero/pull/2))
* The voice Preview and read-back speech work reliably. If the browser's speech gets stuck, the text goes to the screen reader instead, and Preview warns when the browser cannot speak.
* A lost session (server restart, or a different browser) shows a clear explanation.
* The server refuses to start with an external database unless fixed encryption and signing keys are set, so stored answers can never become unreadable.

**Deployment**
* The frontend is also deployed on Netlify ([`frontend/netlify.toml`](frontend/netlify.toml)), with `/api` proxied to the Render backend.

---

## Try the demo

1. Open **https://assist-zero.netlify.app** and choose **Written exam**. The first time, wait until the page says that speech is ready. Then click **Start demo exam**. This uses the simulated profile *Ananya Rao* and the sample GATE Computer Science paper.
2. Check the exam time, enter the [approval passcode](#passcodes) and click **Approve & freeze** to lock the word list.
3. Click **Go to exam console**, then **Start exam**.
4. Hold **Hold to dictate** and speak an answer. On a phone, use the touch bar at the bottom of the screen.
5. Hold **Hold for command** and try "go to question 2", "read my answer" or "replace *a word* with *another word*".
6. To see a refusal, ask "what is the answer to question 2".
7. In another browser, open **/invigilator** and sign in with the dashboard passcode to watch the live feed. Click **Verify chain integrity**.
8. Back on the exam, click **Submit exam**, then download the answer script and audit certificate.

**English paper:** choose **Written exam**, then **Start English demo**. Say "capital letter the dog was next to the gate full stop", then "spell H for hat, O for orange, M for mango, E for egg". **MCQ:** choose **MCQ exam**, then **Start demo exam**. Say "option B", "read the options" or "next question".

---

## Passcodes

There are two, because the candidate's browser can read anything typed on the candidate's screen:

| Passcode | Typed on | What it opens | Setting |
| :--- | :--- | :--- | :--- |
| **Dashboard** (labelled "Invigilator passcode") | `/invigilator`, on the invigilator's own device | Every exam on the dashboard | `INVIGILATOR_PASSCODE_HASH` |
| **Approval** | The candidate's screen, before the exam | Approves the word list and exam time, and unlocks the Wispr Flow glossary import. Nothing else | `APPROVAL_PASSCODE_HASH` |

Never type the dashboard passcode on a candidate's screen. Change the approval passcode between sittings, because a candidate who has seen it could approve a later exam. Five wrong approval codes lock that exam for 15 minutes, and the others go on. An address is locked after 50 wrong codes, counted separately for approvals and for the dashboard, because a whole exam room can share one address.

* **Not configured (development and the demo):** the backend makes up a random passcode for each empty setting at every start and prints it in its log. On Render, open the backend service's **Logs** and search for `this run only`. Both change every time the backend restarts.
* **Your own passcodes:** choose two different ones and store only their scrypt hashes.

  ```bash
  cd backend && uv run python -m app.security hash 'your-passcode'
  ```

  Run it once for each, and put the printed `scrypt$…` values in the two settings. The backend refuses to start if both hold the same value. If they are hashes of the same word, the dashboard refuses that word until you set a new dashboard passcode.

---

## Run it locally

Requirements: Python 3.12+ with [uv](https://docs.astral.sh/uv/), and Node.js 22.

```bash
# Backend: http://localhost:8000 (API docs at /docs)
cd backend
uv sync
uv run playwright install chromium   # needed only for the PDFs
uv run uvicorn app.main:app --reload
```

```bash
# Frontend: http://localhost:5173 (proxies /api to the backend)
cd frontend
npm install
npm run dev
```

**On a phone:**
* Run `npm run dev:phone` and open `https://<your computer's IP>:5174` on an Android phone on the same Wi-Fi.
* It is served over HTTPS because Chrome only allows the microphone on secure pages, and the sign-in cookies are Secure. Accept the warning for the self-signed development certificate.
* To see the app in an emulated Android phone window on your laptop instead, keep `dev:phone` running and run `npm run phone:preview`.

With no configuration, the backend uses SQLite (`backend/assist_zero.db`), generates development keys in `backend/.keys/`, and prints two development [passcodes](#passcodes). Copy [`.env.example`](.env.example) to `.env` in the repo root to change anything.

---

## Configuration

| Variable | What it is for | When empty |
| :--- | :--- | :--- |
| `DATABASE_URL` | Postgres for persistent exams | SQLite; on Render it is wiped at every restart |
| `AUDIT_SIGNING_KEY`, `AUDIT_ENCRYPTION_KEY` | Fixed Ed25519 signing key and AES-256-GCM key (base64, 32 bytes). **Required with `DATABASE_URL`** | Development keys in `backend/.keys/` |
| `INVIGILATOR_PASSCODE_HASH` | Your own dashboard passcode | A random passcode at every start |
| `APPROVAL_PASSCODE_HASH` | Your own approval passcode, typed on candidates' screens. Must be a different one | A random passcode at every start |
| `PAPERS_DIR` | Private folder with the [real exam papers](#real-exam-papers) | Only the sample papers |
| `TRUSTED_PROXY_HOPS` | Proxies in front of the backend, so wrong passcodes are counted by address | 1 on Render, 0 elsewhere |
| `ANTHROPIC_API_KEY` | Claude, for commands that the fixed rules do not understand | Fixed rules only |
| `WISPR_API_KEY` | Wispr Flow speech, used only where recognition cannot run on the device, and never in language papers | The browser's own recognition |
| `PDF_CHROMIUM_PATH` | Your own Chromium for PDFs | Playwright's Chromium |

To generate a key, run this once for each of the two keys:

```bash
python -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"
```

Every other setting is described in [`.env.example`](.env.example).

### Real exam papers

**Never put a real paper into this repository.** It is public, so anybody could read the paper before the exam. Put it into a private folder on the server and set `PAPERS_DIR` to that folder:

* **On Render:** open the backend service, choose **Environment**, add each paper under **Secret Files**, and set `PAPERS_DIR` to `/etc/secrets`.
* **On your own computer:** a folder `papers/` in the project works too, because git ignores it. Set `PAPERS_DIR` to its full path.

A paper is a JSON file like the samples in [`backend/data/`](backend/data):

* `exam_id` must be different for every paper. Questions are numbered 1, 2, 3 and have the ids `Q1`, `Q2`, `Q3`.
* `"kind": "mcq"` puts it in the MCQ version, and `"language_paper": true` turns on the strict mode. `syllabus_terms` is the word list, and papers without one skip that step. A language paper cannot have one, because it would help with the spelling.
* Leave the right answers out. The student's browser gets the questions as they are, so unknown fields are refused.

The server reads the papers when it starts. If one has a mistake, it does not start, and its log names the file and the mistake. Keep a file as long as you need its exams, because the dashboard cannot show them without it.

---

## Speech: what to expect

* **Accuracy.** In a test with 294 computer-voice recordings of exam phrases, 77% came out exactly as if typed: maths 83%, commands 84%, essay sentences 71% and code 68%. Most misses are a single wrong word, such as "weight" for "wait". It has not been tested with real students yet, so try it with your own voice first.
* **Marks, options and spelling.** In smaller tests of the same kind, 52 of 54 recordings had every spoken mark right, and all 12 of "option A" to "option D" were right. Spelled words were right in 65 of 68 with a word for each letter ("H for hat"), but in only 18 of 24 with single letters.
* **Recognition can change grammar.** It is trained on correct English: of 30 recordings with a mistake in the sentence, it changed 12 ("I has finished" became "I have finished"). This cannot be switched off. In language papers the sentence is therefore read back at once, and the answer script tells the examiner.
* **Predictive text on phones, tablets and Macs.** A web page can only ask the keyboard to stop suggesting words. For language papers, also switch it off in the device's keyboard settings.
* **Speed.** On one processor core, words are in the answer about a second after the key is released, even after 40 seconds of speech.
* **Browsers.** Chrome or Edge, Safari 16.4 or later, Firefox 114 or later. Others use the fallbacks.
* **Downloads.** Hosted sites fetch the speech files from this public repository on GitHub, because 53 MB per new student would soon use up the free plans of Render (5 GB a month) and Netlify. If GitHub cannot be reached, the site's own copy is used. A local copy of the project always uses its own files.
* **Licences.** The files and their licences are listed in [`frontend/public/speech/LICENSES.md`](frontend/public/speech/LICENSES.md). The voice needs eSpeak NG, which is GPL-3.0.

---

## Testing

```bash
cd backend && uv run pytest -q                                 # API, ledger, grammars, policy, PDFs
cd frontend && npm test && npm run typecheck && npm run lint   # unit tests, types, lint
cd frontend && npm run e2e                                     # Playwright end-to-end in Chromium
```

The end-to-end suite starts its own backend, a mock Wispr Flow server and Vite. `local-speech.spec.ts` uses the real on-device recogniser and voice, with a recording as the microphone.

---

## Deployment

### Backend: Render (Docker web service)
* **Root directory:** `backend`.
* **Runtime:** Docker. `backend/Dockerfile` includes Playwright Chromium and the Noto fonts.
* **Environment:**
  * For real use, set `DATABASE_URL` (Postgres), `AUDIT_ENCRYPTION_KEY`, `AUDIT_SIGNING_KEY`, `INVIGILATOR_PASSCODE_HASH` and `APPROVAL_PASSCODE_HASH`. Without a database, every restart deletes all exams.
  * For real use, also choose a plan with at least 1 GB of memory. Making a PDF takes the server to about 500 MB, and the free plan has only 512 MB.
  * Add `ANTHROPIC_API_KEY` and `WISPR_API_KEY` as needed, and [real exam papers](#real-exam-papers) as Secret Files.

### Frontend: Netlify
[`frontend/netlify.toml`](frontend/netlify.toml) sets up the build (`npm run build`, publishing `dist`). It also proxies `/api/*` to the Render backend, which keeps sign-in cookies first-party, and serves `index.html` for every app route. Connect the repo with base directory `frontend`.

Netlify adds a proxy in front of Render's. After one passcode attempt through Netlify, read the backend log's `X-Forwarded-For` line. If it lists one more address than before, raise `TRUSTED_PROXY_HOPS` by one.

### Frontend: Render static site (alternative)
* **Root directory:** `frontend`. **Build command:** `npm install && npm run build`. **Publish directory:** `dist`.
* **Rewrites**, in this exact order:

| Order | Source | Destination | Action |
| :---: | :--- | :--- | :--- |
| **1** | `/api/*` | `https://assist-zero.onrender.com/api/*` | `Rewrite` |
| **2** | `/*` | `/index.html` | `Rewrite` |

---

## Verify an exam independently

The audit certificate PDF lists the session, the final root hash and the public key. Anyone can re-check the exam without access to the answers:

1. On the invigilator dashboard, open the exam and choose **Download signed audit log**. The student's result page offers it too, until it closes.
2. Run the verifier with the public key printed on the certificate, so you don't have to trust the key inside the bundle:

```bash
pip install cryptography
python verify_audit.py audit-log-<session>.json --public-key <key from the certificate>
```

Any edited, deleted or reordered entry makes the check fail. The log holds a fingerprint of each answer, not the answer itself. **Verify chain integrity** on the dashboard also compares the stored answers with these fingerprints.

---

## Project structure

```text
assist-zero/
├── backend/
│   ├── app/              # FastAPI app: routes, executor, policy guard, router, grammars, audit ledger, PDFs
│   ├── data/             # Sample papers (GATE CS written and MCQ, English) and simulated candidate profiles
│   ├── migrations/       # Alembic migrations
│   ├── tests/            # pytest suite, plus the mock Wispr Flow server used end to end
│   ├── Dockerfile        # Production image: Python 3.12, Playwright Chromium, Noto fonts
│   └── pyproject.toml    # uv dependencies
├── frontend/
│   ├── src/              # React pages: start, setup, approval, exam console, invigilator dashboard
│   ├── e2e/              # Playwright end-to-end tests
│   ├── public/           # Web app manifest and icon (installable on Android)
│   ├── public/speech/    # On-device speech: recogniser, model and voice, with their licences
│   ├── scripts/          # Phone preview window (npm run phone:preview)
│   └── netlify.toml      # Netlify build, /api proxy and app-route fallback
├── audit/                # Audit report, demo script, judge prep and deployment notes
├── THREAT_MODEL.md       # What is protected, how, and the known limits
├── verify_audit.py       # Standalone audit-chain verifier (needs only `cryptography`)
└── .env.example          # Every setting, with defaults and how to generate keys
```
