# Local Development

## Requirements

- Node.js 22.13.0 or compatible LTS
- npm
- Docker
- Docker Compose

## Environment

Copy `.env.example` to `.env` for local development and change secrets locally.

Never commit `.env`.

## Start PostgreSQL

```bash
docker compose up -d postgres
```

The local `DATABASE_URL` uses host port `55432` instead of the default `5432` to avoid colliding with an existing PostgreSQL installation on the machine.

## Recommended hot-reload workflow

For day-to-day backend development, run **only PostgreSQL in Docker** and run the NestJS API directly on your machine:

```bash
npm install
npm run dev:env
npm run dev:db
npm run db:migrate
npm run dev:local
```

This uses:

```txt
DATABASE_URL=postgres://meshflow:meshflow@127.0.0.1:55432/meshflow
```

from `.env.example` / `.env` and gives you real hot reload through `nest start --watch`. When code changes, the local Nest process recompiles automatically and the new endpoints are available without rebuilding a Docker image.

If port `3000` is already occupied by the old API container, stop it first:

```bash
docker compose stop api
```

Keep `meshflow-core-postgres` running; that is the dockerized database used by the local API process.

## Run checks

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
```

## Run database integration tests

Database integration tests are opt-in because they require PostgreSQL.

```bash
RUN_DATABASE_INTEGRATION_TESTS=true npm run test:integration
```

## API documentation

When the API is running, Swagger UI is exposed at:

- `http://localhost:3000/docs`
- `http://localhost:3000/docs-json` for the OpenAPI JSON document

The OpenAPI document includes bearer authentication metadata and tags for auth, users, settings, app-store, app lifecycle, gateway, and internal storage endpoints.

Los documentos de planificación del futuro App Jobs Scheduler viven en `docs/app-jobs-scheduler/`.

## Error format

Public HTTP errors use the MeshFlow envelope:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Validation failed",
    "details": [{ "field": "email", "message": "email is required" }],
    "requestId": "..."
  }
}
```

Common codes include `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `REMOTE_APP_UNAVAILABLE`, and `INTERNAL_ERROR`. Responses must not expose stack traces, bearer JWTs, refresh cookies, service tokens, passwords, or database URLs.

## Structured application logs

Application request/error logs are JSON lines. Typical fields include:

- `timestamp`, `level`, `context`, `event`, `message`
- `requestId`, `method`, `path`, `statusCode`, `durationMs`
- `userId` or `appId` when available
- `errorCode` for failures

Sensitive values are redacted before logging, including `Authorization`, `Cookie`, `Set-Cookie`, `mfst_` service tokens, JWT-like strings, password/secret/token/databaseUrl fields, and PostgreSQL URLs.

## Run the API with Docker Compose

The API container is available for container smoke testing:

```bash
docker compose --profile api up api
```

The API will use the local PostgreSQL service through Docker networking.

Important: the API image contains dependencies installed when the image was built. If `package.json` changes, a simple container restart is not enough; the image must be rebuilt. For hot-reload development while dependencies are changing, prefer the local workflow above.
