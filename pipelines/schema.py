"""Incident schema and validation.

Single source of truth for allowed values and row-level validity rules. The
Express API (Milestone 2) must mirror these enums.

Design rules:
- Timestamps are UTC ISO-8601.
- A missing ``closed_at`` means "not closed (yet)". It is NEVER replaced with a
  zero-duration outcome.
"""

from __future__ import annotations

import pandas as pd

SEVERITIES = ("low", "medium", "high", "critical")
STATUSES = ("open", "in_progress", "resolved", "closed")
CLOSED_STATUSES = ("resolved", "closed")

REQUIRED_COLUMNS = (
    "issue_id",
    "title",
    "component",
    "severity",
    "status",
    "created_at",
    "closed_at",
    "reopen_count",
)
OPTIONAL_COLUMNS = ("description", "labels", "assignee_id", "data_source")
ALL_COLUMNS = REQUIRED_COLUMNS + OPTIONAL_COLUMNS


def missing_required_columns(df: pd.DataFrame) -> list[str]:
    return [c for c in REQUIRED_COLUMNS if c not in df.columns]


def _parse_utc(series: pd.Series) -> pd.Series:
    """Parse to tz-aware UTC datetimes; unparseable/blank values become NaT."""
    return pd.to_datetime(series, errors="coerce", utc=True, format="ISO8601")


def validate_frame(df: pd.DataFrame) -> pd.DataFrame:
    """Return one row per violation: columns ``row``, ``issue_id``, ``rule``.

    Does not modify ``df``. Raises ValueError if required columns are absent,
    since row-level checks are meaningless without them.
    """
    missing = missing_required_columns(df)
    if missing:
        raise ValueError(f"Missing required columns: {missing}")

    problems: list[tuple[int, object, str]] = []

    def flag(mask: pd.Series, rule: str) -> None:
        for idx in df.index[mask.fillna(False).to_numpy(dtype=bool)]:
            problems.append((int(idx), df.at[idx, "issue_id"], rule))

    created = _parse_utc(df["created_at"])
    closed_raw_present = df["closed_at"].notna() & (
        df["closed_at"].astype("string").str.strip() != ""
    )
    closed = _parse_utc(df["closed_at"])

    flag(df["issue_id"].isna() | (df["issue_id"].astype("string").str.strip() == ""), "missing_issue_id")
    flag(df["issue_id"].duplicated(keep="first") & df["issue_id"].notna(), "duplicate_issue_id")
    flag(df["title"].isna() | (df["title"].astype("string").str.strip() == ""), "missing_title")
    flag(~df["severity"].isin(SEVERITIES), "invalid_severity")
    flag(~df["status"].isin(STATUSES), "invalid_status")
    flag(df["component"].isna() | (df["component"].astype("string").str.strip() == ""), "missing_component")

    flag(created.isna(), "invalid_created_at")
    flag(closed_raw_present & closed.isna(), "invalid_closed_at")
    flag(closed.notna() & created.notna() & (closed < created), "closed_before_created")

    is_closed_status = df["status"].isin(CLOSED_STATUSES)
    flag(is_closed_status & ~closed_raw_present, "closed_status_without_closed_at")
    flag(~is_closed_status & closed_raw_present, "closed_at_without_closed_status")

    reopen = pd.to_numeric(df["reopen_count"], errors="coerce")
    flag(reopen.isna() | (reopen < 0) | (reopen % 1 != 0), "invalid_reopen_count")

    return pd.DataFrame(problems, columns=["row", "issue_id", "rule"])


def validate_record(record: dict) -> list[str]:
    """Validate a single incident dict; returns a list of rule names (empty = valid)."""
    row = {c: record.get(c) for c in REQUIRED_COLUMNS}
    df = pd.DataFrame([row])
    return validate_frame(df)["rule"].tolist()
