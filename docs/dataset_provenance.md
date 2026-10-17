# Dataset provenance

## Current data: synthetic only

| Item | Value |
|------|-------|
| Source | `pipelines/generate_synthetic.py` (seeded random generator) |
| Real-world? | **No** |
| Licence | Not applicable; generated in this repository |
| Allowed use | Developing and demoing UI, API and pipeline flows |
| Not allowed | Claiming real-world predictive performance or incident insights |

Generator assumptions (not findings): severity mix 35/40/20/5 %, log-normal
resolution times with per-severity medians of 72/36/12/4 hours, about 8% reopen
rate, incidents still unresolved at the end date left open.

## Real dataset: not yet chosen

Before any model result is reported, one of the following must be ingested and
documented here:

1. A public issue-tracker dataset whose licence and platform terms allow reuse.
2. An open-source project's issue export with creation/closure timestamps,
   respecting access terms and collecting no unnecessary personal data.
3. An anonymized export from a project you are authorized to access.

For the chosen dataset, record: source URL, licence, collection date, schema
mapping to `docs/data_dictionary.md`, known biases, and how personal data was
removed. Do not commit raw data.
