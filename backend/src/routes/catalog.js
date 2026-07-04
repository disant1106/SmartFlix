const express = require('express');
const pool = require('../../db');
const asyncHandler = require('../utils/asyncHandler');
const { isPositiveInteger } = require('../../security');
const { recommendSeats } = require('../services/recommendationService');
const { getSeatsForShow } = require('../services/seatService');

const router = express.Router();

router.get('/movies', asyncHandler(async (req, res) => {
    const hasSearch = req.query.q || req.query.genre || req.query.page || req.query.limit;
    if (!hasSearch) {
        const [rows] = await pool.query(`
        SELECT movie_id, movie_name, genre, duration_min, language, rating,
               poster_url, backdrop_url, base_price
        FROM movies ORDER BY movie_id
        `);
        return res.json(rows);
    }
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 50);
    const filters = [];
    const values = [];
    if (req.query.q) {
        filters.push('(movie_name LIKE ? OR genre LIKE ? OR language LIKE ?)');
        const query = `%${String(req.query.q).trim().slice(0, 100)}%`;
        values.push(query, query, query);
    }
    if (req.query.genre) { filters.push('genre = ?'); values.push(String(req.query.genre).slice(0, 50)); }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const [[count]] = await pool.query(`SELECT COUNT(*) total FROM movies ${where}`, values);
    const [items] = await pool.query(`
        SELECT movie_id, movie_name, genre, duration_min, language, rating,
               poster_url, backdrop_url, base_price
        FROM movies ${where}
        ORDER BY rating DESC, movie_name
        LIMIT ? OFFSET ?
    `, [...values, limit, (page - 1) * limit]);
    res.json({ items, pagination: { page, limit, total: Number(count.total), pages: Math.ceil(Number(count.total) / limit) } });
}));

router.get('/movies/:id', asyncHandler(async (req, res) => {
    if (!isPositiveInteger(req.params.id)) return res.status(400).json({ error: 'Invalid movie id' });
    const [rows] = await pool.query('SELECT * FROM movies WHERE movie_id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Movie not found' });
    res.json(rows[0]);
}));

router.get('/shows', asyncHandler(async (req, res) => {
    const { movie_id, city, show_id } = req.query;
    let query = `
        SELECT sh.show_id, sh.movie_id, sh.theatre_id, sh.screen_id, sh.starts_at,
               DATE_FORMAT(sh.starts_at, '%Y-%m-%d') show_date,
               TIME_FORMAT(sh.starts_at, '%H:%i') show_time,
               sh.price_multiplier, sh.status,
               m.movie_name, m.base_price, m.genre, m.duration_min, m.language, m.rating, m.poster_url,
               t.theatre_name, t.location, t.city, sc.screen_name,
               ROUND(m.base_price * sh.price_multiplier) effective_price
        FROM shows sh
        JOIN movies m ON m.movie_id = sh.movie_id
        JOIN theatre t ON t.theatre_id = sh.theatre_id
        JOIN screens sc ON sc.screen_id = sh.screen_id
        WHERE sh.status = 'scheduled' AND sh.starts_at >= NOW()
    `;
    const values = [];
    if (movie_id) {
        if (!isPositiveInteger(movie_id)) return res.status(400).json({ error: 'Invalid movie id' });
        query += ' AND sh.movie_id = ?'; values.push(movie_id);
    }
    if (show_id) {
        if (!isPositiveInteger(show_id)) return res.status(400).json({ error: 'Invalid show id' });
        query += ' AND sh.show_id = ?'; values.push(show_id);
    }
    if (city) { query += ' AND t.city = ?'; values.push(String(city).slice(0, 50)); }
    query += ' ORDER BY sh.starts_at, t.theatre_name';
    const [rows] = await pool.query(query, values);
    res.json(rows);
}));

router.get('/seats', asyncHandler(async (req, res) => {
    if (!isPositiveInteger(req.query.show_id)) return res.status(400).json({ error: 'Valid show_id is required' });
    res.json(await getSeatsForShow(pool, req.query.show_id));
}));

router.get('/seats/recommend', asyncHandler(async (req, res) => {
    if (!isPositiveInteger(req.query.show_id)) return res.status(400).json({ error: 'Valid show_id is required' });
    const seats = (await getSeatsForShow(pool, req.query.show_id)).filter(seat => seat.status === 'available');
    res.json(recommendSeats(seats, req.query.count, req.query.preferences));
}));

router.get('/food', asyncHandler(async (req, res) => {
    const [rows] = await pool.query('SELECT item_id, name, category, price, image_url, description, stock_quantity FROM food_items WHERE is_active = TRUE AND stock_quantity > 0 ORDER BY category, item_id');
    res.json(rows);
}));

router.get('/theatres', asyncHandler(async (req, res) => {
    const [rows] = await pool.query('SELECT theatre_id, theatre_name, location, city, total_screens FROM theatre ORDER BY city, theatre_name');
    res.json(rows);
}));

router.get('/cities', asyncHandler(async (req, res) => {
    const [rows] = await pool.query('SELECT DISTINCT city FROM theatre ORDER BY city');
    res.json(rows);
}));

module.exports = router;
