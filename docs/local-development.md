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

```bash
docker compose --profile api up api
```

The API will use the local PostgreSQL service through Docker networking.
