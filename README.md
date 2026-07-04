# SmartFlix — Movie Booking, Personalization & Operations

SmartFlix is a full-stack movie-ticket booking project built around the parts that are easy to get wrong: concurrent seat selection, atomic checkout, expiring holds, idempotency, price snapshots and explainable recommendations. It includes a responsive vanilla-JavaScript client, an Express API, MySQL, locally cached poster assets, automated tests, CI and a reproducible Docker deployment.

## What stands out

- Transactional multi-seat checkout with row locks, deadlock retry and rollback
- Five-minute seat holds that prevent two users from purchasing the same seat
- Idempotent orders, server-calculated totals, coupons, fees, GST and immutable price snapshots
- QR tickets, cancellation, mock refunds, food inventory and an outbox-style notification worker
- An opt-in hybrid movie ranker combining content preferences, behaviour, cosine collaborative filtering, quality and popularity
- Natural-language catalogue search and preference-aware seat recommendations
- Recommendation outcome tracking plus an admin demand forecast and quality metrics
- 105 locally cached, source-attributed movie posters with validation and a bundled fallback
- Role authorization, scrypt password hashing, request IDs, security headers and bounded inputs
- MySQL integration tests, Docker Compose, production configuration guards and GitHub Actions CI

The recommendation layer is deliberately honest: it is a deterministic, explainable ranking system with feedback tracking—not a falsely branded generative-AI model. That makes its decisions testable and gives the project a clean path toward a learned ranker once real interaction data exists.

## Architecture

```mermaid
flowchart LR
    Browser["Responsive web client"] -->|JSON / session cookie| API["Express API"]
    API --> Services["Booking, order, search and recommendation services"]
    Services --> DB[("MySQL 8")]
    Worker["Notification worker"] --> DB
    Browser --> Posters["Local poster cache"]
```

The API serves the static frontend and owns all authorization, validation, prices and booking state. MySQL is the consistency boundary for seat holds and orders. See [Architecture](docs/ARCHITECTURE.md) for the transaction model, trust boundaries and known limitations.

## Stack

| Area | Technology |
|---|---|
| Frontend | HTML5, CSS3, vanilla JavaScript |
| API | Node.js 20+, Express 4 |
| Database | MySQL 8, mysql2 |
| Quality | Node test runner, MySQL integration tests, npm audit |
| Delivery | Docker, Docker Compose, GitHub Actions, Dependabot |

## Run with Docker

The shortest reproducible setup requires only Docker:

```bash
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). Compose creates MySQL, loads the baseline schema, seeds the catalogue, applies every additive migration, validates poster assets and starts the non-root application container.

For a non-local deployment, set strong `SMARTFLIX_ROOT_PASSWORD` and `SMARTFLIX_DB_PASSWORD` values instead of the local defaults. Operational commands and backup notes are in [Operations](docs/OPERATIONS.md).

## Run manually

Prerequisites: Node.js 20+ and MySQL 8+.

```bash
mysql -u root -p < backend/schema.sql
cp backend/.env.example backend/.env
cd backend
npm ci
npm run seed
npm run migrate:phase2
npm run migrate:phase3
npm run migrate:phase7
npm run migrate:phase9
npm run verify
npm start
```

Edit `backend/.env` before running the database commands. The committed poster cache is usable offline; `npm run posters:sync` is only for explicitly refreshing it from TMDB.

Demo accounts:

| Role | Email | Password |
|---|---|---|
| Admin | `admin@smartflix.com` | `admin123` |
| User | `rahul@email.com` | `password123` |

These credentials are seed data for local demonstrations and must not be used in a public deployment.

## Verify the project

```bash
cd backend
npm run verify
```

This runs syntax checks, verifies all poster files and attribution records, executes unit and database-backed integration tests, and audits production dependencies. CI repeats the database bootstrap and also builds the production container.

Health endpoints:

- `GET /api/health` — process, version, environment, commit and uptime
- `GET /api/ready` — database-aware readiness check

## Main API surface

| Area | Endpoints |
|---|---|
| Authentication | `POST /api/register`, `POST /api/login`, `POST /api/logout`, `GET /api/me` |
| Profile | `GET/PATCH /api/profile`, `POST /api/profile/password` |
| Catalogue | `GET /api/movies`, `/api/shows`, `/api/seats`, `/api/theatres`, `/api/cities`, `/api/food` |
| Personalization | `GET/PUT /api/preferences`, `GET /api/recommendations/movies`, `GET /api/movies/search/natural` |
| Seat intelligence | `POST /api/recommendations/seats`, outcome/acceptance updates, legacy deterministic recommendation route |
| Booking | `POST/DELETE /api/holds`, `POST /api/orders`, order detail, ticket and cancellation routes |
| Admin | Revenue, demand forecast, recommendation metrics, scheduling, catalogue and inventory routes |

## Data model

The baseline schema is extended through additive, rerunnable migrations. Important tables include:

- Physical layout: `theatre`, `screens`, `screen_seats`
- Scheduling: `movies`, `shows`
- Consistency: `seat_holds`, `orders`, `order_seats`, `order_payments`
- Commerce: `food_items`, `order_food`, `coupons`, `refunds`
- Operations: `notification_outbox`
- Personalization: `user_preferences`, `user_behavior_events`, `seat_recommendation_events`

`orders` and their child rows preserve purchase-time values instead of depending on mutable catalogue prices. Seat availability is derived from the physical seat, active hold and confirmed order state rather than duplicated as an unsafe global flag.

## Repository map

```text
├── backend/                 Express API, schema, migrations, workers and tests
├── frontend/                Responsive pages, shared client modules and poster cache
├── docs/                    Architecture, operations, interview and phase notes
├── .github/workflows/ci.yml Database-backed CI and container build
├── Dockerfile               Non-root production image with readiness healthcheck
├── docker-compose.yml       App + MySQL + one-shot database setup
└── README.md
```

Useful project notes:

- [Architecture and trade-offs](docs/ARCHITECTURE.md)
- [Hybrid recommender design](docs/HYBRID_RECOMMENDER.md)
- [Operations and deployment](docs/OPERATIONS.md)
- [Interview preparation](docs/INTERVIEW_GUIDE.md)
- [Phase 10 delivery record](docs/PHASE_10.md)
- [Phases 3–5](docs/PHASES_3_TO_5.md) and [Phases 6–7](docs/PHASES_6_AND_7.md)

## Honest production gaps

Payments and refunds are mocked; notifications are queued but no external mail/SMS provider is connected; the frontend still has legacy inline scripts/styles that prevent a strict Content Security Policy; migrations are scripts rather than a versioned migration framework; and the recommendation weights need real traffic and offline evaluation before they can be called machine-learned. These are documented boundaries, not hidden claims.

## Image attribution and licence

Movie imagery is sourced from [TMDB](https://www.themoviedb.org/). This product uses TMDB and the TMDB APIs but is not endorsed, certified or otherwise approved by TMDB. Source URLs are recorded in `frontend/assets/posters/sources.json`; review image rights before commercial deployment.

The application code was developed as an academic DBMS project. Add an explicit software licence before accepting external contributions or redistributing it as an open-source project.
