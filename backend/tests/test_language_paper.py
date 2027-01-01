import pytest

from app import executor, pdf
from app.config import settings
from app.db import SessionLocal
from app.models import ExamSession
from tests.conftest import make_started
from tests.test_auth import invigilator
from tests.test_exam_flow import say
from tests.test_policy_router import FakeClaude

ENGLISH, GATE = "ENGLISH-SAMPLE-2026", "GATE-CS-SAMPLE-2026"


@pytest.fixture
def exam(client):
    return make_started(client, ENGLISH)


def test_the_paper_decides_the_mode(client):
    papers = {e["exam_id"]: (e["kind"], e["language_paper"]) for e in client.get("/api/exams").json()}
    assert papers == {GATE: ("written", False), ENGLISH: ("written", True), "GATE-CS-MCQ-SAMPLE-2026": ("mcq", False)}


def test_a_language_paper_takes_no_word_list(client):
    """The list tells speech recognition what to expect, and so how to spell it."""
    new = lambda exam_id: client.post("/api/sessions", json={"candidate_name": "A", "exam_id": exam_id}).json()["id"]  # noqa: E731
    freeze = lambda sid, terms: client.post(f"/api/sessions/{sid}/dictionary/freeze", json={  # noqa: E731
        "terms": [{"term": t, "source": "invigilator"} for t in terms], "invigilator_passcode": "approve"})
    sid = new(ENGLISH)
    assert client.get(f"/api/sessions/{sid}/dictionary/candidates").json() == []
    assert freeze(sid, ["necessary"]).status_code == 422
    assert freeze(sid, []).status_code == 200
    signed = client.get(f"/api/sessions/{sid}/audit").json()[0]["payload"]
    assert signed["language_paper"] is True and signed["kind"] == "written"
    assert freeze(new(GATE), []).status_code == 422  # a paper with a list still needs one


def test_only_what_was_said_is_written_and_it_is_read_back_exactly(client, exam):
    r = say(client, exam, "dictate", "Q1", "Capital letter ravi went to Delhi comma I think full stop")
    assert r["answer"]["content"] == "Ravi went to delhi, I think."
    assert r["speech"] == "capital Ravi went to delhi, comma, I think, full stop"
    say(client, exam, "dictate", "Q1", "next paragraph")
    assert say(client, exam, "command", "Q1", "read my answer")["speech"].endswith("I think, full stop, new paragraph")
    assert say(client, exam, "command", "Q1", "read my last sentence")["speech"].startswith("capital Ravi")


def test_a_spelled_word_is_read_back_letter_by_letter_and_recorded(client, exam):
    r = say(client, exam, "dictate", "Q1", "it is spell S E P E R A T E")
    assert r["answer"]["content"] == "it is seperate" and r["speech"] == "it is seperate. seperate: S, E, P, E, R, A, T, E"
    assert client.get(f"/api/sessions/{exam}/audit").json()[-1]["payload"]["spelled"] == ["seperate"]
    r = client.post(f"/api/sessions/{exam}/dictate", json={"question_id": "Q1", "transcript": "spell FRI event"})
    assert r.status_code == 422 and "H for hat" in r.json()["detail"]
    r = say(client, exam, "command", "Q1", "delete last word")
    assert r["answer"]["content"] == "it is" and r["speech"] == "Deleted: seperate."
    r = say(client, exam, "command", "Q1", "replace is with spell W A S")
    assert r["answer"]["content"] == "it was" and r["speech"] == "Replaced 'is' with 'was'. was: W, A, S"


def typed(client, sid, qid, text):
    assert client.put(f"/api/sessions/{sid}/answers/{qid}", json={"content": text}).status_code == 200


def test_an_edit_changes_nothing_else_in_a_language_paper(client, exam):
    """Regression: every edit by voice also tidied the candidate's own punctuation in the whole answer."""
    typed(client, exam, "Q1", "He left .  She was tired ,and sad")
    assert say(client, exam, "command", "Q1", "replace sad with happy")["answer"]["content"] == "He left .  She was tired ,and happy"


@pytest.mark.parametrize("old,said,new", [
    ("he was tired, but he walked", "delete tired", "he was, but he walked"), ("he was very tired", "delete very", "he was tired"),
    ("well then he left", "delete well", "then he left"), ("he left early", "delete early", "he left"),
    ("he left and she stayed", "replace and with full stop", "he left. she stayed"),
    ("he left and she stayed", "replace and with new paragraph", "he left\n\nshe stayed"),
])
def test_an_edit_leaves_no_odd_space_behind(client, exam, old, said, new):
    typed(client, exam, "Q1", old)
    assert say(client, exam, "command", "Q1", said)["answer"]["content"] == new


def test_no_ai_and_no_other_help(client, exam, monkeypatch):
    claude = FakeClaude([])
    with SessionLocal() as db:
        executor.command(db, db.get(ExamSession, exam), "Q1", "um next one please", claude)
    assert claude.calls == []
    monkeypatch.setattr(settings, "wispr_api_key", "fl-secret")  # it rewrites what was said
    config = client.get(f"/api/sessions/{exam}/speech/config").json()
    assert config["wispr"] == "NOT_CONFIGURED" and config["terms"] == []
    assert client.post(f"/api/sessions/{exam}/speech/token").status_code == 409


def test_the_answer_sheet_tells_the_students_spelling_from_the_softwares(client, exam):
    say(client, exam, "dictate", "Q1", "the definite answer is spell N E C E S S A R Y")
    client.put(f"/api/sessions/{exam}/answers/Q1", json={"content": "the definite answer is necessary <realy>"})
    with SessionLocal() as db:
        page = pdf.answer_script_html(db, db.get(ExamSession, exam))
    assert "the definite answer is <u>necessary</u> &lt;<u>realy</u>&gt;" in page
    assert "Underlined words" in page and "Language paper" in page


def test_moving_the_softwares_words_does_not_make_them_the_students(client, exam):
    """Regression: cut and paste are edits on the keyboard, so words the software had spelled were underlined as the candidate's."""
    say(client, exam, "dictate", "Q1", "it was necessary")
    say(client, exam, "command", "Q1", "note beautiful")  # "read my scratchpad" shows it on the screen
    typed(client, exam, "Q3", "beautiful")
    typed(client, exam, "Q1", "it was")  # cut
    typed(client, exam, "Q1", "it was necessary indeeed")  # pasted, and a word typed after it
    typed(client, exam, "Q2", "necessary")  # pasted into another answer
    with SessionLocal() as db:
        page = pdf.answer_script_html(db, db.get(ExamSession, exam))
    assert "it was necessary <u>indeeed</u>" in page and "<u>necessary</u>" not in page and "<u>beautiful</u>" not in page


def test_a_word_spelled_in_rough_work_is_still_the_candidates_own_in_the_answer(client, exam):
    """Regression: once the rough work had moved into the answer, the word was not underlined."""
    say(client, exam, "command", "Q1", "note it is spell N E C E S S A R Y")
    say(client, exam, "command", "Q1", "promote my scratchpad")
    typed(client, exam, "Q2", "necessary")  # and so is a copy of it
    with SessionLocal() as db:
        page = pdf.answer_script_html(db, db.get(ExamSession, exam))
    assert "it is <u>necessary</u>" in page and page.count("<u>necessary</u>") == 2
    note = next(e for e in invigilator().get(f"/api/invigilator/sessions/{exam}").json()["events"] if e["payload"].get("action") == "add")
    assert "necessary" not in str(note["payload"])  # rough work stays private


def test_rough_work_moves_into_the_answer_unchanged(client, exam):
    say(client, exam, "command", "Q1", "note capital letter ravi comma his dog full stop")
    assert say(client, exam, "command", "Q1", "promote my scratchpad")["answer"]["content"] == "Ravi, his dog."


def test_normal_subjects_are_helped(client, started):
    r = say(client, started, "dictate", "Q1", "The war ended in 1945, full stop next paragraph, the treaty came later.")
    assert r["answer"]["content"] == "The war ended in 1945.\n\nThe treaty came later." and r["speech"] == "Added."
    r = say(client, started, "dictate", "Q1", "comma but nobody read it.")  # corrects the full stop the software had added
    assert r["answer"]["content"].endswith("The treaty came later, but nobody read it.")
    with SessionLocal() as db:
        page = pdf.answer_script_html(db, db.get(ExamSession, started))
    assert "Underlined words" not in page and "Normal subject" in page


def test_in_a_language_paper_no_mark_is_corrected(client, exam):
    say(client, exam, "dictate", "Q1", "he left full stop")
    assert say(client, exam, "dictate", "Q1", "comma")["answer"]["content"] == "he left.,"


# ---------------------------------------------------------------- commands for both kinds of paper
def test_marks_work_with_the_command_key_too(client, started):
    say(client, started, "dictate", "Q1", "It is a heap")
    assert say(client, started, "command", "Q1", "Full stop. Next paragraph.")["answer"]["content"] == "It is a heap.\n\n"
    assert say(client, started, "command", "Q1", "next question")["navigate_to"] == "Q2"
    for other in ("Q2", "Q3"):  # maths has no commas to say, and in code they would become words
        assert say(client, started, "command", other, "comma")["answer"]["content"] == ""


@pytest.mark.parametrize("said,left", [
    ("delete last word", "First one. Second"), ("delete the last sentence", "First one."),
    ("delete the last paragraph", "First one."), ("delete one", "First. Second bit.")])
def test_deleting_from_the_end(client, started, said, left):
    client.put(f"/api/sessions/{started}/answers/Q1", json={"content": "First one.\n\nSecond bit." if "First one." == left else "First one. Second bit."})
    assert say(client, started, "command", "Q1", said)["answer"]["content"] == left
    client.put(f"/api/sessions/{started}/answers/Q1", json={"content": ""})
    say(client, started, "command", "Q1", "delete last word", status=422)


@pytest.mark.parametrize("said", ["delete last sentence", "remove my last line"])
def test_a_whole_answer_is_not_deleted_by_mistake(client, exam, said):
    """Regression: without a full stop to show where the last sentence begins, the whole answer was deleted."""
    text = "last summer my family went to the hills it was cold"
    say(client, exam, "dictate", "Q1", text)
    assert "nothing was deleted" in say(client, exam, "command", "Q1", said, status=422)["detail"]
    assert say(client, exam, "command", "Q1", "delete last word")["answer"]["content"] == text.removesuffix(" cold")


def test_a_finished_sentence_can_be_deleted_even_if_it_is_the_only_one(client, exam):
    say(client, exam, "dictate", "Q1", "it was cold full stop")
    assert say(client, exam, "command", "Q1", "delete last sentence")["answer"]["content"] == ""


def test_a_new_line_begins_a_new_paragraph(client, exam):
    """Regression: a letter has single line breaks, so "delete last paragraph" deleted all of it."""
    say(client, exam, "dictate", "Q1", "the principal new line city school new line I was ill full stop")
    assert say(client, exam, "command", "Q1", "delete last paragraph")["answer"]["content"] == "the principal\ncity school"


def test_the_last_line_of_code_can_be_deleted(client, started):
    typed(client, started, "Q3", "a = 1\nb = 2\nc = 3\n")
    assert say(client, started, "command", "Q3", "delete last line")["answer"]["content"] == "a = 1\nb = 2"


def test_marks_can_be_named_in_an_edit(client, exam):
    say(client, exam, "dictate", "Q1", "he was tired full stop but he walked")
    assert say(client, exam, "command", "Q1", "replace tired full stop with tired comma")["answer"]["content"] == "he was tired, but he walked"
    assert say(client, exam, "command", "Q1", "delete comma")["answer"]["content"] == "he was tired but he walked"
    say(client, exam, "command", "Q1", "delete the comma", status=422)  # there is none any more


def test_words_are_found_across_punctuation(client, started):
    """Normal subjects get punctuation the student did not say, so they cannot say it when they name the words."""
    say(client, started, "dictate", "Q1", "It needs mutual exclusion, hold and wait.")
    assert say(client, started, "command", "Q1", "replace exclusion hold with rest")["answer"]["content"] == "It needs mutual rest and wait."
