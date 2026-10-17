# Architecture

```
React (client) --REST--> Express API (server) --> MongoDB
       ^                       |
       |                       +--HTTP--> FastAPI ML service (inference only)
       +------ Socket.IO ------+
```

| Layer | Responsibility | Milestone |
|-------|----------------|-----------|
| client | Dashboard, board, forms, charts | 4 |
| server | Validation, auth/RBAC, CRUD, aggregation, Socket.IO | 2-4 |
| ml-service | Loads a saved model and serves predictions | 5 |
| pipelines | Offline ingest, audit, train, evaluate | 1, 5 |

Rules:
- Models are trained offline and versioned; never retrained per request.
- Preprocessing is saved with the model so training and inference match.
- Socket.IO connections are authenticated and events are scoped to authorized users.
- Every analytics figure states its definition and denominator.

Only the `pipelines` layer exists so far (Milestone 1).
