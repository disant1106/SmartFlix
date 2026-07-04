const QRCode = require('qrcode');
const AppError = require('../utils/AppError');
const { queueNotification } = require('./notificationService');

async function getOrderDetails(pool, userId, publicId, allowAdmin = false) {
    const values = [publicId];
    let userClause = '';
    if (!allowAdmin) { userClause = ' AND o.user_id = ?'; values.push(userId); }
    const [orders] = await pool.query(`
        SELECT o.order_id, o.public_id, o.user_id, o.status, o.currency, o.seats_total,
               o.food_total, o.subtotal, o.discount_amount, o.convenience_fee, o.tax_amount,
               o.total_amount, o.created_at, o.cancelled_at, o.cancellation_reason,
               op.payment_mode, op.status payment_status, op.provider_reference, op.refunded_at,
               u.name user_name, u.email
        FROM orders o JOIN users u ON u.user_id = o.user_id
        LEFT JOIN order_payments op ON op.order_id = o.order_id
        WHERE o.public_id = ?${userClause}
    `, values);
    if (!orders.length) throw new AppError(404, 'Order not found');
    const order = orders[0];
    const [seats] = await pool.query(`
        SELECT os.seat_number, os.seat_category, os.unit_price, sh.show_id, sh.starts_at,
               m.movie_name, t.theatre_name, t.location, t.city, sc.screen_name
        FROM order_seats os JOIN shows sh ON sh.show_id = os.show_id
        JOIN movies m ON m.movie_id = sh.movie_id JOIN theatre t ON t.theatre_id = sh.theatre_id
        JOIN screens sc ON sc.screen_id = sh.screen_id
        WHERE os.order_id = ? ORDER BY os.seat_number
    `, [order.order_id]);
    const [food] = await pool.query('SELECT item_id, item_name, unit_price, quantity FROM order_food WHERE order_id = ? ORDER BY item_name', [order.order_id]);
    const [events] = await pool.query('SELECT event_type, metadata, created_at FROM order_events WHERE order_id = ? ORDER BY created_at, event_id', [order.order_id]);
    return { ...order, seats, food_items: food, events };
}

async function cancelOrder(pool, userId, publicId, reason = 'Cancelled by user') {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [orders] = await conn.query(`
            SELECT o.order_id, o.user_id, o.status, o.total_amount, u.email, MIN(sh.starts_at) starts_at
            FROM orders o JOIN users u ON u.user_id = o.user_id
            JOIN order_seats os ON os.order_id = o.order_id JOIN shows sh ON sh.show_id = os.show_id
            WHERE o.public_id = ? AND o.user_id = ?
            GROUP BY o.order_id, o.user_id, o.status, o.total_amount, u.email
            FOR UPDATE
        `, [publicId, userId]);
        if (!orders.length) throw new AppError(404, 'Order not found');
        const order = orders[0];
        if (order.status !== 'confirmed') throw new AppError(409, 'Only confirmed orders can be cancelled');
        if (new Date(order.starts_at).getTime() <= Date.now() + 2 * 60 * 60 * 1000) {
            throw new AppError(409, 'Cancellation closes two hours before showtime');
        }
        const safeReason = String(reason || 'Cancelled by user').trim().slice(0, 255);
        await conn.query("UPDATE orders SET status = 'cancelled', cancelled_at = NOW(), cancellation_reason = ? WHERE order_id = ?", [safeReason, order.order_id]);
        await conn.query("UPDATE order_payments SET status = 'refunded', refunded_at = NOW() WHERE order_id = ? AND status = 'paid'", [order.order_id]);
        await conn.query("UPDATE coupon_redemptions SET status = 'reversed', reversed_at = NOW() WHERE order_id = ? AND status = 'used'", [order.order_id]);
        const [food] = await conn.query('SELECT item_id, quantity FROM order_food WHERE order_id = ? FOR UPDATE', [order.order_id]);
        for (const item of food) await conn.query('UPDATE food_items SET stock_quantity = stock_quantity + ? WHERE item_id = ?', [item.quantity, item.item_id]);
        await conn.query(`
            INSERT INTO order_events (order_id, actor_user_id, event_type, metadata)
            VALUES (?, ?, 'cancelled', ?), (?, ?, 'refund_recorded', ?)
        `, [order.order_id, userId, JSON.stringify({ reason: safeReason }), order.order_id, userId, JSON.stringify({ amount: Number(order.total_amount), provider: 'mock' })]);
        await queueNotification(conn, {
            userId, orderId: order.order_id, recipient: order.email, template: 'order_cancelled',
            payload: { public_id: publicId, refund_amount: Number(order.total_amount) }
        });
        await conn.commit();
        return { public_id: publicId, status: 'cancelled', payment_status: 'refunded', refund_amount: Number(order.total_amount) };
    } catch (error) {
        await conn.rollback(); throw error;
    } finally { conn.release(); }
}

async function generateTicket(pool, userId, publicId) {
    const order = await getOrderDetails(pool, userId, publicId);
    if (order.status !== 'confirmed') throw new AppError(409, 'Ticket is not active');
    const firstSeat = order.seats[0];
    const payload = JSON.stringify({ ticket: order.public_id, show_id: firstSeat.show_id, user_id: order.user_id });
    const qr_data_url = await QRCode.toDataURL(payload, { width: 280, margin: 2, errorCorrectionLevel: 'M' });
    await pool.query("INSERT INTO order_events (order_id, actor_user_id, event_type, metadata) VALUES (?, ?, 'ticket_viewed', ?)", [order.order_id, userId, JSON.stringify({})]);
    return { order, qr_data_url };
}

module.exports = { cancelOrder, generateTicket, getOrderDetails };
