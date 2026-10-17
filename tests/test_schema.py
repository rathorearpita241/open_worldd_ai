import pandas as pd
import pytest

from pipelines.schema import validate_frame, validate_record


def valid(**over):
    rec = {
        "issue_id": "A-1",
        "title": "Login fails",
        "component": "authentication",
        "severity": "high",
        "status": "closed",
        "created_at": "2026-01-01T10:00:00Z",
        "closed_at": "2026-01-01T14:00:00Z",
        "reopen_count": 0,
    }
    rec.update(over)
    return rec


def rules(**over):
    return validate_record(valid(**over))


def test_valid_record_has_no_violations():
    assert rules() == []


def test_open_record_with_null_closed_at_is_valid():
    assert rules(status="open", closed_at=None) == []


def test_invalid_severity_and_status():
    assert "invalid_severity" in rules(severity="urgent")
    assert "invalid_status" in rules(status="done")


def test_closed_before_created():
    assert "closed_before_created" in rules(closed_at="2025-12-31T00:00:00Z")


def test_closed_status_requires_closed_at():
    assert "closed_status_without_closed_at" in rules(closed_at=None)


def test_closed_at_requires_closed_status():
    assert "closed_at_without_closed_status" in rules(status="open")


def test_invalid_timestamps():
    assert "invalid_created_at" in rules(created_at="not-a-date")
    assert "invalid_closed_at" in rules(closed_at="garbage")


@pytest.mark.parametrize("bad", [-1, 1.5, "abc", None])
def test_invalid_reopen_count(bad):
    assert "invalid_reopen_count" in rules(reopen_count=bad)


def test_duplicate_ids_flagged_once_for_second_occurrence():
    df = pd.DataFrame([valid(), valid(title="Other")])
    out = validate_frame(df)
    dup = out[out["rule"] == "duplicate_issue_id"]
    assert list(dup["row"]) == [1]


def test_missing_required_columns_raises():
    with pytest.raises(ValueError):
        validate_frame(pd.DataFrame({"issue_id": ["x"]}))
