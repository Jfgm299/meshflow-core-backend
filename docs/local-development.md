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

## Run the API with Docker Compose

```bash
docker compose --profile api up api
```

The API will use the local PostgreSQL service through Docker networking.
