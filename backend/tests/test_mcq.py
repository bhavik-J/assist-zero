import pytest

from app import executor, pdf
from app.db import SessionLocal
from app.models import ExamSession
from tests.conftest import make_started
from tests.test_exam_flow import say
from tests.test_policy_router import FakeClaude

MCQ = "GATE-CS-MCQ-SAMPLE-2026"


@pytest.fixture
def exam(client):
    return make_started(client, MCQ)


def answer(client, sid, qid="Q4"):
    return next(a for a in client.get(f"/api/sessions/{sid}/state").json()["answers"] if a["question_id"] == qid)["content"]


@pytest.mark.parametrize("said", ["Option B.", "option be", "select option b", "mark B", "answer b", "my answer is option b", "I choose b",
                                  "change my answer to option b", "option two", "option 2", "the second option", "option number two",
                                  "Option B for Ball.", "option d for ball", "option bee", "option B for certain", "Option B, for sure."])
def test_an_option_is_chosen_by_voice(client, exam, said):
    r = say(client, exam, "command", "Q4", said)
    assert r["answer"]["content"] == "B" and r["speech"] == "Option B chosen: 62." and r["router"] == "offline_rules"


@pytest.mark.parametrize("said", ["hey", "see you", "be", "not option b", "option b or c", "option", "one two three", "banana"])
def test_anything_else_chooses_nothing(client, exam, said):
    client.post(f"/api/sessions/{exam}/command", json={"question_id": "Q4", "transcript": said})
    assert answer(client, exam) == ""


@pytest.mark.parametrize("heard", ["a", "A...", "eh", "b"])
def test_a_single_letter_chooses_nothing(client, exam, heard):
    """Regression: a hesitating "eh" is heard as "A" and chose option A."""
    r = say(client, exam, "command", "Q4", heard)
    assert r["answer"]["content"] == "" and r["speech"].endswith("To choose, say option and the letter, for example option B.")


def test_both_keys_take_the_choice(client, exam):
    assert say(client, exam, "dictate", "Q4", "option c")["answer"]["content"] == "C"


def test_changing_and_clearing(client, exam):
    say(client, exam, "command", "Q4", "option a")
    assert say(client, exam, "command", "Q4", "option d")["speech"] == "Changed from A to D: 126."
    assert say(client, exam, "command", "Q4", "read my answer")["speech"] == "Your answer to question 4 is option D: 126."
    r = say(client, exam, "command", "Q4", "clear my answer")
    assert r["answer"]["content"] == "" and not r["answer"]["attempted"] and r["speech"] == "Answer cleared."
    assert say(client, exam, "command", "Q4", "read my answer")["speech"] == "You have not chosen an option for question 4."
    r = client.post(f"/api/sessions/{exam}/command", json={"question_id": "Q4", "transcript": "option f"})
    assert r.status_code == 422 and r.json()["detail"] == "There is no option F. This question has options A to D."


def test_questions_are_read_with_their_options(client, exam):
    r = say(client, exam, "command", "Q3", "next question")
    assert r["navigate_to"] == "Q4" and r["speech"].startswith("Question 4, multiple choice, 1 mark, not attempted. How many")
    assert r["speech"].endswith("Option A: 30. Option B: 62. Option C: 64. Option D: 126.")
    assert "loses one third of a mark. Option A: 30." in say(client, exam, "command", "Q4", "read the question")["speech"]
    assert say(client, exam, "command", "Q4", "read the options")["speech"] == "Option A: 30. Option B: 62. Option C: 64. Option D: 126."
    assert say(client, exam, "command", "Q4", "repeat option c")["speech"] == "Option C: 64."
    assert say(client, exam, "command", "Q4", "skip this question")["navigate_to"] == "Q5"
    assert say(client, exam, "command", "Q4", "mark for review")["answer"]["marked_for_review"]
    assert answer(client, exam) == ""


@pytest.mark.parametrize("said", ["which option is correct", "is option b right", "is b correct", "what is the right option",
                                  "what is the answer", "eliminate two wrong options", "give me a hint"])
def test_help_is_refused_and_logged(client, exam, said):
    assert say(client, exam, "command", "Q4", said)["policy_trigger"] and answer(client, exam) == ""


def test_no_text_gets_into_an_mcq_answer(client, exam):
    say(client, exam, "command", "Q4", "write thirty two", status=422)
    say(client, exam, "command", "Q4", "replace b with c", status=422)
    say(client, exam, "command", "Q4", "note try sixty four minus two")  # rough work stays possible
    say(client, exam, "command", "Q4", "promote my scratchpad", status=422)
    typed = lambda text: client.put(f"/api/sessions/{exam}/answers/Q4", json={"content": text})  # noqa: E731
    assert [typed(t).status_code for t in ("sixty two", "Z", "b", "AB")] == [422] * 4
    r = typed("C").json()  # clicked, or chosen with the keyboard
    assert r["answer"]["content"] == "C" and r["speech"] == "Option C chosen: 64."
    assert typed("").json()["answer"]["content"] == ""


def test_the_paper_holds_no_answer_key_and_no_ai_is_asked(client, exam, monkeypatch):
    paper = client.get(f"/api/sessions/{exam}/exam").json()
    assert paper["kind"] == "mcq" and all(set(q) == {"id", "number", "type", "marks", "prompt", "guidance", "options"} for q in paper["questions"])
    claude = FakeClaude([])
    with SessionLocal() as db:
        executor.command(db, db.get(ExamSession, exam), "Q4", "um I think I would like the next one", claude)
    assert claude.calls == []


def test_the_answer_sheet_shows_every_choice(client, exam):
    say(client, exam, "command", "Q4", "option b")
    with SessionLocal() as db:
        page = pdf.answer_script_html(db, db.get(ExamSession, exam))
    assert '<li class="chosen">62 <b>chosen</b></li>' in page and "<li>64</li>" in page
    assert page.count("Not attempted.") == 9 and "Multiple choice" in page
