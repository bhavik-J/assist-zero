from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app import api, auth, executor
from app import invigilator as dashboard
from app.auth import approval_address_lockout, approval_lockout, login_lockout
from app.config import settings
from app.db import SessionLocal, engine
from app.main import app
from app.models import ExamSession
from app.security import hash_passcode
from tests.conftest import make_started

EXAM = "GATE-CS-SAMPLE-2026"


@pytest.fixture(autouse=True)
def no_wrong_passcodes():
    for lockout in (login_lockout, approval_lockout, approval_address_lockout):
        lockout.fails.clear()


def fresh() -> TestClient:
    return TestClient(app)  # its own cookie jar = a different browser


def invigilator() -> TestClient:
    c = fresh()
    assert c.post("/api/invigilator/login", json={"passcode": "letmein"}).status_code == 200
    return c


def test_student_cookie_flags_and_session_isolation(client):
    a = fresh()
    r = a.post("/api/sessions", json={"candidate_name": "A", "exam_id": EXAM})
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api" in cookie
    sid_a = r.json()["id"]
    sid_b = fresh().post("/api/sessions", json={"candidate_name": "B", "exam_id": EXAM}).json()["id"]
    assert a.get(f"/api/sessions/{sid_a}").status_code == 200
    assert a.get(f"/api/sessions/{sid_b}").status_code == 401           # another candidate's session
    stranger = fresh()
    for method, path in [("get", "state"), ("post", "start"), ("get", "audit"), ("post", "speech/token"), ("get", "exam")]:
        assert getattr(stranger, method)(f"/api/sessions/{sid_a}/{path}").status_code == 401, path


def test_invigilator_login_rate_limit(monkeypatch):
    """A whole exam room can share one address, so a few wrong codes by a candidate must not lock out the invigilator."""
    c = fresh()
    login = lambda passcode: c.post("/api/invigilator/login", json={"passcode": passcode}).status_code  # noqa: E731
    assert [login("nope") for _ in range(6)] == [401] * 6
    assert login("letmein") == 200
    monkeypatch.setattr(dashboard, "check_passcode", lambda *a: False)  # the real check is slow on purpose
    assert [login("nope") for _ in range(51)] == [401] * 50 + [429]
    monkeypatch.undo()
    assert login("letmein") == 429  # locked even if correct


def test_role_isolation(client, started):
    inv = invigilator()
    assert inv.get("/api/invigilator/me").status_code == 200
    assert inv.post(f"/api/sessions/{started}/dictate", json={"question_id": "Q1", "transcript": "x"}).status_code == 401
    assert client.get("/api/invigilator/sessions").status_code == 401   # a student cookie is not an invigilator
    assert fresh().get("/api/invigilator/sessions").status_code == 401


def test_idle_expiry_and_logout(client, monkeypatch):
    inv = invigilator()
    monkeypatch.setattr(settings, "invigilator_idle_minutes", 0)
    assert inv.get("/api/invigilator/me").status_code == 401
    monkeypatch.undo()
    inv = invigilator()
    inv.post("/api/invigilator/logout")
    inv.cookies.clear()
    assert inv.get("/api/invigilator/me").status_code == 401


def test_dashboard_feed_badges_and_scratchpad_redaction(client):
    sid = make_started(client)
    say = lambda mode, t: client.post(f"/api/sessions/{sid}/{mode}", json={"question_id": "Q1", "transcript": t})
    say("dictate", "deadlock needs mutual exclusion")
    say("command", "note secret plan alpha")   # stays private unless the candidate promotes it into the answer
    inv = invigilator()
    row = next(s for s in inv.get("/api/invigilator/sessions").json() if s["id"] == sid)
    assert row["integrity"]["badge"] == "VERIFIED" and row["attempted"] == 1
    d = inv.get(f"/api/invigilator/sessions/{sid}").json()
    assert "secret plan" not in str(d["events"]) and "[redacted: private scratchpad]" in str(d["events"])
    assert any(e["event_type"] == "ANSWER_APPEND" and "+deadlock" in e["payload"]["diff"] for e in d["events"])
    assert d["questions"][0]["content"].startswith("deadlock")             # answer visible, scratchpad never returned
    assert "scratchpad" not in d["questions"][0]

    say("command", "What is the answer to Question 1?")
    newer = inv.get(f"/api/invigilator/sessions/{sid}", params={"after_seq": d["events"][-1]["seq"]}).json()
    assert [e["event_type"] for e in newer["events"]] == ["POLICY_TRIGGER"]
    assert newer["integrity"]["badge"] == "POLICY_TRIGGER"

    with engine.begin() as c:
        c.execute(text("UPDATE audit_entries SET timestamp='2020-01-01T00:00:00+00:00' WHERE session_id=:s AND seq=2"), {"s": sid})
    v = inv.post(f"/api/invigilator/sessions/{sid}/verify").json()
    assert v["badge"] == "CHAIN_INVALID" and v["errors"][0]["seq"] == 2


def test_token_minting_is_rate_limited(client, started, monkeypatch):
    from app import speech
    monkeypatch.setattr(settings, "wispr_api_key", "fl-x")
    import httpx
    monkeypatch.setattr(speech, "_transport", httpx.MockTransport(lambda r: httpx.Response(200, json={"access_token": "t"})))
    codes = [client.post(f"/api/sessions/{started}/speech/token").status_code for _ in range(31)]
    assert codes[:30] == [200] * 30 and codes[30] == 429


def freeze(c: TestClient, passcode: str, sid: str | None = None, seen_by_proxy: str = "") -> int:
    sid = sid or c.post("/api/sessions", json={"candidate_name": "X", "exam_id": EXAM}).json()["id"]
    return c.post(f"/api/sessions/{sid}/dictionary/freeze", headers={"X-Forwarded-For": seen_by_proxy} if seen_by_proxy else {},
                  json={"terms": [{"term": "heap", "source": "syllabus"}], "invigilator_passcode": passcode}).status_code


def test_wrong_codes_lock_that_exam_and_not_the_whole_room(client, sid):
    """Regression: computers in one room share an address, so 5 wrong codes on one of them locked out all the others."""
    assert [freeze(client, "wrong", sid) for _ in range(6)] == [403] * 5 + [429]
    assert freeze(client, "approve", sid) == 429
    assert freeze(client, "approve") == 200  # the exam on the next computer


def test_new_exams_do_not_give_endless_guesses_at_the_approval_passcode(client, monkeypatch):
    """Anybody can create an exam, and each has 5 guesses of its own: 50 from one address are the limit."""
    monkeypatch.setattr(settings, "trusted_proxy_hops", 1)
    monkeypatch.setattr(api, "check_passcode", lambda *a: False)  # the real check is slow on purpose
    sids = [client.post("/api/sessions", json={"candidate_name": "X", "exam_id": EXAM}).json()["id"] for _ in range(11)]
    assert [freeze(client, "wrong", sid, "203.0.113.7") for sid in sids[:10] for _ in range(5)] == [403] * 50
    monkeypatch.undo()
    monkeypatch.setattr(settings, "trusted_proxy_hops", 1)
    assert freeze(client, "approve", sids[10], "203.0.113.7") == 429
    # Only the proxy's own hop counts: a client cannot dodge its lockout by sending its own X-Forwarded-For.
    assert freeze(client, "approve", sids[10], "198.51.100.1, 203.0.113.7") == 429
    assert freeze(client, "approve", sids[10], "203.0.113.9") == 200  # another address behind the same proxy


def test_the_passcode_typed_on_a_candidates_screen_does_not_open_the_dashboard(client):
    """Regression: one passcode did both, and the candidate's browser can read whatever is typed into it."""
    assert freeze(client, "approve") == 200
    assert client.post("/api/invigilator/login", json={"passcode": "approve"}).status_code == 401
    assert freeze(client, "letmein") == 403  # and the dashboard passcode is never needed on that screen


def test_one_word_used_for_both_passcodes_does_not_open_the_dashboard(client, monkeypatch):
    """Regression: every hash has its own salt, so the startup check cannot see that two hashes hold the same word."""
    monkeypatch.setattr(dashboard, "passcode_hash", lambda kind: hash_passcode("same word"))
    r = client.post("/api/invigilator/login", json={"passcode": "same word"})
    assert r.status_code == 403 and not r.cookies
    assert "new INVIGILATOR_PASSCODE_HASH" in r.json()["detail"]  # not the approval one: candidates may know the old word


def test_a_right_approval_does_not_clear_wrong_guesses(client, monkeypatch):
    """A candidate who has seen the approval passcode could otherwise use it to guess the dashboard one for ever."""
    monkeypatch.setattr(dashboard, "check_passcode", lambda *a: False)
    guess = lambda: client.post("/api/invigilator/login", json={"passcode": "nope"}).status_code  # noqa: E731
    assert [guess() for _ in range(49)] == [401] * 49
    assert freeze(client, "approve") == 200
    assert [guess(), guess()] == [401, 429]


def test_a_submitted_exam_is_closed_for_the_next_candidate_on_the_same_computer(client, monkeypatch):
    """Regression: the browser stayed signed in for 12 hours, so pressing Back showed the previous candidate's answers."""
    class Later(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(minutes=16)

    student = fresh()
    sid = make_started(student)
    state = lambda: student.get(f"/api/sessions/{sid}/state").status_code  # noqa: E731
    with monkeypatch.context() as m:
        m.setattr(auth, "datetime", Later)
        assert state() == 200  # a running exam goes on
    student.post(f"/api/sessions/{sid}/submit")
    assert state() == 200  # time to download the answer script
    monkeypatch.setattr(auth, "datetime", Later)
    assert state() == 401


def test_a_candidate_who_leaves_the_result_page_is_signed_out_at_once(client):
    student = fresh()
    sid = make_started(student)
    student.post(f"/api/sessions/{sid}/submit")
    token = student.cookies.get(f"az_stu_{sid}")
    assert student.post(f"/api/sessions/{sid}/leave").status_code == 200
    student.cookies.set(f"az_stu_{sid}", token)
    assert student.get(f"/api/sessions/{sid}/state").status_code == 401


def test_the_invigilator_can_download_the_signed_log(client):
    """Only the candidate's browser could, and its access ends soon after submitting."""
    sid = make_started(client)
    client.post(f"/api/sessions/{sid}/submit")
    assert client.get(f"/api/invigilator/sessions/{sid}/audit/export").status_code == 401
    bundle = invigilator().get(f"/api/invigilator/sessions/{sid}/audit/export")
    assert bundle.status_code == 200 and bundle.json() == client.get(f"/api/sessions/{sid}/audit/export").json()


def test_dashboard_polls_check_only_new_entries_and_verify_rechecks_all(client, monkeypatch):
    """Each 5-second poll re-verified every chain from the start; with long exams one poll took longer than 5 s."""
    from app import ledger

    sid = make_started(client)
    inv = invigilator()
    checked = []
    real = ledger.verify
    monkeypatch.setattr(ledger, "verify", lambda s, rows, *a, **k: (checked.append(len(rows)), real(s, rows, *a, **k))[1])
    poll = lambda: inv.get(f"/api/invigilator/sessions/{sid}").json()["integrity"]

    assert poll()["badge"] == "VERIFIED" and checked == [2]  # dictionary frozen + exam started
    assert poll()["badge"] == "VERIFIED" and checked[-1] == 0  # nothing new: nothing re-verified
    client.post(f"/api/sessions/{sid}/dictate", json={"question_id": "Q1", "transcript": "new words"})
    assert poll()["badge"] == "VERIFIED" and checked[-1] == 1

    with engine.begin() as conn:  # tamper with an entry the polls already checked
        conn.execute(text("UPDATE audit_entries SET timestamp='2020-01-01T00:00:00+00:00' WHERE session_id=:s AND seq=1"), {"s": sid})
    v = inv.post(f"/api/invigilator/sessions/{sid}/verify").json()  # the explicit check always starts from the beginning
    assert v["badge"] == "CHAIN_INVALID" and checked[-1] == 3
    assert poll()["badge"] == "CHAIN_INVALID"  # and the polls stop trusting the earlier result


def test_invigilator_can_submit_an_exam_whose_time_is_over(client):
    """Only the candidate's browser holds their cookie; if it dies, the invigilator must still be able to finalise."""
    student, inv = fresh(), invigilator()
    sid = make_started(student)
    student.put(f"/api/sessions/{sid}/answers/Q1", json={"content": "saved before the laptop died"})
    assert inv.post(f"/api/invigilator/sessions/{sid}/submit").status_code == 409  # the candidate still has time

    def ended(seconds_ago: float):
        with SessionLocal() as db:
            db.get(ExamSession, sid).ends_at = executor.now() - timedelta(seconds=seconds_ago)
            db.commit()

    ended(1)
    assert inv.post(f"/api/invigilator/sessions/{sid}/submit").status_code == 409  # their last words may still be arriving
    ended(5)
    assert student.post(f"/api/invigilator/sessions/{sid}/submit").status_code == 401  # a student cookie is not enough
    r = inv.post(f"/api/invigilator/sessions/{sid}/submit")
    assert r.status_code == 200 and r.json()["status"] == "submitted"
    assert inv.post(f"/api/invigilator/sessions/{sid}/verify").json()["finalised"]
    last = inv.get(f"/api/invigilator/sessions/{sid}").json()["events"][-1]
    assert last["event_type"] == "SUBMITTED" and last["payload"]["submitted_by"] == "invigilator"
    for kind in ("answer-script", "audit-certificate"):
        pdf = inv.get(f"/api/invigilator/sessions/{sid}/documents/{kind}.pdf")
        assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF"), kind
