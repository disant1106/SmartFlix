const express = require('express');
const pool = require('../../db');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { authenticate, requireAdmin } = require('../middleware/auth');
const { isPositiveInteger } = require('../../security');
const { getDemandForecast } = require('../services/forecastService');

const router = express.Router();
router.use(authenticate, requireAdmin);

function normalizePosterUrl(value) {
    const poster = String(value || '').trim();
    if (!poster) return null;
    if (/^\/assets\/(?:posters\/\d+\.jpg|poster-fallback\.svg)$/.test(poster)) return poster;
    try {
        const parsed = new URL(poster);
        if (parsed.protocol !== 'https:') throw new Error('Poster URL must use HTTPS');
        return parsed.href.slice(0, 2000);
    } catch {
        throw new AppError(400, 'Poster must be a valid HTTPS URL or a SmartFlix poster asset');
    }
}

router.get('/demand-forecast', asyncHandler(async (req, res) => {
    res.json(await getDemandForecast(pool));
}));

router.get('/recommendation-metrics', asyncHandler(async (req, res) => {
    const [[movieMetrics]] = await pool.query(`
        SELECT
            SUM(event_type = 'recommendation_impression') impressions,
            SUM(event_type = 'recommendation_click') clicks
        FROM user_behavior_events
    `);
    const [[seatMetrics]] = await pool.query(`
        SELECT COUNT(*) generated_count, SUM(accepted = TRUE) accepted,
               SUM(accepted = FALSE) rejected, SUM(accepted IS NULL) pending
        FROM seat_recommendation_events
    `);
    const [[hybridMetrics]] = await pool.query(`
        SELECT
            (SELECT COUNT(*) FROM user_preferences WHERE personalization_enabled = TRUE) opted_in_users,
            (SELECT COUNT(DISTINCT user_id) FROM user_behavior_events) behavior_users,
            (SELECT COUNT(*) FROM user_behavior_events) behavior_events,
            (SELECT COUNT(*) FROM (
                SELECT user_id
                FROM (
                    SELECT b.user_id, sh.movie_id FROM booking b JOIN shows sh ON sh.show_id = b.show_id
                    JOIN user_preferences up ON up.user_id = b.user_id AND up.personalization_enabled = TRUE
                    UNION
                    SELECT o.user_id, sh.movie_id FROM orders o
                    JOIN order_seats os ON os.order_id = o.order_id
                    JOIN shows sh ON sh.show_id = os.show_id
                    JOIN user_preferences up ON up.user_id = o.user_id AND up.personalization_enabled = TRUE
                    WHERE o.status = 'confirmed'
                ) histories
                GROUP BY user_id HAVING COUNT(DISTINCT movie_id) >= 2
            ) eligible) collaborative_profiles
    `);
    const impressions = Number(movieMetrics.impressions) || 0;
    const clicks = Number(movieMetrics.clicks) || 0;
    const generated = Number(seatMetrics.generated_count) || 0;
    const accepted = Number(seatMetrics.accepted) || 0;
    res.json({
        movie: { impressions, clicks, click_through_rate: impressions ? Math.round(clicks / impressions * 1000) / 10 : 0 },
        seats: {
            generated, accepted, rejected: Number(seatMetrics.rejected) || 0,
            pending: Number(seatMetrics.pending) || 0,
            acceptance_rate: generated ? Math.round(accepted / generated * 1000) / 10 : 0
        },
        hybrid: {
            model: 'SmartFlix Hybrid Ranker v1',
            algorithm: 'content + behavior + cosine collaborative filtering + popularity',
            opted_in_users: Number(hybridMetrics.opted_in_users) || 0,
            behavior_users: Number(hybridMetrics.behavior_users) || 0,
            behavior_events: Number(hybridMetrics.behavior_events) || 0,
            collaborative_profiles: Number(hybridMetrics.collaborative_profiles) || 0
        }
    });
}));

router.get('/revenue', asyncHandler(async (req, res) => {
    const [totalRows] = await pool.query(`
        SELECT
            (SELECT COALESCE(SUM(total_price), 0) FROM booking) +
            (SELECT COALESCE(SUM(total_amount), 0) FROM orders WHERE status = 'confirmed') total
    `);
    const [byMovie] = await pool.query(`
        SELECT m.movie_name,
               (SELECT COUNT(*) FROM booking b JOIN shows s ON s.show_id = b.show_id WHERE s.movie_id = m.movie_id) +
               (SELECT COUNT(DISTINCT o.order_id) FROM orders o JOIN order_seats os ON os.order_id = o.order_id JOIN shows s ON s.show_id = os.show_id WHERE s.movie_id = m.movie_id AND o.status = 'confirmed') total_bookings,
               (SELECT COALESCE(SUM(b.total_price), 0) FROM booking b JOIN shows s ON s.show_id = b.show_id WHERE s.movie_id = m.movie_id) +
               (SELECT COALESCE(SUM(os.unit_price), 0) FROM order_seats os JOIN orders o ON o.order_id = os.order_id JOIN shows s ON s.show_id = os.show_id WHERE s.movie_id = m.movie_id AND o.status = 'confirmed') revenue
        FROM movies m ORDER BY revenue DESC, m.movie_name
    `);
    const [byTheatre] = await pool.query(`
        SELECT t.theatre_name,
               (SELECT COUNT(*) FROM booking b JOIN shows s ON s.show_id = b.show_id WHERE s.theatre_id = t.theatre_id) +
               (SELECT COUNT(DISTINCT o.order_id) FROM orders o JOIN order_seats os ON os.order_id = o.order_id JOIN shows s ON s.show_id = os.show_id WHERE s.theatre_id = t.theatre_id AND o.status = 'confirmed') total_bookings,
               (SELECT COALESCE(SUM(b.total_price), 0) FROM booking b JOIN shows s ON s.show_id = b.show_id WHERE s.theatre_id = t.theatre_id) +
               (SELECT COALESCE(SUM(os.unit_price), 0) FROM order_seats os JOIN orders o ON o.order_id = os.order_id JOIN shows s ON s.show_id = os.show_id WHERE s.theatre_id = t.theatre_id AND o.status = 'confirmed') revenue
        FROM theatre t ORDER BY revenue DESC, t.theatre_name
    `);
    const [legacyRecent] = await pool.query(`
        SELECT CAST(b.booking_id AS CHAR) booking_id, u.name user_name, m.movie_name,
               b.seat_number, b.total_price, b.booking_date
        FROM booking b JOIN users u ON u.user_id = b.user_id
        JOIN shows s ON s.show_id = b.show_id JOIN movies m ON m.movie_id = s.movie_id
        ORDER BY b.booking_date DESC LIMIT 10
    `);
    const [modernRecent] = await pool.query(`
        SELECT o.public_id booking_id, u.name user_name, m.movie_name,
               GROUP_CONCAT(os.seat_number ORDER BY os.seat_number SEPARATOR ', ') seat_number,
               o.total_amount total_price, o.created_at booking_date
        FROM orders o JOIN users u ON u.user_id = o.user_id
        JOIN order_seats os ON os.order_id = o.order_id
        JOIN shows s ON s.show_id = os.show_id JOIN movies m ON m.movie_id = s.movie_id
        WHERE o.status = 'confirmed'
        GROUP BY o.order_id, u.name, m.movie_name, o.total_amount, o.created_at
        ORDER BY o.created_at DESC LIMIT 10
    `);
    const recent = [...legacyRecent, ...modernRecent]
        .sort((a, b) => new Date(b.booking_date) - new Date(a.booking_date)).slice(0, 10);
    res.json({ total_revenue: Number(totalRows[0].total), by_movie: byMovie, by_theatre: byTheatre, recent_bookings: recent });
}));

router.get('/screens', asyncHandler(async (req, res) => {
    if (!isPositiveInteger(req.query.theatre_id)) return res.status(400).json({ error: 'Valid theatre_id is required' });
    const [rows] = await pool.query('SELECT screen_id, theatre_id, screen_name, capacity FROM screens WHERE theatre_id = ? ORDER BY screen_name', [req.query.theatre_id]);
    res.json(rows);
}));

router.post('/movie', asyncHandler(async (req, res) => {
    const movieName = String(req.body.movie_name || '').trim();
    const genre = String(req.body.genre || '').trim();
    const language = String(req.body.language || 'English').trim();
    const duration = Number(req.body.duration_min || 120);
    const rating = Number(req.body.rating || 0);
    const basePrice = Number(req.body.base_price);
    const posterUrl = normalizePosterUrl(req.body.poster_url);
    if (!movieName || movieName.length > 255 || !genre || genre.length > 50 || language.length > 50 || !Number.isInteger(duration) || duration < 1 || duration > 600 || rating < 0 || rating > 10 || !Number.isFinite(basePrice) || basePrice <= 0) {
        throw new AppError(400, 'Invalid movie details');
    }
    try {
        const [result] = await pool.query(`
            INSERT INTO movies (movie_name, genre, duration_min, language, rating, base_price, poster_url)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [movieName, genre, duration, language, rating, Math.round(basePrice), posterUrl || '/assets/poster-fallback.svg']);
        res.status(201).json({ message: 'Movie added', movie_id: result.insertId });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError(409, 'This movie already exists in the genre');
        throw error;
    }
}));

router.post('/show', asyncHandler(async (req, res) => {
    const movieId = Number(req.body.movie_id);
    const theatreId = Number(req.body.theatre_id);
    const screenId = Number(req.body.screen_id);
    const showDate = String(req.body.show_date || '');
    const showTime = String(req.body.show_time || '');
    const multiplier = Number(req.body.price_multiplier || 1);
    if (![movieId, theatreId, screenId].every(value => Number.isInteger(value) && value > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(showDate) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(showTime) || multiplier < 0.5 || multiplier > 3) {
        throw new AppError(400, 'Valid movie, theatre, screen, date, time and multiplier are required');
    }
    const startsAt = `${showDate} ${showTime}:00`;
    const [screenRows] = await pool.query('SELECT screen_id FROM screens WHERE screen_id = ? AND theatre_id = ?', [screenId, theatreId]);
    if (!screenRows.length) throw new AppError(400, 'Screen does not belong to the selected theatre');
    const [movieRows] = await pool.query('SELECT duration_min FROM movies WHERE movie_id = ?', [movieId]);
    if (!movieRows.length) throw new AppError(404, 'Movie not found');
    const [overlaps] = await pool.query(`
        SELECT sh.show_id FROM shows sh JOIN movies m ON m.movie_id = sh.movie_id
        WHERE sh.screen_id = ? AND sh.status = 'scheduled'
          AND sh.starts_at < TIMESTAMPADD(MINUTE, ?, ?)
          AND TIMESTAMPADD(MINUTE, m.duration_min + 20, sh.starts_at) > ?
        LIMIT 1
    `, [screenId, Number(movieRows[0].duration_min) + 20, startsAt, startsAt]);
    if (overlaps.length) throw new AppError(409, 'This screen already has an overlapping show');
    const [result] = await pool.query(`
        INSERT INTO shows
            (movie_id, theatre_id, screen_id, show_time, show_date, starts_at, price_multiplier, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled')
    `, [movieId, theatreId, screenId, showTime, showDate, startsAt, multiplier]);
    res.status(201).json({ message: 'Show added', show_id: result.insertId });
}));

router.patch('/movies/:movieId', asyncHandler(async (req, res) => {
    if (!isPositiveInteger(req.params.movieId)) throw new AppError(400, 'Invalid movie id');
    const allowed = {
        movie_name: value => String(value).trim().slice(0, 255),
        genre: value => String(value).trim().slice(0, 50),
        duration_min: value => Number(value),
        language: value => String(value).trim().slice(0, 50),
        rating: value => Number(value),
        base_price: value => Number(value),
        poster_url: normalizePosterUrl
    };
    const entries = Object.entries(req.body).filter(([key]) => allowed[key]);
    if (!entries.length) throw new AppError(400, 'No supported movie fields supplied');
    const fields = entries.map(([key]) => `${key} = ?`).join(', ');
    const values = entries.map(([key, value]) => allowed[key](value));
    const [result] = await pool.query(`UPDATE movies SET ${fields} WHERE movie_id = ?`, [...values, req.params.movieId]);
    if (!result.affectedRows) throw new AppError(404, 'Movie not found');
    res.json({ message: 'Movie updated' });
}));

router.patch('/shows/:showId/cancel', asyncHandler(async (req, res) => {
    if (!isPositiveInteger(req.params.showId)) throw new AppError(400, 'Invalid show id');
    const [[booked]] = await pool.query(`
        SELECT
            (SELECT COUNT(*) FROM booking WHERE show_id = ?) +
            (SELECT COUNT(*) FROM order_seats os JOIN orders o ON o.order_id = os.order_id WHERE os.show_id = ? AND o.status = 'confirmed') count
    `, [req.params.showId, req.params.showId]);
    if (Number(booked.count) > 0) throw new AppError(409, 'Cancel customer orders before cancelling this show');
    const [result] = await pool.query("UPDATE shows SET status = 'cancelled' WHERE show_id = ? AND status = 'scheduled'", [req.params.showId]);
    if (!result.affectedRows) throw new AppError(404, 'Scheduled show not found');
    res.json({ message: 'Show cancelled' });
}));

router.get('/inventory', asyncHandler(async (req, res) => {
    const [rows] = await pool.query('SELECT item_id, name, category, price, stock_quantity, is_active FROM food_items ORDER BY category, name');
    res.json(rows);
}));

router.patch('/inventory/:itemId', asyncHandler(async (req, res) => {
    if (!isPositiveInteger(req.params.itemId)) throw new AppError(400, 'Invalid food item id');
    const stock = Number(req.body.stock_quantity);
    const price = Number(req.body.price);
    const active = req.body.is_active === true || req.body.is_active === 1;
    if (!Number.isInteger(stock) || stock < 0 || !Number.isFinite(price) || price < 0) throw new AppError(400, 'Valid stock and price are required');
    const [result] = await pool.query('UPDATE food_items SET stock_quantity = ?, price = ?, is_active = ? WHERE item_id = ?', [stock, price, active, req.params.itemId]);
    if (!result.affectedRows) throw new AppError(404, 'Food item not found');
    res.json({ message: 'Inventory updated' });
}));

module.exports = router;
