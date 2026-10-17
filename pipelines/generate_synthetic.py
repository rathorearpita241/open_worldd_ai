"""Generate SYNTHETIC incident data for developing the UI and API.

WARNING: this data is produced by a random generator. It must never be used to
claim real-world predictive performance. Every row carries
``data_source = "synthetic"``.

Reproducible: the same ``--seed`` and arguments give identical output.

    python -m pipelines.generate_synthetic --n 2000 --seed 42 --out data/synthetic_incidents.csv
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

COMPONENTS = ("authentication", "billing", "api-gateway", "database", "frontend", "notifications", "search")
SEVERITY_WEIGHTS = {"low": 0.35, "medium": 0.4, "high": 0.2, "critical": 0.05}
# Median hours to resolve per severity (generator assumption, not a real-world finding).
MEDIAN_HOURS = {"low": 72.0, "medium": 36.0, "high": 12.0, "critical": 4.0}
LOG_SIGMA = 0.9
LABELS = ("regression", "performance", "security", "ui", "data-loss", "flaky")
N_ASSIGNEES = 12


def generate(n: int, seed: int, start: str, end: str) -> pd.DataFrame:
    if n <= 0:
        raise ValueError("n must be positive")
    start_ts = pd.Timestamp(start, tz="UTC")
    end_ts = pd.Timestamp(end, tz="UTC")
    if end_ts <= start_ts:
        raise ValueError("end must be after start")

    rng = np.random.default_rng(seed)
    span_seconds = (end_ts - start_ts).total_seconds()

    created = start_ts + pd.to_timedelta(rng.uniform(0, span_seconds, n), unit="s")
    created = created.round("s").sort_values()

    severity = rng.choice(list(SEVERITY_WEIGHTS), size=n, p=list(SEVERITY_WEIGHTS.values()))
    component = rng.choice(COMPONENTS, size=n)
    desc_len = rng.integers(20, 800, size=n)

    median = np.array([MEDIAN_HOURS[s] for s in severity])
    hours = rng.lognormal(mean=np.log(median), sigma=LOG_SIGMA)
    would_close_at = created + pd.to_timedelta(hours, unit="h")

    # Incidents whose resolution would fall after the observation end are still open:
    # right-censored, NOT zero-duration.
    is_closed = np.asarray(would_close_at <= end_ts)
    closed_at = pd.Series(would_close_at.round("s")).where(is_closed, pd.NaT)

    closed_status = rng.choice(["resolved", "closed"], size=n, p=[0.3, 0.7])
    open_status = rng.choice(["open", "in_progress"], size=n, p=[0.5, 0.5])
    status = np.where(is_closed, closed_status, open_status)

    reopen_draw = rng.random(n)
    reopen_count = np.where(is_closed & (reopen_draw < 0.08), 1, 0)
    reopen_count = np.where(is_closed & (reopen_draw < 0.01), 2, reopen_count)

    assignee = np.array([f"user-{i:02d}" for i in rng.integers(1, N_ASSIGNEES + 1, size=n)], dtype=object)
    unassigned = rng.random(n) < 0.05
    assignee[unassigned] = None

    label_lists = []
    for _ in range(n):
        k = rng.integers(0, 3)
        label_lists.append("|".join(rng.choice(LABELS, size=k, replace=False)) if k else "")

    def iso(ts: pd.Series) -> pd.Series:
        return ts.dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    df = pd.DataFrame(
        {
            "issue_id": [f"SYN-{i:06d}" for i in range(1, n + 1)],
            "title": [f"[synthetic] {c} issue {i}" for i, c in enumerate(component, start=1)],
            "description": ["x" * int(d) for d in desc_len],
            "component": component,
            "severity": severity,
            "status": status,
            "created_at": iso(pd.Series(created)),
            "closed_at": iso(closed_at),
            "reopen_count": reopen_count.astype(int),
            "labels": label_lists,
            "assignee_id": assignee,
            "data_source": "synthetic",
        }
    )
    return df


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--n", type=int, default=2000)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--start", default="2025-10-01")
    p.add_argument("--end", default="2026-09-30")
    p.add_argument("--out", default="data/synthetic_incidents.csv")
    args = p.parse_args(argv)

    df = generate(args.n, args.seed, args.start, args.end)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(out, index=False)
    print(f"Wrote {len(df)} SYNTHETIC incidents to {out} (seed={args.seed})")


if __name__ == "__main__":
    main()
