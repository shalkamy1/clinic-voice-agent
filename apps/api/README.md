# API

NestJS backend. The behaviour is in `docs/ARCHITECTURE.md`, the shapes in `docs/openapi.yaml`.

```
npm install
npm run local
```

`npm run local` makes a `.env` with random secrets when there is none, starts PostgreSQL 18 from npm on port 54329, applies the migrations and starts the API on port 3101. It restarts when the code changes. Ctrl+C stops all of it. The data stays in `.pgdata`; delete that folder to start empty.

Put the `AI_SERVICE_KEY` of this `.env` into `services/ai/.env`. For typing by hand, raise the three `CALL` limits in `.env`.

| Command | Does |
| --- | --- |
| `npm run dev:db` | Only the database |
| `npm run db:migrate` | Only the migrations, on `DATABASE_URL` |
| `npm run dev` | Only the API, with restarts |
| `npm run build`, `npm start` | The compiled API |
| `npm run typecheck`, `npm run lint`, `npm test` | Checks. The tests start their own PostgreSQL on a free port |

A new database change is a new file in `migrations`, such as `002_name.sql`. Never edit one that has been applied.
