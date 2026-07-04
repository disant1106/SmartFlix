# Phases 6–7: Verification and product completion

## Executable verification

The project uses Node's built-in test runner. The suite covers:

- scrypt password hashing and legacy comparison safety;
- category pricing and contiguous seat recommendations;
- health/request IDs, session authentication and admin authorization;
- single-use password reset tokens;
- concurrent same-seat holds (exactly one winner);
- atomic multi-seat checkout and idempotent replay;
- QR ticket generation;
- cancellation, mock refund and food-stock restoration;
- audit-event and notification-outbox creation.

Run it with:

```bash
cd backend
npm test
```

Integration tests create isolated fixtures and remove them before completion.

## Product additions

- Users can update their name/phone and securely change passwords.
- Reset tokens are SHA-256 hashed, expire after 15 minutes and are single-use.
- Confirmed modern orders expose QR tickets.
- Users can cancel until two hours before showtime; seats are released, food
  inventory is restored and the mock payment becomes `refunded`.
- Order lifecycle changes are stored in `order_events`.
- Confirmation, cancellation and password messages enter a transactional
  notification outbox.
- Food availability is inventory-aware and editable by administrators.
- Checkout snapshots subtotal, coupon discount, convenience fee, GST and final total.
- `FIRST50` is enforced server-side with date, global and per-user limits; a
  cancellation reverses its redemption so it can be used again.
- Admin show cancellation refuses to strand confirmed customer orders.
- Catalogue API search supports genre filters and bounded pagination.

## Notification delivery

No third-party email credentials are committed. Locally, pending messages can
be processed safely with:

```bash
npm run notifications:process
```

This marks messages `simulated`. A production worker can replace that transport
with an email/SMS provider without changing checkout transactions.
