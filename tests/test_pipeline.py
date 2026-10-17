import pandas as pd
import pytest

from pipelines.audit import audit_frame, render_markdown
from pipelines.generate_synthetic import generate
from pipelines.schema import validate_frame


@pytest.fixture(scope="module")
def synthetic():
    return generate(n=1500, seed=7, start="2025-10-01", end="2026-09-30")


def test_generator_is_deterministic():
    a = generate(200, 1, "2025-10-01", "2026-09-30")
    b = generate(200, 1, "2025-10-01", "2026-09-30")
    pd.testing.assert_frame_equal(a, b)


def test_generator_different_seed_differs():
    a = generate(200, 1, "2025-10-01", "2026-09-30")
    b = generate(200, 2, "2025-10-01", "2026-09-30")
    assert not a["created_at"].equals(b["created_at"])


def test_generator_rows_are_labelled_synthetic(synthetic):
    assert (synthetic["data_source"] == "synthetic").all()


def test_generated_data_passes_schema(synthetic):
    assert len(validate_frame(synthetic)) == 0


def test_open_incidents_have_no_closed_at(synthetic):
    open_rows = synthetic[~synthetic["status"].isin(["resolved", "closed"])]
    assert len(open_rows) > 0, "generator should produce censored (open) incidents"
    assert open_rows["closed_at"].isna().all()


def test_generator_rejects_bad_args():
    with pytest.raises(ValueError):
        generate(0, 1, "2025-10-01", "2026-09-30")
    with pytest.raises(ValueError):
        generate(10, 1, "2026-09-30", "2025-10-01")


def test_audit_flags_synthetic_and_denominators(synthetic):
    r = audit_frame(synthetic)
    assert r["contains_synthetic_data"] is True
    assert r["n_rows"] == len(synthetic)
    oc = r["open_vs_closed"]
    assert oc["closed"] + oc["not_closed_censored"] == r["n_rows"]
    assert sum(r["severity_balance"]["counts"].values()) == r["severity_balance"]["denominator_valid_severity"]
    assert "WARNING" in render_markdown(r)


def test_resolution_stats_exclude_open_incidents(synthetic):
    r = audit_frame(synthetic)
    assert r["resolution_hours"]["overall"]["n"] == r["open_vs_closed"]["closed"]


def test_audit_excludes_invalid_rows_from_resolution_stats():
    df = pd.DataFrame(
        [
            {"issue_id": "1", "title": "a", "component": "x", "severity": "low", "status": "closed",
             "created_at": "2026-01-01T00:00:00Z", "closed_at": "2026-01-01T10:00:00Z", "reopen_count": 0},
            {"issue_id": "2", "title": "b", "component": "x", "severity": "low", "status": "closed",
             "created_at": "2026-01-02T00:00:00Z", "closed_at": "2026-01-01T00:00:00Z", "reopen_count": 0},
        ]
    )
    r = audit_frame(df)
    assert r["violations"]["by_rule"] == {"closed_before_created": 1}
    assert r["resolution_hours"]["overall"]["n"] == 1
    assert r["resolution_hours"]["overall"]["median_h"] == 10.0
    assert r["resolution_hours"]["n_excluded_from_closed"] == 1


def test_audit_handles_empty_frame():
    cols = ["issue_id", "title", "component", "severity", "status", "created_at", "closed_at", "reopen_count"]
    r = audit_frame(pd.DataFrame(columns=cols))
    assert r["n_rows"] == 0
    assert r["resolution_hours"]["overall"] == {"n": 0}
