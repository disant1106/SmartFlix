const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../db');
const { createHold, createOrder, releaseHold } = require('../src/services/bookingService');
const { cancelOrder, generateTicket } = require('../src/services/orderService');
const { getSeatsForShow } = require('../src/services/seatService');

async function fixture() {
    const [[user]] = await pool.query("SELECT user_id FROM users WHERE email = 'rahul@email.com'");
    const [[show]] = await pool.query("SELECT show_id FROM shows WHERE status = 'scheduled' AND starts_at > DATE_ADD(NOW(), INTERVAL 3 HOUR) ORDER BY starts_at LIMIT 1");
    assert.ok(user && show, 'Demo user and a show beyond the cancellation cutoff are required');
    const seats = (await getSeatsForShow(pool, show.show_id)).filter(seat => seat.status === 'available').slice(-4);
    assert.equal(seats.length, 4, 'Four available seats are required');
    return { userId: user.user_id, showId: show.show_id, seats: seats.map(seat => seat.seat_number) };
}

async function removeOrderFixture(idempotencyKey) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [orders] = await conn.query('SELECT order_id, hold_id FROM orders WHERE idempotency_key = ?', [idempotencyKey]);
        for (const order of orders) {
            await conn.query('DELETE FROM notification_outbox WHERE order_id = ?', [order.order_id]);
            await conn.query('DELETE FROM order_events WHERE order_id = ?', [order.order_id]);
            await conn.query('DELETE FROM coupon_redemptions WHERE order_id = ?', [order.order_id]);
            await conn.query('DELETE FROM order_payments WHERE order_id = ?', [order.order_id]);
            await conn.query('DELETE FROM order_food WHERE order_id = ?', [order.order_id]);
            await conn.query('DELETE FROM order_seats WHERE order_id = ?', [order.order_id]);
            await conn.query('DELETE FROM orders WHERE order_id = ?', [order.order_id]);
            await conn.query('DELETE FROM seat_holds WHERE hold_id = ?', [order.hold_id]);
        }
        await conn.commit();
    } catch (error) {
        await conn.rollback(); throw error;
    } finally { conn.release(); }
}

test('concurrent hold attempts allow exactly one winner', async () => {
    const data = await fixture();
    const results = await Promise.allSettled([
        createHold(pool, data.userId, data.showId, [data.seats[0]]),
        createHold(pool, data.userId, data.showId, [data.seats[0]])
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter(result => result.status === 'rejected' && result.reason.status === 409).length, 1);
    await releaseHold(pool, data.userId, results.find(result => result.status === 'fulfilled').value.hold_id);
});

test('ticket generation and cancellation record a refund and restore inventory', async () => {
    const data = await fixture();
    const key = `cancel_${Date.now()}`;
    const [[food]] = await pool.query('SELECT item_id, stock_quantity FROM food_items WHERE is_active = TRUE AND stock_quantity > 0 ORDER BY item_id LIMIT 1');
    let hold;
    try {
        hold = await createHold(pool, data.userId, data.showId, [data.seats[3]]);
        const order = await createOrder(pool, data.userId, { hold_id: hold.hold_id, idempotency_key: key, payment_mode: 'Card', coupon_code: 'FIRST50', food_items: [{ item_id: food.item_id, quantity: 1 }] });
        assert.ok(Number(order.discount_amount) > 0);
        assert.ok(Number(order.tax_amount) > 0);
        const ticket = await generateTicket(pool, data.userId, order.public_id);
        assert.match(ticket.qr_data_url, /^data:image\/png;base64,/);
        const cancellation = await cancelOrder(pool, data.userId, order.public_id, 'Integration test cancellation');
        assert.equal(cancellation.status, 'cancelled');
        assert.equal(cancellation.payment_status, 'refunded');
        const [[redemption]] = await pool.query('SELECT status FROM coupon_redemptions WHERE order_id = ?', [order.order_id]);
        assert.equal(redemption.status, 'reversed');
        const [[after]] = await pool.query('SELECT stock_quantity FROM food_items WHERE item_id = ?', [food.item_id]);
        assert.equal(Number(after.stock_quantity), Number(food.stock_quantity));
        const [[audit]] = await pool.query('SELECT COUNT(*) count FROM order_events WHERE order_id = ?', [order.order_id]);
        const [[notifications]] = await pool.query('SELECT COUNT(*) count FROM notification_outbox WHERE order_id = ?', [order.order_id]);
        assert.ok(Number(audit.count) >= 5);
        assert.equal(Number(notifications.count), 2);
    } finally {
        await removeOrderFixture(key);
        if (hold) await pool.query("DELETE FROM seat_holds WHERE hold_id = ? AND status <> 'active'", [hold.hold_id]);
    }
});

test('multi-seat order is atomic and idempotent', async () => {
    const data = await fixture();
    const key = `integration_${Date.now()}`;
    let hold;
    try {
        hold = await createHold(pool, data.userId, data.showId, data.seats.slice(1, 3));
        const first = await createOrder(pool, data.userId, { hold_id: hold.hold_id, idempotency_key: key, payment_mode: 'UPI', food_items: [] });
        const replay = await createOrder(pool, data.userId, { hold_id: hold.hold_id, idempotency_key: key, payment_mode: 'UPI', food_items: [] });
        assert.equal(first.status, 'confirmed');
        assert.equal(first.seats.length, 2);
        assert.equal(replay.order_id, first.order_id);
        assert.equal(replay.idempotent_replay, true);
        const [[count]] = await pool.query('SELECT COUNT(*) count FROM orders WHERE user_id = ? AND idempotency_key = ?', [data.userId, key]);
        assert.equal(Number(count.count), 1);
    } finally {
        await removeOrderFixture(key);
        if (hold) await pool.query("DELETE FROM seat_holds WHERE hold_id = ? AND status <> 'active'", [hold.hold_id]);
    }
});

test.after(async () => pool.end());
