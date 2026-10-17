# PulseOps — Predictive Incident Analytics Platform

A full-stack incident management system with a transparent, carefully evaluated
classical-ML analytics layer.

> **Principle:** the issue-management workflow is the application layer; the
> differentiator is a reproducible data-science pipeline. No incidents, model
> metrics or business impact are fabricated. Synthetic data is always labelled.

## Status

| Milestone | Scope | Status |
|-----------|-------|--------|
| 1 | Scaffold, data schema, quality audit, synthetic demo data | **Done** |
| 2 | Incident lifecycle API (Express + MongoDB), auth, audit history | Planned |
| 3 | Socket.IO real-time updates with authorization | Planned |
| 4 | Analytics endpoints and React dashboard | Planned |
| 5 | Resolution-time model vs. median baseline | Planned |
| 6 | Tests, deployment, screenshots, real measured results | Planned |

No model has been trained yet, so this README reports **no** model metrics.

## Stack

- Frontend: React + JavaScript (Vite)
- Backend: Node.js + Express REST API, Socket.IO
- Database: MongoDB
- ML / data: Python, Pandas, NumPy, scikit-learn, Matplotlib (FastAPI for inference, later)

## Repository layout

```
client/        React frontend (Milestone 4)
server/        Express API + Socket.IO (Milestones 2-3)
ml-service/    FastAPI inference service (Milestone 5)
pipelines/     Schema validation, synthetic data generator, data audit
notebooks/     Audit / EDA / modelling notebooks
data/          Local data (git-ignored); see data/README.md
models/        Model artifacts or reproduction steps
tests/         Pytest suite for the data pipeline
docs/          Architecture, data dictionary, dataset provenance
```

## Milestone 1: run it

Requires Python 3.10+.

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r pipelines/requirements.txt

# 1. Generate clearly-labelled SYNTHETIC demo data (seeded, reproducible)
python -m pipelines.generate_synthetic --n 2000 --seed 42 --out data/synthetic_incidents.csv

# 2. Validate against the schema and produce the data-quality report
python -m pipelines.audit --input data/synthetic_incidents.csv --out-dir reports/synthetic

# 3. Run the tests
pytest
```

The audit writes `audit.json` and `audit.md` to the output directory.

## Data provenance

Milestone 1 uses **synthetic data only**, for developing the UI and API flows.
It must **not** be used to claim real-world predictive performance. Before any
model is reported, a licensed real dataset (or an authorized, anonymized export)
must be ingested; see [docs/dataset_provenance.md](docs/dataset_provenance.md).

## Key definitions

- **Resolution time** = `closed_at - created_at`, in hours, for incidents that
  have been closed. Open incidents are **right-censored**, not zero-duration.
- Full field definitions: [docs/data_dictionary.md](docs/data_dictionary.md).

## Limitations (so far)

- Only synthetic data exists in the repo; any figure derived from it is a
  property of the generator, not of real incidents.
- No model, API or UI is implemented yet.
