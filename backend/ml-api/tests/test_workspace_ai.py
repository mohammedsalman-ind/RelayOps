from datetime import date
from io import BytesIO

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from workspace_ai import Analysis, MeetingSource, authorize, deadline_date, gemini_schema, grounded_analysis, router


def test_deadlines_use_the_meeting_date_and_leave_uncertain_text_unresolved():
    monday = date(2026, 11, 16)
    assert deadline_date("by Friday", monday) == "2026-11-20"
    assert deadline_date("tomorrow", monday) == "2026-11-17"
    assert deadline_date("Monday", monday) == "2026-11-16"
    assert deadline_date("by December 5th", monday) == "2026-12-05"
    assert deadline_date("by December 5, 2027", monday) == "2027-12-05"
    assert deadline_date("by next week", monday) is None
    assert deadline_date("2026-02-29", monday) is None


def test_grounding_rejects_invented_fields_and_discards_duplicate_drafts():
    source = MeetingSource(title="Planning", transcript="Salman will finish frontend by Friday.", meeting_date=date(2026, 11, 16))
    action = {
        "title": "Finish frontend", "description": "", "evidence": source.transcript,
        "assignee_text": "Someone else", "deadline_text": "Friday", "priority": "high", "priority_evidence": "ASAP",
    }
    response = Analysis.model_validate({
        "overview": "Frontend planning", "discussion": [], "blockers": [], "next_steps": [],
        "decisions": [{"text": "Backend approved", "evidence": "We approved the backend."}],
        "action_items": [action, action, {**action, "evidence": "Made-up quote"}],
    })
    grounded = grounded_analysis(response, source)
    assert grounded["decisions"] == []
    assert len(grounded["action_items"]) == 1
    assert grounded["action_items"][0]["suggested_due_day"] == "2026-11-20"
    assert grounded["action_items"][0]["assignee_text"] is None
    assert grounded["action_items"][0]["priority"] is None


def test_workspace_ai_rejects_missing_auth_and_invalid_model_data(monkeypatch):
    monkeypatch.setenv("ORG_AI_SHARED_SECRET", "server-only-test-secret")
    with pytest.raises(HTTPException) as failure:
        authorize("incorrect")
    assert failure.value.status_code == 403
    authorize("server-only-test-secret")
    with pytest.raises(ValidationError):
        Analysis.model_validate({"overview": "Incomplete model response"})


def test_gemini_response_schema_uses_pydantic_for_length_limits():
    schema = gemini_schema(Analysis.model_json_schema())
    assert schema["additionalProperties"] is False
    items = schema["properties"]["action_items"]
    assert "maxItems" not in items
    assert items["items"]["$ref"] == "#/$defs/Draft"
    title = schema["$defs"]["Draft"]["properties"]["title"]
    assert title["type"] == "string"
    assert "minLength" not in title and "maxLength" not in title
    assert Analysis.model_json_schema()["$defs"]["Draft"]["properties"]["title"]["maxLength"] == 255


def test_grounding_keeps_context_and_relationship_quotes_from_the_transcript():
    quote = "She will send the release notes after QA finishes."
    context = f"Somya will prepare the release draft. {quote}"
    source = MeetingSource(title="Release", transcript=f"{context} Who will handle rollout?", meeting_date=date(2026, 11, 16))
    item = {
        "title": "Send release notes", "description": "", "evidence": quote, "assignee_text": "Somya",
        "assignee_reference": "she", "assignee_evidence": context, "deadline_text": None, "priority": None,
        "priority_evidence": None, "dependencies": [
            {"text": "Finish QA", "evidence": "after QA finishes"},
            {"text": "Sign off", "evidence": "after legal signs off"},
        ],
    }
    result = grounded_analysis(Analysis.model_validate({
        "overview": "Release planning", "discussion": [], "decisions": [], "blockers": [], "next_steps": [],
        "action_items": [item, {**item, "title": "Other task", "assignee_evidence": "Somya: She said it."}],
        "unresolved_questions": [{"text": "Choose rollout owner", "evidence": "Who will handle rollout?"}],
        "follow_ups": [{"text": "Send notes after QA", "evidence": quote}],
    }), source)
    assert result["action_items"][0]["assignee_evidence"] == context
    assert result["action_items"][0]["dependencies"] == [{"text": "Finish QA", "evidence": "after QA finishes"}]
    assert result["action_items"][1]["assignee_text"] is None
    assert result["unresolved_questions"][0]["text"] == "Choose rollout owner"
    assert result["follow_ups"][0]["evidence"] == quote


def test_text_pdf_upload_requires_the_server_secret_and_returns_selectable_text(monkeypatch):
    monkeypatch.setenv("ORG_AI_SHARED_SECRET", "server-only-test-secret")
    writer = PdfWriter()
    page = writer.add_blank_page(width=200, height=200)
    page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({
        NameObject("/F1"): DictionaryObject({NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")}),
    })})
    content = DecodedStreamObject()
    content.set_data(b"BT /F1 12 Tf 12 24 Td (Relay notes) Tj ET")
    page[NameObject("/Contents")] = content
    pdf = BytesIO()
    writer.write(pdf)

    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)
    files = {"file": ("notes.pdf", pdf.getvalue(), "application/pdf")}
    assert client.post("/api/ml/workspace/extract-file", files=files).status_code == 403
    response = client.post("/api/ml/workspace/extract-file", files=files,
        headers={"X-FlowTask-Workspace-Secret": "server-only-test-secret"})
    assert response.status_code == 200, response.text
    assert response.json() == {"text": "Relay notes"}
