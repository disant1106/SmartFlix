# SmartFlix interview guide

## Thirty-second project explanation

SmartFlix is a full-stack cinema booking system designed around database correctness. It prevents double booking with expiring holds and transactional locking, makes checkout idempotent, snapshots purchase prices, uses server-side sessions and RBAC, and adds opt-in explainable recommendations and confidence-labelled demand forecasts. It ships with integration tests, containerized setup and CI.

## Questions an interviewer is likely to ask

### How do you prevent two users booking the same seat?

The hold service locks physical seat rows in a transaction and creates a unique `(show_id, screen_seat_id)` hold item. Checkout locks the hold again, verifies it is active and unexpired, and inserts a unique order-seat record. A conflicting transaction cannot commit the same show seat.

### Why do you need idempotency if the transaction is atomic?

Atomicity prevents partial writes, but it does not prevent a client retry after a successful response is lost. The per-user idempotency key returns the previously committed order for that retry.

### Why snapshot prices instead of joining the current movie and food price?

Catalogue prices can change. Order snapshots preserve what the customer actually purchased and make refunds, invoices and audits historically correct.

### Is the seat recommender really machine learning?

Initially no; it is an explainable deterministic scorer. SmartFlix records anonymous acceptance outcomes and only adjusts bounded weights after a minimum sample size. The UI reports whether learned weighting was applied.

### How do recommendations handle a new user?

Explicit onboarding preferences solve cold start. Without preferences or consented events, ranking falls back to catalogue rating and aggregate booking popularity.

### How trustworthy is demand forecasting?

It is a weighted baseline using current reservations, movie/theatre booking history, recent interest, rating and show timing. Each forecast publishes its sample size and low/medium/high confidence. It is decision support, not an asserted probability model.

### What would you change for production scale?

Move rate limiting and sessions to Redis, use a managed database with replicas/backups, adopt a versioned migration tool, add a real payment provider/webhooks, publish metrics and traces, bundle frontend assets under a strict CSP, and run the application behind TLS and a trusted proxy.

### What was the most important architectural improvement?

Replacing one booking row containing comma-separated seats with normalized physical seats, holds, order-seat snapshots and atomic order creation. That change made concurrency, refunds, analytics and referential integrity tractable.
