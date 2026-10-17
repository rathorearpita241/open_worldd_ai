# Data dictionary

Source of truth for validation: `pipelines/schema.py`. The Express API must use
the same enums.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `issue_id` | string | yes | Stable unique identifier. Duplicates are a violation. |
| `title` | string | yes | Short summary. |
| `description` | string | no | Free text. Length may be a creation-time feature. |
| `component` | string | yes | Affected component (e.g. `authentication`). |
| `severity` | enum | yes | `low`, `medium`, `high`, `critical`. |
| `status` | enum | yes | `open`, `in_progress`, `resolved`, `closed`. |
| `created_at` | UTC ISO-8601 | yes | When the incident was created. |
| `closed_at` | UTC ISO-8601 | no | When it was resolved/closed. Blank means not closed yet. |
| `reopen_count` | integer >= 0 | yes | Number of times reopened. |
| `labels` | string | no | Pipe-separated labels in CSV; array in MongoDB. |
| `assignee_id` | string | no | Owner. Blank means unassigned. |
| `data_source` | string | no | Provenance tag. `synthetic` marks generated demo data. |

## Validation rules

`missing_issue_id`, `duplicate_issue_id`, `missing_title`, `missing_component`,
`invalid_severity`, `invalid_status`, `invalid_created_at`, `invalid_closed_at`,
`closed_before_created`, `closed_status_without_closed_at`,
`closed_at_without_closed_status`, `invalid_reopen_count`.

## Definitions

- **Resolution time** = `closed_at - created_at` in hours, for closed incidents
  with no schema violations.
- **Censored incident**: one that is not closed at the observation end. Its
  resolution time is unknown, not zero. It is excluded from resolution-time
  statistics and counted separately.
- **Leakage-prone fields** (never usable as creation-time model inputs):
  `closed_at`, final `status`, `reopen_count`, and any post-creation activity.
