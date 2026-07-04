const crypto = require('crypto');
const express = require('express');
const pool = require('../../db');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { authenticate, optionalAuthenticate } = require('../middleware/auth');
const { isPositiveInteger } = require('../../security');
const { getSeatsForShow } = require('../services/seatService');
const { recommendSeats } = require('../services/recommendationService');
const { getMovieRecommendations, getPreferences } = require('../services/personalizationService');
const { GENRES, LANGUAGES, naturalMovieSearch } = require('../services/naturalSearchService');

const router = express.Router();
const PERIODS = new Set(['any', 'morning', 'afternoon', 'evening', 'night']);
const GROUPS = new Set(['solo', 'couple', 'family', 'friends']);
const SEAT_LABEL_KEYS = {
    'Better viewing experience': 'viewing', 'Avoid loud sound': 'quiet', 'Eye strain': 'eyeStrain',
    'Elderly users': 'elderly', 'Family seating': 'family', 'Couple seating': 'couple'
};

function cleanList(value, allowed) {
    if (!Array.isArray(value)) throw new AppError(400, 'Preferences must be arrays');
    return [...new Set(value.map(item => String(item).trim()).filter(item => allowed.includes(item)))];
}

async function getSeatLearning() {
    const [rows] = await pool.query(`
        SELECT preferences, accepted FROM seat_recommendation_events
        WHERE accepted IS NOT NULL ORDER BY created_at DESC LIMIT 500
    `);
    const stats = {};
    for (const row of rows) {
        let labels = [];
        try { labels = Array.isArray(row.preferences) ? row.preferences : JSON.parse(row.preferences || '[]'); } catch { labels = []; }
        for (const label of labels) {
            const key = SEAT_LABEL_KEYS[label];
            if (!key) continue;
            stats[key] ||= { total: 0, accepted: 0 };
            stats[key].total += 1;
            stats[key].accepted += row.accepted ? 1 : 0;
        }
    }
    const multipliers = {};
    if (rows.length >= 20) {
        for (const [key, stat] of Object.entries(stats)) {
            if (stat.total >= 5) multipliers[key] = Math.round((0.8 + stat.accepted / stat.total * 0.4) * 100) / 100;
        }
    }
    return { sample_size: rows.length, preference_multipliers: multipliers };
}

router.get('/preferences/options', (req, res) => res.json({
    genres: GENRES,
    languages: LANGUAGES,
    show_periods: [...PERIODS],
    viewing_groups: [...GROUPS]
}));

router.get('/preferences', authenticate, asyncHandler(async (req, res) => {
    res.json({ preferences: await getPreferences(pool, req.user.user_id) });
}));

router.put('/preferences', authenticate, asyncHandler(async (req, res) => {
    const genres = cleanList(req.body.favorite_genres || [], GENRES);
    const languages = cleanList(req.body.preferred_languages || [], LANGUAGES);
    const period = String(req.body.preferred_show_period || 'any');
    const group = String(req.body.viewing_group || 'solo');
    const maxDuration = req.body.max_duration_min === null || req.body.max_duration_min === '' ? null : Number(req.body.max_duration_min);
    const enabled = req.body.personalization_enabled === true;
    if (!PERIODS.has(period) || !GROUPS.has(group) || (maxDuration !== null && (!Number.isInteger(maxDuration) || maxDuration < 60 || maxDuration > 360))) {
        throw new AppError(400, 'Invalid preference values');
    }
    await pool.query(`
        INSERT INTO user_preferences
            (user_id, favorite_genres, preferred_languages, preferred_show_period,
             max_duration_min, viewing_group, personalization_enabled)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE favorite_genres = VALUES(favorite_genres),
            preferred_languages = VALUES(preferred_languages),
            preferred_show_period = VALUES(preferred_show_period),
            max_duration_min = VALUES(max_duration_min), viewing_group = VALUES(viewing_group),
            personalization_enabled = VALUES(personalization_enabled)
    `, [req.user.user_id, JSON.stringify(genres), JSON.stringify(languages), period, maxDuration, group, enabled]);
    res.json({ message: enabled ? 'Personalization preferences saved' : 'Preferences saved; behavior tracking is disabled', preferences: await getPreferences(pool, req.user.user_id) });
}));

router.get('/recommendations/movies', optionalAuthenticate, asyncHandler(async (req, res) => {
    const result = await getMovieRecommendations(pool, {
        userId: req.user?.user_id,
        city: req.query.city,
        limit: req.query.limit
    });
    res.json(result);
}));

router.get('/movies/search/natural', optionalAuthenticate, asyncHandler(async (req, res) => {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) throw new AppError(400, 'Enter at least two characters');
    res.json(await naturalMovieSearch(pool, query, req.query.city));
}));

router.post('/behavior-events', authenticate, asyncHandler(async (req, res) => {
    const preferences = await getPreferences(pool, req.user.user_id);
    if (!preferences?.personalization_enabled) return res.status(202).json({ recorded: false, reason: 'Personalization is disabled' });
    const eventType = String(req.body.event_type || '');
    if (!['movie_view', 'search', 'recommendation_impression', 'recommendation_click'].includes(eventType)) throw new AppError(400, 'Unsupported event type');
    const movieId = req.body.movie_id == null ? null : Number(req.body.movie_id);
    if (movieId !== null && (!Number.isInteger(movieId) || movieId < 1)) throw new AppError(400, 'Invalid movie id');
    const metadata = req.body.metadata && typeof req.body.metadata === 'object' && !Array.isArray(req.body.metadata) ? req.body.metadata : {};
    await pool.query(`
        INSERT INTO user_behavior_events (user_id, event_type, movie_id, metadata)
        VALUES (?, ?, ?, ?)
    `, [req.user.user_id, eventType, movieId, JSON.stringify(metadata)]);
    res.status(201).json({ recorded: true });
}));

router.post('/recommendations/seats', optionalAuthenticate, asyncHandler(async (req, res) => {
    if (!isPositiveInteger(req.body.show_id)) throw new AppError(400, 'Valid show_id is required');
    const seats = (await getSeatsForShow(pool, req.body.show_id)).filter(seat => seat.status === 'available');
    const result = recommendSeats(seats, req.body.count, req.body.preferences, await getSeatLearning());
    const recommendationId = crypto.randomUUID();
    const userPreferences = req.user ? await getPreferences(pool, req.user.user_id) : null;
    const trackedUserId = userPreferences?.personalization_enabled ? req.user.user_id : null;
    await pool.query(`
        INSERT INTO seat_recommendation_events
            (recommendation_id, user_id, show_id, requested_count, preferences, recommended_seats)
        VALUES (?, ?, ?, ?, ?, ?)
    `, [recommendationId, trackedUserId, req.body.show_id, result.requested_count || 1,
        JSON.stringify(result.preferences || []), JSON.stringify(result.recommended.map(seat => seat.seat_number))]);
    res.json({ ...result, recommendation_id: recommendationId, learning_mode: 'deterministic-with-outcome-tracking' });
}));

router.patch('/recommendations/seats/:recommendationId/accept', optionalAuthenticate, asyncHandler(async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.recommendationId)) throw new AppError(400, 'Invalid recommendation id');
    const [result] = await pool.query(`
        UPDATE seat_recommendation_events SET accepted = TRUE, accepted_at = NOW()
        WHERE recommendation_id = ? AND accepted IS NULL
    `, [req.params.recommendationId]);
    if (!result.affectedRows) throw new AppError(404, 'Recommendation not found or already recorded');
    res.json({ recorded: true });
}));

router.patch('/recommendations/seats/:recommendationId/outcome', optionalAuthenticate, asyncHandler(async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.recommendationId)) throw new AppError(400, 'Invalid recommendation id');
    if (typeof req.body.accepted !== 'boolean') throw new AppError(400, 'accepted must be a boolean');
    const [result] = await pool.query(`
        UPDATE seat_recommendation_events SET accepted = ?, accepted_at = NOW()
        WHERE recommendation_id = ? AND accepted IS NULL
    `, [req.body.accepted, req.params.recommendationId]);
    if (!result.affectedRows) throw new AppError(404, 'Recommendation not found or already recorded');
    res.json({ recorded: true, accepted: req.body.accepted });
}));

module.exports = router;
