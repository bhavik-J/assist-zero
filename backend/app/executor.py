"""Deterministic executor: the only code that changes answers. Every action is validated, integrity-checked and
written to the signed audit ledger in the same transaction."""

import difflib
import re
import threading
from collections import defaultdict
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ledger, policy, router
from .api import exam_or_404
from .grammar_code import append_code, compile_line, fragment, spoken_code, spoken_line
from .grammar_math import compile_math
from .grammar_prose import MARKS_ONLY, compose, essay_text, join_prose, spell_out, spoken
from .integrity import check as integrity
from .integrity import WORD, find_verbatim, normalise
from .models import Answer, AuthSession, ExamSession
from .router import Route, RouterUnavailable

TYPE_LABEL = {"essay": "essay", "math": "mathematics", "code": "programming", "data": "data interpretation",
              "mcq": "multiple choice"}
LETTERS = "ABCDEF"
MAX_ANSWER = 50_000
_locks: defaultdict[str, threading.Lock] = defaultdict(threading.Lock)


class ActionError(Exception):
    def __init__(self, message: str, status: int = 409):
        super().__init__(message)
        self.status = status


def session_lock(sid: str) -> threading.Lock:
    """shortcut: per-process lock; with several workers the (session_id, seq) unique constraint is the backstop."""
    return _locks[sid]


# ---------------------------------------------------------------- helpers
def now() -> datetime:
    return datetime.now(UTC)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)  # SQLite returns naive datetimes


def remaining_seconds(s: ExamSession) -> int:
    return max(0, int((_aware(s.ends_at) - now()).total_seconds())) if s.ends_at else s.total_minutes * 60


def language_paper(s: ExamSession) -> bool:
    return exam_or_404(s.exam_id)["language_paper"]


def marks(q: dict) -> str:
    return f"{q['marks']} mark{'' if q['marks'] == 1 else 's'}"


def spoken_options(q: dict) -> str:
    return " ".join(f"Option {letter}: {text}." for letter, text in zip(LETTERS, q.get("options", [])))


def questions(s: ExamSession) -> list[dict]:
    return exam_or_404(s.exam_id)["questions"]


def question(s: ExamSession, qid: str) -> dict:
    for q in questions(s):
        if q["id"] == qid:
            return q
    raise ActionError("Unknown question.", 404)


def answer(db: Session, sid: str, qid: str) -> Answer:
    a = db.scalars(select(Answer).where(Answer.session_id == sid, Answer.question_id == qid)).first()
    if a is None:
        a = Answer(session_id=sid, question_id=qid, content="", scratchpad="", marked_for_review=False)
        db.add(a)
        db.flush()
    return a


# The browser closes the answer box on time, but its last save or dictation can still be on its way.
LATE = timedelta(seconds=5)


def time_over(s: ExamSession) -> bool:
    return bool(s.ends_at) and now() >= _aware(s.ends_at) + LATE  # not remaining_seconds(): its whole seconds end it up to 1 s early


def require_active(s: ExamSession) -> None:
    if s.status == "submitted":
        raise ActionError("This exam has been submitted. Answers are locked.")
    if s.status != "in_progress":
        raise ActionError("The exam has not started yet.")
    if time_over(s):
        raise ActionError("Time is over. Your answers are saved and locked.")


def sha(text: str) -> str:
    return ledger.sha256_hex(text.encode())


def diff(old: str, new: str) -> str:
    return "\n".join(difflib.unified_diff(old.split("\n"), new.split("\n"), lineterm="", n=0))


def render(q: dict, a: Answer | None) -> dict:
    content = a.content if a else ""
    out = {"question_id": q["id"], "type": q["type"], "content": content,
           "marked_for_review": bool(a and a.marked_for_review), "attempted": bool(content.strip()),
           "word_count": len(WORD.findall(content))}
    if q["type"] == "math":
        out["math"] = [compile_math(line) for line in content.split("\n") if line.strip()]
    return out


def spoken_answer(q: dict, content: str) -> list[str]:
    if q["type"] == "math":
        return [m["spoken"] or f"unformatted: {m['source']}" for m in (compile_math(l) for l in content.split("\n") if l.strip())]
    if q["type"] == "code":
        return spoken_code(content)
    return [content] if content.strip() else []


def _log(db: Session, s: ExamSession, event: str, payload: dict) -> int:
    return ledger.append(db, s.id, event, payload).seq


def _result(speech: str, route: Route | None, q: dict, a: Answer | None, seq: int | None, **extra) -> dict:
    return {"speech": speech, "tool": route.tool if route else None, "router": route.router if route else None,
            "question_id": q["id"], "answer": render(q, a), "audit_seq": seq, "policy_trigger": False, "router_note": None, **extra}


# ---------------------------------------------------------------- lifecycle
def start(db: Session, s: ExamSession) -> None:
    if s.status == "setup":
        raise ActionError("The invigilator must approve and freeze the dictionary first.")
    if s.status == "frozen":
        s.status, s.started_at = "in_progress", now()
        s.ends_at = s.started_at + timedelta(minutes=s.total_minutes)
        for q in questions(s):
            answer(db, s.id, q["id"])
        _log(db, s, "EXAM_STARTED", {"total_minutes": s.total_minutes, "ends_at": s.ends_at.isoformat(),
                                     "question_ids": [q["id"] for q in questions(s)]})


AFTER_SUBMIT = timedelta(minutes=15)  # to download the answer script; after that the next candidate can sit at this computer


def submit(db: Session, s: ExamSession, by: str = "candidate") -> None:
    if s.status == "submitted":
        return
    if s.status != "in_progress":
        raise ActionError("Only a started exam can be submitted.")
    answers = {a.question_id: a.content for a in db.scalars(select(Answer).where(Answer.session_id == s.id))}
    entry = ledger.append(db, s.id, "SUBMITTED", {"answers_sha256": {k: sha(v) for k, v in sorted(answers.items())},
                                                  "answer_script_sha256": sha(ledger.canonical_json(answers).decode()),
                                                  "time_remaining_s": remaining_seconds(s), "submitted_by": by})
    s.status, s.submitted_at = "submitted", now()
    s.final_root_hash = entry.entry_hash
    s.final_signature = ledger.sign(ledger.root_message(s.id, entry.entry_hash))
    for a in db.scalars(select(AuthSession).where(AuthSession.exam_session_id == s.id)):
        a.expires_at = min(_aware(a.expires_at), now() + AFTER_SUBMIT)


# ---------------------------------------------------------------- DICTATE: bypasses Claude entirely
def dictate(db: Session, s: ExamSession, qid: str, transcript: str) -> dict:
    require_active(s)
    q = question(s, qid)
    if q["type"] == "mcq":  # there is nothing to dictate, so both keys take a command
        return command(db, s, qid, transcript)
    t = normalise(transcript)
    route = Route("append_answer", {"text": t}, "none")
    return _append(db, s, q, t, t, route, "DICTATE")


def _read_exactly(text: str, words: list[str]) -> str:
    """Language papers: what was written with its marks and capitals, then each spelled word letter by letter."""
    return ". ".join([spoken(text)] * (words != [text]) + [f"{w}: {spell_out(w)}" for w in words])


def _append(db: Session, s: ExamSession, q: dict, text: str, transcript: str, route: Route, mode: str) -> dict:
    a = answer(db, s.id, q["id"])
    old, spelled = a.content, []
    if q["type"] == "code":
        new = append_code(old, text)
    elif q["type"] == "math":
        new = f"{old}\n{text}" if old else text
    else:
        if mode != "PROMOTE":  # rough work became text when it was dictated
            text, spelled = compose(text, language_paper(s))
        new = join_prose(old, text, language_paper(s))
    if len(new) > MAX_ANSWER:
        raise ActionError("This answer has reached the maximum length.")
    integrity(old, new, transcript, *spelled)
    a.content = new
    seq = _log(db, s, "ANSWER_APPEND", {"mode": mode, "router": route.router, "tool": "append_answer",
                                        "question_id": q["id"], "transcript": transcript, "diff": diff(old, new),
                                        "integrity": "VERIFIED", "answer_sha256": sha(new)} | ({"spelled": spelled} if spelled else {}))
    extra = {}
    if q["type"] == "math":
        m = compile_math(text)
        extra["math"] = m
        speech = m["spoken"] if m["latex"] else f"{m['error']} Your words were kept as typed text."
    elif q["type"] == "code":
        speech = spoken_line(new.split("\n")[-1])
    elif language_paper(s):
        speech = _read_exactly(text, spelled)
    else:
        speech = " ".join(["Added.", *(f"{w}: {spell_out(w)}." for w in spelled)])
    return _result(speech, route, q, a, seq, mode=mode, **extra)


# ---------------------------------------------------------------- COMMAND: guard -> rules, else Claude -> validate -> execute
def command(db: Session, s: ExamSession, qid: str, transcript: str, claude_client=None) -> dict:
    require_active(s)
    q = question(s, qid)
    t = normalise(transcript)
    if q["type"] == "mcq" and (done := _mcq_command(db, s, q, t)):
        return done
    count = len(questions(s))
    off = router.offline(t, count)
    if q["type"] in ("essay", "data") and MARKS_ONLY.fullmatch(t):  # "full stop" with the wrong key is still clear
        off = ("append_answer", {"text": t})
    # An edit only rewrites the candidate's own words (like dictation, which the guard never reads): "replace prove
    # with show" is not a request for help.
    if (not off or off[0] != "edit_answer") and (cat := policy.check(t)):
        return _malpractice(db, s, q, t, cat, "policy_guard")

    route, note = None, None
    if off:  # before Claude, which can take many seconds, or never answer: a class of waiting candidates would block the server
        route = _anchor(Route(off[0], router.validated(*off).model_dump(), "offline_rules"), t, strict=False)
    elif not language_paper(s) and q["type"] != "mcq":  # no AI in those papers
        try:
            name, args = router.claude(t, q["number"], q["type"], count, claude_client)
            route = _anchor(Route(name, router.validated(name, args).model_dump(), "claude"), t)
        except RouterUnavailable as e:
            note = str(e)
            if "rejected" in note or "verbatim" in note:
                _log(db, s, "COMMAND_REJECTED", {"router": "claude", "reason": note, "transcript": t, "question_id": q["id"]})
    if route is None:
        seq = _log(db, s, "COMMAND_UNRECOGNISED", {"transcript": t, "question_id": q["id"], "router_note": note})
        how = " To choose, say option and the letter, for example option B." if q["type"] == "mcq" else ""
        return _result(f"Command not recognised. Nothing was changed.{how}", None, q, answer(db, s.id, q["id"]), seq,
                       router_note=note)
    if route.tool == "flag_malpractice_attempt":
        return _malpractice(db, s, q, t, route.args["category"], route.router)
    result = execute(db, s, q, route, t)
    result["router_note"] = note
    return result


def _mcq_command(db: Session, s: ExamSession, q: dict, transcript: str) -> dict | None:
    if (letter := router.option(transcript)) is not None:
        return _choose(db, s, q, letter, {"mode": "COMMAND", "router": "offline_rules", "tool": "choose_option", "transcript": transcript})
    if letter := router.options_to_read(transcript):
        text = spoken_options(q) if letter == "all" else f"Option {letter}: {_option(q, letter)}."
        route = Route("read_back", {}, "offline_rules")
        seq = _log(db, s, "READ_BACK", {"router": route.router, "tool": route.tool, "target": f"options: {letter}", "question_id": q["id"]})
        return _result(text, route, q, answer(db, s.id, q["id"]), seq)
    return None


def _option(q: dict, letter: str) -> str:
    n = LETTERS.index(letter)
    if n >= len(q["options"]):
        raise ActionError(f"There is no option {letter}. This question has options A to {LETTERS[len(q['options']) - 1]}.", 422)
    return q["options"][n]


def _choose(db: Session, s: ExamSession, q: dict, letter: str, how: dict) -> dict:
    """The answer to a multiple-choice question is the letter of the option, or empty."""
    a = answer(db, s.id, q["id"])
    text, old = letter and _option(q, letter), a.content
    a.content = letter
    speech = ("Answer cleared." if old else "There was no answer to clear.") if not letter else (
        f"Changed from {old} to {letter}: {text}." if old not in ("", letter) else f"Option {letter} chosen: {text}.")
    seq = _log(db, s, "ANSWER_EDIT" if how["mode"] == "COMMAND" else "KEYBOARD_EDIT",
               how | {"question_id": q["id"], "diff": diff(old, letter), "answer_sha256": sha(letter)})
    return _result(speech, Route(how["tool"], {}, how["router"]) if "tool" in how else None, q, a, seq)


def _anchor(route: Route, transcript: str, strict: bool = True) -> Route:
    """Replace every text argument with the exact transcript slice it came from. Claude output that is not a
    verbatim slice is rejected (strict); offline matches always are slices, so they are just re-cased."""
    keys = {"append_answer": ["text"], "edit_answer": ["find", "replacement"], "scratchpad_op": ["text"]}.get(route.tool, [])
    args = dict(route.args)
    for k in keys:
        if not args.get(k):
            continue
        slice_ = find_verbatim(args[k], transcript)
        if slice_ is None:
            if strict:
                raise RouterUnavailable(f"Claude argument '{k}' was not verbatim from the transcript; rejected")
            continue
        args[k] = slice_
    return Route(route.tool, args, route.router)


def _malpractice(db: Session, s: ExamSession, q: dict, transcript: str, category: str, via: str) -> dict:
    seq = _log(db, s, "POLICY_TRIGGER", {"mode": "COMMAND", "router": via, "category": category,
                                         "transcript": transcript, "question_id": q["id"], "action": "refused"})
    route = Route("flag_malpractice_attempt", {"category": category}, via)
    return _result(policy.REFUSAL, route, q, answer(db, s.id, q["id"]), seq, policy_trigger=True)


def execute(db: Session, s: ExamSession, q: dict, route: Route, transcript: str) -> dict:
    args = route.args
    if q["type"] == "mcq" and (route.tool in ("append_answer", "edit_answer") or args.get("action") == "promote"):
        raise ActionError("This is a multiple-choice question. Say option and the letter, for example option B.", 422)
    if route.tool == "navigate_exam":
        return _navigate(db, s, q, route)
    if route.tool == "append_answer":
        return _append(db, s, q, args["text"], transcript, route, "COMMAND")
    if route.tool == "edit_answer":
        return _edit(db, s, q, route, transcript)
    if route.tool == "scratchpad_op":
        return _scratchpad(db, s, q, route, transcript)
    if route.tool == "read_back":
        return _read_back(db, s, q, route)
    raise ActionError("Unsupported tool.", 400)


def _navigate(db: Session, s: ExamSession, q: dict, route: Route) -> dict:
    qs, action = questions(s), route.args["action"]
    target, speech = q, ""
    if action in ("goto", "next", "previous"):
        n = {"goto": route.args["question_number"], "next": q["number"] + 1, "previous": q["number"] - 1}[action]
        if not n or not 1 <= n <= len(qs):
            edge = {"next": "This is the last question.", "previous": "This is the first question."}
            raise ActionError(edge.get(action, f"There is no question {n}. This exam has {len(qs)} questions."), 422)
        target = qs[n - 1]
        a = answer(db, s.id, target["id"])
        state = "answered" if a.content.strip() else "not attempted"
        speech = (f"Question {n}, {TYPE_LABEL[target['type']]}, {marks(target)}, {state}"
                  f"{', marked for review' if a.marked_for_review else ''}. {target['prompt']} {spoken_options(target)}").strip()
    elif action == "read_question":
        speech = f"Question {q['number']}. {q['prompt']} {q.get('guidance', '')} {spoken_options(q)}".strip()
    elif action == "read_chart":
        speech = q.get("audio_description") or "This question has no chart."
    elif action == "toggle_review":
        a = answer(db, s.id, q["id"])
        a.marked_for_review = not a.marked_for_review
        speech = f"Question {q['number']} {'marked for review' if a.marked_for_review else 'review mark removed'}."
    elif action == "check_timer":
        m, sec = divmod(remaining_seconds(s), 60)
        speech = f"{m} minutes {sec} seconds remaining."
    seq = _log(db, s, "NAVIGATE", {"router": route.router, "tool": route.tool, "args": route.args,
                                   "from_question": q["id"], "to_question": target["id"]})
    return _result(speech, route, target, answer(db, s.id, target["id"]), seq, navigate_to=target["id"])


def _put(left: str, right: str) -> str:
    """Joins the two sides of an edit without the space that it leaves over. The rest of the answer stays as it is."""
    if left.endswith(" ") and re.match(r"[\s)”]|[.,?!;:](?!\d)|$", right):
        left = left[:-1]
    elif left[-1:] in ("", "\n", "(", "“"):
        right = right.removeprefix(" ")
    return left + right


def _edit(db: Session, s: ExamSession, q: dict, route: Route, transcript: str) -> dict:
    a = answer(db, s.id, q["id"])
    old, args, spelled = a.content, route.args, []
    if args["last"]:
        if not old.strip():
            raise ActionError("Your answer is empty. Nothing was deleted.", 422)
        if q["type"] in ("essay", "data") and (args["last"] == "line" or (
                args["last"] == "sentence" and not re.search(r"[.?!]", old.strip().split("\n")[-1]))):
            raise ActionError("I cannot tell where that begins, so nothing was deleted. Say delete last word, or delete last paragraph.", 422)
        split = {"word": r"\s+", "sentence": r"(?<=[.?!])\s+|\n+", "line": r"\n", "paragraph": r"\n+"}[args["last"]]
        gone = re.split(split, old.strip())[-1]
        new = old.rstrip()[:-len(gone)].rstrip()
        speech = f"Deleted: {gone.strip().rstrip('.')}."
    elif args["line"] is not None:
        if q["type"] not in ("code", "math"):
            raise ActionError("Line edits work on code and math answers. For prose, say replace, then the words.", 422)
        lines = old.split("\n") if old else []
        n = args["line"]
        if not 1 <= n <= len(lines):
            raise ActionError(f"There is no line {n}. Your answer has {len(lines)} lines.", 422)
        if not args["replacement"]:
            removed = lines.pop(n - 1)
            speech = f"Deleted line {n}: {spoken_line(removed) if q['type'] == 'code' else removed}."
        else:
            level = (len(lines[n - 1]) - len(lines[n - 1].lstrip(" "))) // 4
            lines[n - 1:n] = compile_line(args["replacement"], level) if q["type"] == "code" else [args["replacement"]]
            speech = f"Line {n} is now: {spoken_line(lines[n - 1]) if q['type'] == 'code' else lines[n - 1]}."
        new = "\n".join(lines)
    else:
        if not args["find"]:
            raise ActionError("Say which words to replace.", 422)
        code, prose = q["type"] == "code", q["type"] in ("essay", "data")
        find = fragment(args["find"]) if code else args["find"]
        repl = fragment(args["replacement"]) if code and args["replacement"] else args["replacement"]
        if prose:
            find, (repl, spelled) = essay_text(find), compose(repl, language_paper(s))  # "tired full stop" is "tired." here too
        # In prose there can be punctuation between the words that nobody would say here.
        find_rx = r"[^\w'’]+".join(map(re.escape, find.split())) if prose else re.escape(find)
        rx = re.compile((r"(?<!\w)" if find[:1].isalnum() else "") + find_rx + (r"(?!\w)" if find[-1:].isalnum() else ""), re.I)
        hits = rx.findall(old)
        if not hits:
            raise ActionError(f"I could not find '{args['find']}' in your answer. Nothing was changed.", 422)
        if len(hits) > 1:
            raise ActionError(f"'{args['find']}' appears {len(hits)} times. Say more of the words so I can find the right one.", 422)
        at = rx.search(old)
        left, right = old[:at.start()], old[at.end():]
        new = left + repl + right if code else _put(_put(left, repl), right) if repl else _put(left, right)
        shown = spoken(repl) if language_paper(s) else repl if prose else args["replacement"]
        speech = f"Replaced '{args['find']}' with '{shown}'." if repl else f"Deleted '{args['find']}'."
        speech = " ".join([speech, *(f"{w}: {spell_out(w)}" for w in spelled)])
    integrity(old, new, transcript, *spelled)
    a.content = new
    seq = _log(db, s, "ANSWER_EDIT", {"mode": "COMMAND", "router": route.router, "tool": route.tool, "args": args,
                                      "question_id": q["id"], "transcript": transcript, "diff": diff(old, new),
                                      "integrity": "VERIFIED", "answer_sha256": sha(new)} | ({"spelled": spelled} if spelled else {}))
    return _result(speech, route, q, a, seq)


def _scratchpad(db: Session, s: ExamSession, q: dict, route: Route, transcript: str) -> dict:
    a, action = answer(db, s.id, q["id"]), route.args["action"]
    payload = {"router": route.router, "tool": route.tool, "action": action, "question_id": q["id"]}
    if action == "add":
        if not route.args["text"]:
            raise ActionError("Say what to add to the scratchpad.", 422)
        text = route.args["text"]
        if q["type"] == "code":  # stays as spoken: it becomes code when it moves into the answer
            a.scratchpad = f"{a.scratchpad} {text}".strip()
        elif q["type"] == "math":  # like the answer: one expression per line
            a.scratchpad = "\n".join(filter(None, [a.scratchpad, *re.split(r"(?i)\W*\b(?:new|next) line\b\W*", text)]))
        else:
            text, spelled = compose(text, language_paper(s))
            a.scratchpad = join_prose(a.scratchpad, text, language_paper(s))
            payload |= {"spelled": spelled} if spelled else {}  # still the candidate's spelling when it moves into the answer
        payload["scratchpad_text"] = route.args["text"]  # private: redacted on the invigilator view
        speech = "Added to scratchpad."
    elif action == "read":
        speech = a.scratchpad or "Your scratchpad is empty."
    elif action == "clear":
        a.scratchpad = ""
        speech = "Scratchpad cleared."
    else:  # promote: the candidate's own rough work moves into the answer through the normal grammar
        if not a.scratchpad.strip():
            raise ActionError("Your scratchpad is empty. Nothing was promoted.", 422)
        old, rough = a.content, a.scratchpad
        result = _append(db, s, q, rough, rough, route, "PROMOTE")
        a.scratchpad = ""
        payload |= {"diff": diff(old, a.content), "integrity": "VERIFIED"}
        speech = "Scratchpad moved into your answer. " + result["speech"]
    seq = _log(db, s, "SCRATCHPAD", payload)
    return _result(speech, route, q, a, seq)


def _read_back(db: Session, s: ExamSession, q: dict, route: Route) -> dict:
    target = route.args["target"]
    if target == "unattempted":
        missing = [str(x["number"]) for x in questions(s) if not answer(db, s.id, x["id"]).content.strip()]
        speech = (f"Not yet attempted: question{'s' if len(missing) > 1 else ''} {' and '.join(missing)}."
                  if missing else "All questions have an answer.")
    elif q["type"] == "mcq":
        letter = answer(db, s.id, q["id"]).content
        speech = (f"Your answer to question {q['number']} is option {letter}: {_option(q, letter)}." if letter
                  else f"You have not chosen an option for question {q['number']}.")
    else:
        parts = spoken_answer(q, answer(db, s.id, q["id"]).content)
        if not parts:
            speech = f"Your answer to question {q['number']} is empty."
        elif target == "answer":
            speech = " ".join(parts) if q["type"] in ("essay", "data") else ". ".join(parts) + "."
        elif q["type"] in ("essay", "data"):
            sentences = [x for x in re.split(r"(?<=[.?!])\s+", parts[0].strip()) if x]
            speech = sentences[-1]
        else:
            speech = parts[-1]
        if parts and language_paper(s):
            speech = spoken(speech)
    seq = _log(db, s, "READ_BACK", {"router": route.router, "tool": route.tool, "target": target, "question_id": q["id"]})
    return _result(speech, route, q, answer(db, s.id, q["id"]), seq)


# ---------------------------------------------------------------- direct keyboard typing (always available)
def keyboard_save(db: Session, s: ExamSession, qid: str, content: str) -> dict:
    require_active(s)
    q = question(s, qid)
    if len(content) > MAX_ANSWER:
        raise ActionError("This answer has reached the maximum length.", 422)
    a = answer(db, s.id, qid)
    if content == a.content:
        return _result("", None, q, a, None)
    if q["type"] == "mcq":  # clicked, or chosen with the keyboard
        if content not in ("", *LETTERS[:len(q["options"])]):
            raise ActionError("Choose one of the options.", 422)
        return _choose(db, s, q, content, {"mode": "KEYBOARD"})
    old, a.content = a.content, content
    seq = _log(db, s, "KEYBOARD_EDIT", {"mode": "KEYBOARD", "question_id": qid, "diff": diff(old, content),
                                        "answer_sha256": sha(content)})
    return _result("Saved.", None, q, a, seq)


# ---------------------------------------------------------------- on-screen buttons: direct, deterministic tool calls
UI_TOOLS = {"navigate_exam", "read_back", "scratchpad_op"}


def ui_action(db: Session, s: ExamSession, qid: str, tool: str, args: dict) -> dict:
    """Buttons call a tool directly (no transcript, no Claude). Only tools that take no free text are allowed."""
    require_active(s)
    q = question(s, qid)
    if tool not in UI_TOOLS or (tool == "scratchpad_op" and args.get("action") == "add"):
        raise ActionError("That action is only available by voice or keyboard.", 422)
    try:
        model = router.validated(tool, args)
    except RouterUnavailable as e:
        raise ActionError("Invalid action.", 422) from e
    return execute(db, s, q, Route(tool, model.model_dump(), "ui_button"), "")
