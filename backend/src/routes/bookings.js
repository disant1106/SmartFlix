const express = require('express');
const pool = require('../../db');
const { authenticate } = require('../middleware/auth');
const asyncHandler = require('../utils/asyncHandler');
const { createHold, createOrder, releaseHold } = require('../services/bookingService');
const { cancelOrder, generateTicket, getOrderDetails } = require('../services/orderService');

const router = express.Router();
router.use(authenticate);

router.post('/holds', asyncHandler(async (req, res) => {
    const hold = await createHold(pool, req.user.user_id, req.body.show_id, req.body.seat_numbers);
    res.status(201).json(hold);
}));

router.delete('/holds/:holdId', asyncHandler(async (req, res) => {
    await releaseHold(pool, req.user.user_id, req.params.holdId);
    res.json({ message: 'Seat hold released' });
}));

router.post('/orders', asyncHandler(async (req, res) => {
    const order = await createOrder(pool, req.user.user_id, req.body);
    res.status(order.idempotent_replay ? 200 : 201).json(order);
}));

router.get('/orders/:publicId', asyncHandler(async (req, res) => {
    res.json(await getOrderDetails(pool, req.user.user_id, req.params.publicId));
}));

router.get('/orders/:publicId/ticket', asyncHandler(async (req, res) => {
    res.json(await generateTicket(pool, req.user.user_id, req.params.publicId));
}));

router.post('/orders/:publicId/cancel', asyncHandler(async (req, res) => {
    res.json(await cancelOrder(pool, req.user.user_id, req.params.publicId, req.body.reason));
}));

router.get('/bookings', asyncHandler(async (req, res) => {
    const [legacy] = await pool.query(`
        SELECT CAST(b.booking_id AS CHAR) booking_id, 'legacy' source, 'confirmed' order_status,
               FALSE can_cancel, m.movie_name, t.theatre_name, t.location,
               DATE_FORMAT(COALESCE(sh.starts_at, CONCAT(sh.show_date, ' 00:00:00')), '%H:%i') show_time,
               DATE(COALESCE(sh.starts_at, sh.show_date)) show_date,
               b.seat_number, b.total_price, p.payment_mode, p.payment_date, b.booking_date
        FROM booking b
        JOIN shows sh ON sh.show_id = b.show_id
        JOIN movies m ON m.movie_id = sh.movie_id
        JOIN theatre t ON t.theatre_id = sh.theatre_id
        LEFT JOIN payment p ON p.booking_id = b.booking_id
        WHERE b.user_id = ?
    `, [req.user.user_id]);
    const [modern] = await pool.query(`
        SELECT o.public_id booking_id, 'modern' source, o.status order_status,
               (o.status = 'confirmed' AND sh.starts_at > DATE_ADD(NOW(), INTERVAL 2 HOUR)) can_cancel,
               m.movie_name, t.theatre_name, t.location,
               TIME_FORMAT(sh.starts_at, '%H:%i') show_time, DATE(sh.starts_at) show_date,
               GROUP_CONCAT(os.seat_number ORDER BY os.seat_number SEPARATOR ', ') seat_number,
               o.total_amount total_price, op.payment_mode, op.created_at payment_date, o.created_at booking_date
        FROM orders o
        JOIN order_seats os ON os.order_id = o.order_id
        JOIN shows sh ON sh.show_id = os.show_id
        JOIN movies m ON m.movie_id = sh.movie_id
        JOIN theatre t ON t.theatre_id = sh.theatre_id
        LEFT JOIN order_payments op ON op.order_id = o.order_id
        WHERE o.user_id = ? AND o.status IN ('confirmed', 'cancelled')
        GROUP BY o.order_id, m.movie_name, t.theatre_name, t.location, sh.starts_at,
                 o.total_amount, op.payment_mode, op.created_at, o.created_at
    `, [req.user.user_id]);
    res.json([...legacy, ...modern].sort((a, b) => new Date(b.booking_date) - new Date(a.booking_date)));
}));

module.exports = router;
