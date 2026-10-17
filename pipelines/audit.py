"""Data-quality audit for incident datasets.

Reads a CSV, validates it against ``pipelines.schema`` and writes
``audit.json`` and ``audit.md``. Every figure states its denominator.

    python -m pipelines.audit --input data/synthetic_incidents.csv --out-dir reports/synthetic

Resolution-time statistics use only closed incidents with no schema violations.
Open incidents are right-censored and are counted separately; they are never
treated as zero-duration.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

from pipelines.schema import CLOSED_STATUSES, SEVERITIES, _parse_utc, missing_required_columns, validate_frame

TRACKED_MISSING = ("description", "labels", "assignee_id", "closed_at")


def _pct(part: int, whole: int) -> float | None:
    return round(100.0 * part / whole, 2) if whole else None


def _blank(series: pd.Series) -> pd.Series:
    return series.isna() | (series.astype("string").str.strip() == "")


def audit_frame(df: pd.DataFrame) -> dict:
    missing_cols = missing_required_columns(df)
    if missing_cols:
        raise ValueError(f"Missing required columns: {missing_cols}")

    n = len(df)
    violations = validate_frame(df)
    bad_rows = set(violations["row"]) if len(violations) else set()
    created = _parse_utc(df["created_at"])
    closed = _parse_utc(df["closed_at"])

    report: dict = {"n_rows": n}

    # Provenance / labelling
    if "data_source" in df.columns:
        sources = df["data_source"].fillna("unknown").value_counts().to_dict()
    else:
        sources = {"unknown": n}
    report["data_source_counts"] = {str(k): int(v) for k, v in sources.items()}
    report["contains_synthetic_data"] = "synthetic" in report["data_source_counts"]

    # Coverage
    report["created_at_range"] = {
        "min": created.min().isoformat() if created.notna().any() else None,
        "max": created.max().isoformat() if created.notna().any() else None,
    }

    # Violations
    rule_counts = violations["rule"].value_counts().to_dict() if len(violations) else {}
    report["violations"] = {
        "rows_with_any_violation": len(bad_rows),
        "denominator_rows": n,
        "by_rule": {str(k): int(v) for k, v in rule_counts.items()},
    }

    # Missingness by field
    miss_by_field = {}
    for col in TRACKED_MISSING:
        if col in df.columns:
            k = int(_blank(df[col]).sum())
            miss_by_field[col] = {"missing": k, "denominator_rows": n, "pct": _pct(k, n)}
    report["missingness_by_field"] = miss_by_field

    # Missingness by creation month (closed_at excluded: blank is expected for open incidents)
    by_month: dict[str, dict] = {}
    month = created.dt.strftime("%Y-%m")
    for col in ("description", "labels", "assignee_id"):
        if col not in df.columns:
            continue
        tmp = pd.DataFrame({"month": month, "blank": _blank(df[col])}).dropna(subset=["month"])
        g = tmp.groupby("month")["blank"].agg(["sum", "count"])
        by_month[col] = {
            m: {"missing": int(r["sum"]), "denominator_rows": int(r["count"]), "pct": _pct(int(r["sum"]), int(r["count"]))}
            for m, r in g.iterrows()
        }
    report["missingness_by_month"] = by_month

    # Status / censoring
    status_counts = df["status"].value_counts().to_dict()
    report["status_counts"] = {str(k): int(v) for k, v in status_counts.items()}
    is_closed = df["status"].isin(CLOSED_STATUSES)
    n_closed = int(is_closed.sum())
    report["open_vs_closed"] = {
        "closed": n_closed,
        "not_closed_censored": n - n_closed,
        "denominator_rows": n,
        "note": "Not-closed incidents are right-censored; excluded from resolution-time stats.",
    }

    # Reopens
    reopen = pd.to_numeric(df["reopen_count"], errors="coerce")
    reopened = int(((reopen > 0) & is_closed).sum())
    report["reopen"] = {
        "reopened_among_closed": reopened,
        "denominator_closed": n_closed,
        "pct": _pct(reopened, n_closed),
    }

    # Severity class balance (valid labels only)
    sev = df["severity"][df["severity"].isin(SEVERITIES)]
    sev_counts = sev.value_counts()
    report["severity_balance"] = {
        "denominator_valid_severity": int(len(sev)),
        "counts": {s: int(sev_counts.get(s, 0)) for s in SEVERITIES},
        "pct": {s: _pct(int(sev_counts.get(s, 0)), int(len(sev))) for s in SEVERITIES},
    }

    # Resolution time: closed, valid rows only
    clean_idx = ~df.index.isin(bad_rows)
    usable = clean_idx & is_closed.to_numpy() & closed.notna().to_numpy() & created.notna().to_numpy()
    hours = ((closed - created).dt.total_seconds() / 3600.0)[usable]
    sev_usable = df["severity"][usable]

    def summarize(h: pd.Series) -> dict:
        if h.empty:
            return {"n": 0}
        return {
            "n": int(len(h)),
            "mean_h": round(float(h.mean()), 2),
            "median_h": round(float(h.median()), 2),
            "p90_h": round(float(h.quantile(0.9)), 2),
            "max_h": round(float(h.max()), 2),
        }

    report["resolution_hours"] = {
        "definition": "closed_at - created_at, hours; closed incidents with no schema violations",
        "n_excluded_from_closed": n_closed - int(usable.sum()),
        "overall": summarize(hours),
        "by_severity": {s: summarize(hours[sev_usable == s]) for s in SEVERITIES},
        "caveat": "Subject to censoring bias: slow incidents that are still open are absent.",
    }
    return report


def render_markdown(r: dict) -> str:
    L: list[str] = ["# Data quality audit", ""]
    if r["contains_synthetic_data"]:
        L += ["> **WARNING: contains SYNTHETIC data.** Figures below describe the generator, not real incidents.", ""]
    L += [f"- Rows: **{r['n_rows']}**", f"- Data sources: {r['data_source_counts']}"]
    rng = r["created_at_range"]
    L += [f"- created_at range: {rng['min']} to {rng['max']}", ""]

    v = r["violations"]
    L += ["## Schema violations", f"Rows with any violation: **{v['rows_with_any_violation']}** of {v['denominator_rows']}", ""]
    if v["by_rule"]:
        L += ["| Rule | Count |", "|---|---|"] + [f"| {k} | {c} |" for k, c in v["by_rule"].items()] + [""]
    else:
        L += ["No violations.", ""]

    L += ["## Missingness by field", "| Field | Missing | Denominator | % |", "|---|---|---|---|"]
    for k, m in r["missingness_by_field"].items():
        L.append(f"| {k} | {m['missing']} | {m['denominator_rows']} | {m['pct']} |")
    L += ["", "(`closed_at` blank is expected for open incidents.)", ""]

    oc = r["open_vs_closed"]
    L += [
        "## Open vs closed",
        f"- Closed: {oc['closed']} / {oc['denominator_rows']}",
        f"- Not closed (right-censored): {oc['not_closed_censored']} / {oc['denominator_rows']}",
        f"- Status counts: {r['status_counts']}",
        "",
    ]
    ro = r["reopen"]
    L += ["## Reopens", f"- Reopened: {ro['reopened_among_closed']} of {ro['denominator_closed']} closed ({ro['pct']}%)", ""]

    sb = r["severity_balance"]
    L += [f"## Severity balance (denominator {sb['denominator_valid_severity']} rows with valid severity)", "| Severity | Count | % |", "|---|---|---|"]
    for s in SEVERITIES:
        L.append(f"| {s} | {sb['counts'][s]} | {sb['pct'][s]} |")
    L.append("")

    rh = r["resolution_hours"]
    L += [
        "## Resolution time (hours)",
        f"Definition: {rh['definition']}. Excluded closed rows: {rh['n_excluded_from_closed']}.",
        "",
        "| Group | n | median | mean | p90 | max |",
        "|---|---|---|---|---|---|",
    ]
    groups = [("overall", rh["overall"])] + list(rh["by_severity"].items())
    for name, s in groups:
        if s["n"] == 0:
            L.append(f"| {name} | 0 | - | - | - | - |")
        else:
            L.append(f"| {name} | {s['n']} | {s['median_h']} | {s['mean_h']} | {s['p90_h']} | {s['max_h']} |")
    L += ["", f"Caveat: {rh['caveat']}", ""]
    return "\n".join(L)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--input", required=True)
    p.add_argument("--out-dir", required=True)
    args = p.parse_args(argv)

    df = pd.read_csv(args.input, dtype=str, keep_default_na=True)
    report = audit_frame(df)

    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / "audit.json").write_text(json.dumps(report, indent=2))
    (out / "audit.md").write_text(render_markdown(report))
    print(f"Audit of {report['n_rows']} rows written to {out}/audit.json and audit.md")


if __name__ == "__main__":
    main()
