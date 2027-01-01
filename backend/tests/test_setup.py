import base64
import json

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from app import ledger, main, wispr_mcp
from app.api import exams
from app.config import DATA_DIR, settings
from tests.conftest import make_started
from tests.test_auth import invigilator

EXAM = "GATE-CS-SAMPLE-2026"


def test_health_reports_sqlite_fallback(client):
    r = client.get("/api/health").json()
    assert r["database"] == "sqlite" and len(base64.b64decode(r["audit_public_key"])) == 32


def test_compensatory_time_is_prorated(client):
    r = client.post("/api/sessions", json={"candidate_name": "A", "exam_id": EXAM, "duration_minutes": 90,
                                           "compensatory_minutes_per_hour": 20}).json()
    assert (r["duration_minutes"], r["total_minutes"]) == (90, 120)


def test_compensatory_time_rounds_half_up_like_the_setup_screen(client):
    """Regression: Python's round() took 12.5 extra minutes down to 12 while the setup screen showed 63 minutes."""
    r = client.post("/api/sessions", json={"candidate_name": "A", "exam_id": EXAM, "duration_minutes": 50,
                                           "compensatory_minutes_per_hour": 15}).json()
    assert r["total_minutes"] == 63


def test_rejects_bad_setup_input(client):
    bad = [{"candidate_name": "", "exam_id": EXAM},
           {"candidate_name": "A", "exam_id": "NOPE"},
           {"candidate_name": "A", "exam_id": EXAM, "settings": {"tts_rate": 3}},
           {"candidate_name": "A", "exam_id": EXAM, "settings": {"shortcuts": {"dictate": "Ctrl+Shift+K"}}},
           {"candidate_name": "A", "exam_id": EXAM, "settings": {"shortcuts": {"dictate": "Shift+D"}}},
           {"candidate_name": "A", "exam_id": EXAM, "udid": "<script>"},
           {"candidate_name": "A", "exam_id": EXAM, "extra": 1}]
    for body in bad:
        assert client.post("/api/sessions", json=body).status_code in (404, 422), body


def test_freeze_creates_signed_audit_entry_one(client, sid):
    terms = client.get(f"/api/sessions/{sid}/dictionary/candidates").json()[:5]
    terms.append({"term": "  Master   theorem ", "source": "invigilator"})
    r = client.post(f"/api/sessions/{sid}/dictionary/freeze", json={"terms": terms, "invigilator_passcode": "approve"})
    assert r.status_code == 200, r.text
    s = r.json()
    assert s["status"] == "frozen" and s["dictionary"][-1]["term"] == "Master theorem"
    assert s["dictionary_hash"] == ledger.sha256_hex(ledger.canonical_json(s["dictionary"]))

    [e] = client.get(f"/api/sessions/{sid}/audit").json()
    assert e["seq"] == 1 and e["event_type"] == "DICTIONARY_FROZEN" and e["prev_hash"] == ledger.genesis_hash(sid)
    assert e["payload"]["dictionary_hash"] == s["dictionary_hash"]  # decrypted for display
    pub = Ed25519PublicKey.from_public_bytes(base64.b64decode(client.get("/api/health").json()["audit_public_key"]))
    pub.verify(base64.b64decode(e["signature"]), e["entry_hash"].encode())  # raises if invalid
    v = client.get(f"/api/sessions/{sid}/audit/verify").json()
    assert v["status"] == "VERIFIED" and v["entries_checked"] == 1

    again = client.post(f"/api/sessions/{sid}/dictionary/freeze", json={"terms": terms, "invigilator_passcode": "approve"})
    assert again.status_code == 409


def test_approval_signs_the_exam_time(client):
    """Regression: candidates enter their own exam length, and neither the approver nor the audit trail was told it."""
    sid = client.post("/api/sessions", json={"candidate_name": "A", "exam_id": EXAM, "duration_minutes": 360,
                                             "compensatory_minutes_per_hour": 60}).json()["id"]
    client.post(f"/api/sessions/{sid}/dictionary/freeze",
                json={"terms": [{"term": "heap", "source": "syllabus"}], "invigilator_passcode": "approve"})
    signed = client.get(f"/api/sessions/{sid}/audit").json()[0]["payload"]
    assert (signed["duration_minutes"], signed["compensatory_minutes_per_hour"], signed["total_minutes"]) == (360, 60, 720)


def test_freeze_rejects_sentences_and_formulas(client, sid):
    for term in ["T(n) = 2T(n/2) + n", "A heap is a complete binary tree"]:
        r = client.post(f"/api/sessions/{sid}/dictionary/freeze",
                        json={"terms": [{"term": term, "source": "invigilator"}], "invigilator_passcode": "approve"})
        assert r.status_code == 422
    assert client.get(f"/api/sessions/{sid}").json()["status"] == "setup"


def test_mcp_not_connected_falls_back(client, sid):
    assert client.get("/api/integrations/wispr-mcp/status").json()["state"] == "NOT_CONNECTED"
    body = {"query": "glossary", "invigilator_passcode": "approve"}
    assert client.post(f"/api/sessions/{sid}/dictionary/mcp-import", json=body).status_code == 409


def test_mcp_import_needs_the_approval_passcode(client, sid, monkeypatch):
    """The import searches the invigilator's own Wispr notes, so the candidate's cookie alone must not be enough."""
    searched = []

    class FakeMCP:
        def glossary_terms(self, query):
            searched.append(query)
            return ["heap"]

    monkeypatch.setattr(wispr_mcp, "client", lambda transport=None: FakeMCP())
    url = f"/api/sessions/{sid}/dictionary/mcp-import"
    assert client.post(url, json={"query": "answer key"}).status_code == 422
    assert client.post(url, json={"query": "answer key", "invigilator_passcode": "wrong"}).status_code == 403
    assert searched == []
    r = client.post(url, json={"query": "glossary", "invigilator_passcode": "approve"})
    assert r.status_code == 200 and r.json() == [{"term": "heap", "source": "wispr_mcp"}] and searched == ["glossary"]


def test_mcp_adapter_extracts_terms_only():
    """MOCKED: fake MCP server; the real Wispr Flow MCP was not called."""
    def handler(req: httpx.Request) -> httpx.Response:
        m = __import__("json").loads(req.content)
        if m["method"] == "initialize":
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": m["id"], "result": {"serverInfo": {"name": "fake"}}},
                                  headers={"mcp-session-id": "s1"})
        if "id" not in m:
            return httpx.Response(202)
        assert req.headers["mcp-session-id"] == "s1" and req.headers["authorization"] == "Bearer tok"
        if m["method"] == "tools/list":
            tools = [{"name": "search_scratchpad_notes", "inputSchema": {"properties": {"q": {"type": "string"}}}}]
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": m["id"], "result": {"tools": tools}})
        assert m["params"] == {"name": "search_scratchpad_notes", "arguments": {"q": "glossary"}}
        text = '[{"title": "Exam glossary", "body": "Dijkstra, Kruskal\\nA heap is a complete binary tree.\\nO(n log n)"}]'
        sse = f'event: message\ndata: {{"jsonrpc":"2.0","id":{m["id"]},"result":{{"content":[{{"type":"text","text":{__import__("json").dumps(text)}}}]}}}}\n\n'
        return httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"})

    c = wispr_mcp.WisprMCP("https://mcp.test/mcp", "tok", httpx.MockTransport(handler))
    assert sorted(c.glossary_terms("glossary")) == ["Dijkstra", "Exam glossary", "Kruskal"]


def test_exams_are_in_english(client):
    body = {"candidate_name": "Test", "exam_id": "GATE-CS-SAMPLE-2026"}
    r = client.post("/api/sessions", json=body)
    assert r.status_code == 201 and "language" not in r.json()
    assert client.post("/api/sessions", json=body | {"language": "en"}).status_code == 201  # front ends from before still send it
    assert client.post("/api/sessions", json=body | {"language": "hi"}).status_code == 422
    assert all("preferred_language" not in p for p in client.get("/api/profiles/simulated").json()["profiles"])


# ---------------------------------------------------------------- real papers: PAPERS_DIR
@pytest.fixture
def papers(tmp_path, monkeypatch):
    """-> writes a paper into the private folder, as the server finds it at its next start."""
    def write(name="entrance.json", **changes):
        sample = json.loads((DATA_DIR / "gate_cs_mcq_sample.json").read_text(encoding="utf-8"))
        (tmp_path / name).write_text(json.dumps(sample | {"exam_id": "ENTRANCE-2027", "title": "Entrance 2027"} | changes), encoding="utf-8-sig")
        exams.cache_clear()
        return sample["questions"]

    monkeypatch.setattr(settings, "papers_dir", str(tmp_path))
    exams.cache_clear()
    yield write
    exams.cache_clear()


def test_a_real_paper_comes_from_a_private_folder(client, papers):
    """Regression: the instructions put papers into the public repository, where anybody could read them before the exam."""
    papers()
    listed = client.get("/api/exams").json()
    assert listed[-1]["title"] == "Entrance 2027" and [e["demo"] for e in listed] == [True, True, True, False]
    sid = make_started(client, "ENTRANCE-2027")
    assert client.get(f"/api/sessions/{sid}/exam").json()["title"] == "Entrance 2027"


def test_the_dashboard_still_works_when_a_paper_was_taken_away(client, papers, tmp_path):
    papers()
    gone, stays = make_started(client, "ENTRANCE-2027"), make_started(client)
    (tmp_path / "entrance.json").unlink()
    papers("other.json", exam_id="OTHER-2027")
    listed = [s["id"] for s in invigilator().get("/api/invigilator/sessions").json()]
    assert stays in listed and gone not in listed


def test_the_server_does_not_start_with_a_paper_that_would_fail_in_the_exam(papers):
    """Papers are written by hand. Unknown fields are refused too: candidates' browsers get the questions as they are."""
    questions = papers()
    start = lambda: main.exams()  # noqa: E731  (the server's start calls this)
    for changes, reason in [({"questions": []}, "questions"), ({"subject": None}, "subject"), ({"kind": "quiz"}, "kind"),
                            ({"questions": [questions[0] | {"answer": "B"}]}, "answer"), ({"questions": [questions[0] | {"type": "maths"}]}, "type"),
                            ({"questions": [questions[0] | {"options": []}]}, "options"), ({"questions": [questions[1]]}, "Q1"),
                            ({"language_paper": True, "syllabus_terms": ["necessary"]}, "help with the spelling"),
                            ({"questions": [questions[0] | {"chart": {"kind": "bar", "title": "No bars"}}]}, "chart.series")]:
        papers(**changes)
        with pytest.raises(RuntimeError, match=f"(?s)entrance.json.*{reason}"):
            start()
    papers()
    papers("copy.json")
    with pytest.raises(RuntimeError, match="(?s)entrance.json.*ENTRANCE-2027"):
        start()


def test_the_server_does_not_start_with_an_empty_papers_folder(papers):
    from fastapi.testclient import TestClient
    with pytest.raises(RuntimeError, match="PAPERS_DIR"):  # a typing mistake would hide every real paper
        with TestClient(main.app):
            pass
