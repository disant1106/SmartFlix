# SmartFlix architecture

SmartFlix is a server-rendered static frontend backed by an Express API and MySQL. The browser never supplies authoritative prices, seat availability or user identity.

```mermaid
flowchart LR
    Browser["Browser: HTML, CSS, JavaScript"] -->|"HTTPS / JSON + HttpOnly session"| API["Express API"]
    API --> Auth["Authentication and RBAC"]
    API --> Catalog["Catalogue and natural search"]
    API --> Booking["Hold and order services"]
    API --> Recs["Explainable recommendation services"]
    API --> Admin["Admin analytics and demand forecast"]
    Auth --> DB[(MySQL)]
    Catalog --> DB
    Booking --> DB
    Recs --> DB
    Admin --> DB
    PosterSync["Offline poster sync"] --> TMDB["TMDB public catalogue"]
    PosterSync --> Assets["Local sourced poster cache"]
    Assets --> Browser
```

## Booking consistency boundary

1. The authenticated user requests a five-minute hold.
2. The service locks the requested show seats and rejects conflicts.
3. Checkout locks the hold, prices seats and food from database values, validates stock and applies the coupon.
4. Order, seat snapshots, food snapshots, inventory, payment simulation and audit events commit in one transaction.
5. The idempotency key makes a retried checkout return the original order rather than charge twice.

## Recommendation boundary

- Movie ranking uses explicit opt-in preferences, booking history and consented interaction events.
- Every result returns a human-readable reason.
- Guests and opted-out users receive a catalogue/popularity fallback.
- Seat selection stays deterministic until at least 20 completed outcomes exist; aggregate acceptance then adjusts bounded preference weights.
- Demand forecasts expose their sample size and confidence and are never treated as guarantees.

## Trust boundaries

- Session tokens are random, stored only as SHA-256 hashes and delivered using `HttpOnly; SameSite=Strict` cookies.
- Mutations reject cross-origin browser requests.
- Admin routes require server-validated RBAC.
- Prices, totals, availability and role claims from the browser are ignored.
- Production startup rejects blank database passwords and root database accounts.
- Poster hotlinks are converted into validated local assets with a source manifest and fallback.

## Known production gaps

- The payment provider and notification delivery remain simulated.
- The in-memory authentication rate limiter should move to Redis for multiple application instances.
- Migrations are sequential scripts rather than a versioned migration framework.
- Forecast confidence is intentionally low until real traffic produces sufficient samples.
- Static inline scripts/styles should be bundled before adopting a strict CSP without `unsafe-inline`.
