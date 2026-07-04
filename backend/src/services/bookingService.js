const crypto = require('crypto');
const AppError = require('../utils/AppError');
const { queueNotification } = require('./notificationService');

const HOLD_MINUTES = 5;
const CONVENIENCE_FEE = 20;
const CONVENIENCE_TAX_RATE = 0.18;
const categoryMultipliers = { Silver: 1, Gold: 1.5, Platinum: 2 };

function calculateSeatPrice(basePrice, category) {
    const multiplier = categoryMultipliers[category];
    if (!Number.isFinite(Number(basePrice)) || !multiplier) throw new AppError(400, 'Invalid seat pricing data');
    return Math.round(Number(basePrice) * multiplier);
}

function roundMoney(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

async function calculateDiscount(conn, userId, rawCode, subtotal) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return { code: null, amount: 0 };
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new AppError(400, 'Coupon code is invalid');
    const [rows] = await conn.query(`
        SELECT * FROM coupons
        WHERE code = ? AND is_active = TRUE AND starts_at <= NOW() AND expires_at > NOW()
        FOR UPDATE
    `, [code]);
    if (!rows.length) throw new AppError(400, 'Coupon is invalid or expired');
    const coupon = rows[0];
    if (subtotal < Number(coupon.minimum_subtotal)) throw new AppError(400, `Coupon requires a minimum subtotal of ₹${coupon.minimum_subtotal}`);
    const [[usage]] = await conn.query(`
        SELECT
            SUM(status = 'used') total_used,
            SUM(status = 'used' AND user_id = ?) user_used
        FROM coupon_redemptions WHERE code = ?
    `, [userId, code]);
    if (coupon.total_usage_limit && Number(usage.total_used || 0) >= Number(coupon.total_usage_limit)) throw new AppError(409, 'Coupon usage limit has been reached');
    if (Number(usage.user_used || 0) >= Number(coupon.per_user_limit)) throw new AppError(409, 'Coupon has already been used by this account');
    let amount = coupon.discount_type === 'percent'
        ? subtotal * Number(coupon.discount_value) / 100
        : Number(coupon.discount_value);
    if (coupon.max_discount !== null) amount = Math.min(amount, Number(coupon.max_discount));
    return { code, amount: roundMoney(Math.min(amount, subtotal)) };
}

async function cleanupExpiredHolds(conn) {
    const [expired] = await conn.query(`
        SELECT hold_id FROM seat_holds
        WHERE status = 'active' AND expires_at <= NOW()
        FOR UPDATE
    `);
    if (!expired.length) return;
    const ids = expired.map(row => row.hold_id);
    const placeholders = ids.map(() => '?').join(',');
    await conn.query(`DELETE FROM seat_hold_items WHERE hold_id IN (${placeholders})`, ids);
    await conn.query(`UPDATE seat_holds SET status = 'expired' WHERE hold_id IN (${placeholders})`, ids);
}

async function createHoldOnce(pool, userId, showId, seatNumbers) {
    if (!Number.isInteger(Number(showId)) || Number(showId) <= 0) throw new AppError(400, 'Valid show_id is required');
    if (!Array.isArray(seatNumbers) || !seatNumbers.length || seatNumbers.length > 8) {
        throw new AppError(400, 'Select between 1 and 8 seats');
    }
    const normalized = [...new Set(seatNumbers.map(value => String(value).trim().toUpperCase()))];
    if (normalized.length !== seatNumbers.length || normalized.some(value => !/^[A-Z]+\d{1,3}$/.test(value))) {
        throw new AppError(400, 'Seat selection is invalid');
    }

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        await cleanupExpiredHolds(conn);
        const [shows] = await conn.query(`
            SELECT show_id, screen_id, starts_at FROM shows
            WHERE show_id = ? AND status = 'scheduled' AND starts_at > NOW()
            FOR UPDATE
        `, [showId]);
        if (!shows.length) throw new AppError(404, 'Upcoming show not found');

        const placeholders = normalized.map(() => '?').join(',');
        const [seats] = await conn.query(`
            SELECT screen_seat_id, seat_number
            FROM screen_seats
            WHERE screen_id = ? AND seat_number IN (${placeholders})
            FOR UPDATE
        `, [shows[0].screen_id, ...normalized]);
        if (seats.length !== normalized.length) throw new AppError(400, 'One or more selected seats do not exist');

        const [booked] = await conn.query(`
            SELECT seat_number FROM booking
            WHERE show_id = ? AND seat_number IN (${placeholders})
            UNION
            SELECT os.seat_number FROM order_seats os
            JOIN orders o ON o.order_id = os.order_id
            WHERE os.show_id = ? AND os.seat_number IN (${placeholders}) AND o.status = 'confirmed'
        `, [showId, ...normalized, showId, ...normalized]);
        if (booked.length) throw new AppError(409, `Seat ${booked[0].seat_number} is already booked`);

        const holdId = crypto.randomUUID();
        await conn.query(`
            INSERT INTO seat_holds (hold_id, user_id, show_id, expires_at)
            VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))
        `, [holdId, userId, showId, HOLD_MINUTES]);
        await conn.query(
            'INSERT INTO seat_hold_items (hold_id, show_id, screen_seat_id) VALUES ?',
            [seats.map(seat => [holdId, showId, seat.screen_seat_id])]
        );
        const [rows] = await conn.query('SELECT expires_at FROM seat_holds WHERE hold_id = ?', [holdId]);
        await conn.commit();
        return { hold_id: holdId, show_id: Number(showId), seats: normalized, expires_at: rows[0].expires_at, hold_minutes: HOLD_MINUTES };
    } catch (error) {
        await conn.rollback();
        if (error.code === 'ER_DUP_ENTRY' && !(error instanceof AppError)) {
            throw new AppError(409, 'One or more seats are currently held by another customer');
        }
        throw error;
    } finally {
        conn.release();
    }
}

async function getOrderByIdempotency(conn, userId, idempotencyKey) {
    const [rows] = await conn.query(`
        SELECT o.order_id, o.public_id, o.status, o.seats_total, o.food_total, o.total_amount,
               o.subtotal, o.discount_amount, o.convenience_fee, o.tax_amount,
               op.payment_mode, op.status payment_status
        FROM orders o LEFT JOIN order_payments op ON op.order_id = o.order_id
        WHERE o.user_id = ? AND o.idempotency_key = ?
    `, [userId, idempotencyKey]);
    if (!rows.length) return null;
    const [seats] = await conn.query('SELECT seat_number, seat_category, unit_price FROM order_seats WHERE order_id = ? ORDER BY seat_number', [rows[0].order_id]);
    return { ...rows[0], seats };
}

async function createOrderOnce(pool, userId, input) {
    const holdId = String(input.hold_id || '');
    const idempotencyKey = String(input.idempotency_key || '').trim();
    const paymentMode = String(input.payment_mode || 'UPI');
    const couponCode = input.coupon_code;
    const foodItems = input.food_items || [];
    if (!/^[0-9a-f-]{36}$/i.test(holdId)) throw new AppError(400, 'Valid hold_id is required');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(idempotencyKey)) throw new AppError(400, 'Valid idempotency_key is required');
    if (!['UPI', 'Card', 'Net Banking'].includes(paymentMode)) throw new AppError(400, 'Unsupported payment mode');
    if (!Array.isArray(foodItems) || foodItems.length > 20 || foodItems.some(item => !Number.isInteger(Number(item.item_id)) || Number(item.item_id) <= 0 || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1 || Number(item.quantity) > 20)) {
        throw new AppError(400, 'Invalid food selection');
    }
    if (new Set(foodItems.map(item => Number(item.item_id))).size !== foodItems.length) throw new AppError(400, 'Duplicate food items are not allowed');

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const existing = await getOrderByIdempotency(conn, userId, idempotencyKey);
        if (existing) { await conn.commit(); return { ...existing, idempotent_replay: true }; }
        await cleanupExpiredHolds(conn);
        const [holds] = await conn.query(`
            SELECT hold_id, show_id, expires_at FROM seat_holds
            WHERE hold_id = ? AND user_id = ? AND status = 'active' AND expires_at > NOW()
            FOR UPDATE
        `, [holdId, userId]);
        if (!holds.length) throw new AppError(409, 'Seat hold has expired or is unavailable');

        const [seats] = await conn.query(`
            SELECT shi.screen_seat_id, ss.seat_number, ss.seat_category,
                   ROUND(m.base_price * sh.price_multiplier) base_price
            FROM seat_hold_items shi
            JOIN screen_seats ss ON ss.screen_seat_id = shi.screen_seat_id
            JOIN shows sh ON sh.show_id = shi.show_id
            JOIN movies m ON m.movie_id = sh.movie_id
            WHERE shi.hold_id = ?
            ORDER BY ss.row_label, ss.seat_index
            FOR UPDATE
        `, [holdId]);
        if (!seats.length) throw new AppError(409, 'Seat hold has no active seats');

        const [unavailable] = await conn.query(`
            SELECT os.seat_number FROM order_seats os JOIN orders o ON o.order_id = os.order_id
            WHERE os.show_id = ? AND os.screen_seat_id IN (?) AND o.status = 'confirmed'
            UNION
            SELECT b.seat_number FROM booking b WHERE b.show_id = ? AND b.seat_number IN (?)
        `, [holds[0].show_id, seats.map(seat => seat.screen_seat_id), holds[0].show_id, seats.map(seat => seat.seat_number)]);
        if (unavailable.length) throw new AppError(409, `Seat ${unavailable[0].seat_number} was already booked`);

        const pricedSeats = seats.map(seat => ({
            ...seat,
            unit_price: calculateSeatPrice(seat.base_price, seat.seat_category)
        }));
        const seatsTotal = pricedSeats.reduce((sum, seat) => sum + seat.unit_price, 0);

        let pricedFood = [];
        if (foodItems.length) {
            const ids = foodItems.map(item => Number(item.item_id));
            const [foodRows] = await conn.query('SELECT item_id, name, price, stock_quantity, is_active FROM food_items WHERE item_id IN (?) FOR UPDATE', [ids]);
            if (foodRows.length !== ids.length) throw new AppError(400, 'One or more food items are unavailable');
            const byId = new Map(foodRows.map(item => [Number(item.item_id), item]));
            pricedFood = foodItems.map(item => ({ ...byId.get(Number(item.item_id)), quantity: Number(item.quantity) }));
            const unavailableFood = pricedFood.find(item => !item.is_active || Number(item.stock_quantity) < item.quantity);
            if (unavailableFood) throw new AppError(409, `${unavailableFood.name} does not have enough stock`);
        }
        const foodTotal = pricedFood.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0);
        const subtotal = roundMoney(seatsTotal + foodTotal);
        const discount = await calculateDiscount(conn, userId, couponCode, subtotal);
        const convenienceFee = CONVENIENCE_FEE;
        const taxAmount = roundMoney(convenienceFee * CONVENIENCE_TAX_RATE);
        const totalAmount = roundMoney(subtotal - discount.amount + convenienceFee + taxAmount);
        const publicId = crypto.randomUUID();
        const [orderResult] = await conn.query(`
            INSERT INTO orders
                (public_id, user_id, hold_id, idempotency_key, status, seats_total, food_total,
                 subtotal, discount_amount, convenience_fee, tax_amount, total_amount)
            VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)
        `, [publicId, userId, holdId, idempotencyKey, seatsTotal, foodTotal, subtotal,
            discount.amount, convenienceFee, taxAmount, totalAmount]);
        const orderId = orderResult.insertId;
        await conn.query(`
            INSERT INTO order_seats
                (order_id, show_id, screen_seat_id, seat_number, seat_category, unit_price)
            VALUES ?
        `, [pricedSeats.map(seat => [orderId, holds[0].show_id, seat.screen_seat_id, seat.seat_number, seat.seat_category, seat.unit_price])]);
        if (pricedFood.length) {
            await conn.query(`
                INSERT INTO order_food (order_id, item_id, item_name, unit_price, quantity) VALUES ?
            `, [pricedFood.map(item => [orderId, item.item_id, item.name, item.price, item.quantity])]);
            for (const item of pricedFood) {
                await conn.query('UPDATE food_items SET stock_quantity = stock_quantity - ? WHERE item_id = ?', [item.quantity, item.item_id]);
            }
        }
        await conn.query(`
            INSERT INTO order_payments
                (order_id, provider, provider_reference, payment_mode, status, amount)
            VALUES (?, 'mock', ?, ?, 'paid', ?)
        `, [orderId, crypto.randomUUID(), paymentMode, totalAmount]);
        if (discount.code) {
            await conn.query(`
                INSERT INTO coupon_redemptions (code, order_id, user_id, discount_amount)
                VALUES (?, ?, ?, ?)
            `, [discount.code, orderId, userId, discount.amount]);
        }
        await conn.query("UPDATE orders SET status = 'confirmed' WHERE order_id = ?", [orderId]);
        await conn.query(`
            INSERT INTO order_events (order_id, actor_user_id, event_type, metadata)
            VALUES (?, ?, 'created', ?), (?, ?, 'confirmed', ?)
        `, [orderId, userId, JSON.stringify({ hold_id: holdId }), orderId, userId, JSON.stringify({ payment_mode: paymentMode })]);
        const [[user]] = await conn.query('SELECT email FROM users WHERE user_id = ?', [userId]);
        await queueNotification(conn, {
            userId, orderId, recipient: user.email, template: 'order_confirmed',
            payload: { public_id: publicId, seats: pricedSeats.map(seat => seat.seat_number), total_amount: totalAmount, coupon_code: discount.code }
        });
        await conn.query('DELETE FROM seat_hold_items WHERE hold_id = ?', [holdId]);
        await conn.query("UPDATE seat_holds SET status = 'converted' WHERE hold_id = ?", [holdId]);
        await conn.commit();
        return {
            order_id: orderId, public_id: publicId, status: 'confirmed', payment_status: 'paid',
            payment_mode: paymentMode, seats_total: seatsTotal, food_total: foodTotal,
            subtotal, discount_amount: discount.amount, convenience_fee: convenienceFee,
            tax_amount: taxAmount, total_amount: totalAmount, coupon_code: discount.code,
            seats: pricedSeats.map(seat => ({ seat_number: seat.seat_number, seat_category: seat.seat_category, unit_price: seat.unit_price }))
        };
    } catch (error) {
        await conn.rollback();
        if (error.code === 'ER_DUP_ENTRY' && !(error instanceof AppError)) {
            const existing = await getOrderByIdempotency(conn, userId, idempotencyKey);
            if (existing) return { ...existing, idempotent_replay: true };
            throw new AppError(409, 'One or more seats were booked concurrently');
        }
        throw error;
    } finally {
        conn.release();
    }
}

async function releaseHold(pool, userId, holdId) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [result] = await conn.query("UPDATE seat_holds SET status = 'released' WHERE hold_id = ? AND user_id = ? AND status = 'active'", [holdId, userId]);
        if (!result.affectedRows) throw new AppError(404, 'Active hold not found');
        await conn.query('DELETE FROM seat_hold_items WHERE hold_id = ?', [holdId]);
        await conn.commit();
    } catch (error) {
        await conn.rollback(); throw error;
    } finally { conn.release(); }
}

function isRetryableTransactionError(error) {
    return error?.code === 'ER_LOCK_DEADLOCK' || error?.code === 'ER_LOCK_WAIT_TIMEOUT';
}

async function withTransactionRetry(operation, attempts = 3) {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
        try {
            return await operation();
        } catch (error) {
            lastError = error;
            if (!isRetryableTransactionError(error) || attempt === attempts - 1) throw error;
            await new Promise(resolve => setTimeout(resolve, 30 * (attempt + 1)));
        }
    }
    throw lastError;
}

function createHold(pool, userId, showId, seatNumbers) {
    return withTransactionRetry(() => createHoldOnce(pool, userId, showId, seatNumbers));
}

function createOrder(pool, userId, input) {
    return withTransactionRetry(() => createOrderOnce(pool, userId, input));
}

module.exports = { calculateSeatPrice, createHold, createOrder, releaseHold };
