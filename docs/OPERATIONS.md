# SmartFlix operations runbook

## Reproducible local deployment

```bash
docker compose up --build
```

The database is health-checked, baseline data is seeded only when the catalogue is empty, all additive migrations run, poster assets are validated, and then the application starts on `http://localhost:3000`.

Stop services without deleting data:

```bash
docker compose down
```

Delete the local demo database volume and rebuild from scratch:

```bash
docker compose down -v
docker compose up --build
```

Use non-demo secrets outside a local machine:

```bash
SMARTFLIX_ROOT_PASSWORD='...' SMARTFLIX_DB_PASSWORD='...' docker compose up --build
```

## Health and readiness

- `GET /api/health` reports process health, version, environment, commit and uptime.
- `GET /api/ready` checks database connectivity and returns `503` when unavailable.
- Container health uses readiness, so traffic is not sent to an application without a database connection.

## Verification

From `backend/`:

```bash
npm run verify
```

This performs syntax checks, validates every poster/cache source, runs unit and MySQL integration tests, and audits production dependencies.

## Database changes

Run migrations in order:

```bash
npm run migrate:phase2
npm run migrate:phase3
npm run migrate:phase7
npm run migrate:phase9
```

The migration scripts are additive and safe to rerun. Back up a real database before schema changes; the baseline `schema.sql` is destructive and is intended only for a new demo environment.

## Poster maintenance

```bash
npm run posters:sync
npm run posters:validate
```

`posters:sync` is an offline maintenance task. Runtime traffic uses only local files and never calls TMDB. Review imagery rights before commercial use.

## Backup and restore example

```bash
mysqldump --single-transaction -u smartflix -p smart_movie_booking > smartflix-backup.sql
mysql -u smartflix -p smart_movie_booking < smartflix-backup.sql
```

Never commit `.env`, SQL dumps, production logs or customer data.
