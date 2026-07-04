# Phases 3–5: Data model, checkout and backend architecture

## Booking model

SmartFlix now separates the physical auditorium layout from per-show inventory:

- `screens` belong to theatres.
- `screen_seats` define a reusable seat layout for each screen.
- `shows` reference one screen and one `starts_at` timestamp.
- `seat_holds` and `seat_hold_items` reserve up to eight seats for five minutes.
- `orders` represent one customer checkout.
- `order_seats` store all seats and their purchase-time prices.
- `order_food` stores food names, prices and quantities at purchase time.
- `order_payments` records the explicit mock-payment state.

Legacy `booking`, `payment` and per-show `seats` rows remain readable so existing
data is preserved. New checkout operations write only to the normalized model.

## Atomic checkout flow

1. The browser requests one hold for every selected seat.
2. The API removes expired hold items and locks the show and physical seats.
3. A database uniqueness constraint permits only one active hold for a show/seat.
4. The browser submits the hold, food choices and an idempotency key once.
5. One transaction recalculates all prices, inserts the order, seats, food and
   mock payment, confirms the order, and consumes the hold.
6. Deadlocks and lock timeouts receive bounded retries.

Replaying the same `(user, idempotency_key)` returns the original order rather
than charging or booking twice.

## Backend boundaries

```text
server.js
  └─ src/app.js
      ├─ middleware/auth.js
      ├─ routes/auth.js
      ├─ routes/catalog.js
      ├─ routes/bookings.js
      └─ routes/admin.js
           ├─ services/bookingService.js
           ├─ services/seatService.js
           └─ services/recommendationService.js
```

Routes handle HTTP concerns, services own transactions and business rules, and
the middleware derives identity and authorization from the server-side session.

## Local migration order

For an existing Phase 0–2 database:

```bash
npm run migrate:phase3
```

The migration is additive and idempotent. It assigns legacy shows to screens,
creates physical seat layouts, and leaves historical bookings intact.

