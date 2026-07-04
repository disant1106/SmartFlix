function parseJsonArray(value) {
    if (Array.isArray(value)) return value;
    try {
        const parsed = JSON.parse(value || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

async function getPreferences(pool, userId) {
    if (!userId) return null;
    const [rows] = await pool.query(`
        SELECT favorite_genres, preferred_languages, preferred_show_period,
               max_duration_min, viewing_group, personalization_enabled, updated_at
        FROM user_preferences WHERE user_id = ?
    `, [userId]);
    if (!rows.length) return null;
    return {
        favorite_genres: parseJsonArray(rows[0].favorite_genres),
        preferred_languages: parseJsonArray(rows[0].preferred_languages),
        preferred_show_period: rows[0].preferred_show_period,
        max_duration_min: rows[0].max_duration_min ? Number(rows[0].max_duration_min) : null,
        viewing_group: rows[0].viewing_group,
        personalization_enabled: Boolean(rows[0].personalization_enabled),
        updated_at: rows[0].updated_at
    };
}

function calculateCollaborativeScores(interactions, targetUserId) {
    const vectors = new Map();
    for (const row of interactions) {
        const userId = Number(row.user_id);
        const movieId = Number(row.movie_id);
        const weight = Math.max(0, Number(row.weight) || 0);
        if (!userId || !movieId || !weight) continue;
        if (!vectors.has(userId)) vectors.set(userId, new Map());
        vectors.get(userId).set(movieId, (vectors.get(userId).get(movieId) || 0) + weight);
    }
    const target = vectors.get(Number(targetUserId)) || new Map();
    const targetNorm = Math.sqrt([...target.values()].reduce((sum, weight) => sum + weight ** 2, 0));
    if (!targetNorm) return { scores: {}, supporters: {}, neighbor_count: 0, interaction_count: 0 };

    const rawScores = new Map();
    const supporters = new Map();
    let neighborCount = 0;
    for (const [userId, vector] of vectors) {
        if (userId === Number(targetUserId)) continue;
        const norm = Math.sqrt([...vector.values()].reduce((sum, weight) => sum + weight ** 2, 0));
        if (!norm) continue;
        let dot = 0;
        for (const [movieId, weight] of target) dot += weight * (vector.get(movieId) || 0);
        const similarity = dot / (targetNorm * norm);
        if (similarity < 0.05) continue;
        neighborCount += 1;
        for (const [movieId, weight] of vector) {
            if (target.has(movieId)) continue;
            rawScores.set(movieId, (rawScores.get(movieId) || 0) + similarity * Math.log2(1 + weight));
            if (!supporters.has(movieId)) supporters.set(movieId, new Set());
            supporters.get(movieId).add(userId);
        }
    }
    const maxScore = Math.max(...rawScores.values(), 0);
    return {
        scores: Object.fromEntries([...rawScores].map(([movieId, score]) => [movieId, maxScore ? score / maxScore : 0])),
        supporters: Object.fromEntries([...supporters].map(([movieId, users]) => [movieId, users.size])),
        neighbor_count: neighborCount,
        interaction_count: target.size
    };
}

async function getCollaborativeSignals(pool, userId) {
    if (!userId) return calculateCollaborativeScores([], userId);
    const [interactions] = await pool.query(`
        SELECT user_id, movie_id, SUM(weight) weight
        FROM (
            SELECT b.user_id, sh.movie_id, COUNT(*) * 4 weight
            FROM booking b JOIN shows sh ON sh.show_id = b.show_id
            JOIN user_preferences up ON up.user_id = b.user_id AND up.personalization_enabled = TRUE
            GROUP BY b.user_id, sh.movie_id
            UNION ALL
            SELECT o.user_id, sh.movie_id, COUNT(DISTINCT o.order_id) * 8 weight
            FROM orders o JOIN order_seats os ON os.order_id = o.order_id
            JOIN shows sh ON sh.show_id = os.show_id
            JOIN user_preferences up ON up.user_id = o.user_id AND up.personalization_enabled = TRUE
            WHERE o.status = 'confirmed'
            GROUP BY o.user_id, sh.movie_id
            UNION ALL
            SELECT e.user_id, e.movie_id,
                   SUM(CASE e.event_type WHEN 'recommendation_click' THEN 3 WHEN 'movie_view' THEN 2 ELSE 1 END) weight
            FROM user_behavior_events e
            JOIN user_preferences up ON up.user_id = e.user_id AND up.personalization_enabled = TRUE
            WHERE e.movie_id IS NOT NULL
              AND e.event_type IN ('movie_view', 'recommendation_click')
              AND e.created_at >= DATE_SUB(NOW(), INTERVAL 180 DAY)
            GROUP BY e.user_id, e.movie_id
        ) interaction_signals
        GROUP BY user_id, movie_id
    `);
    return calculateCollaborativeScores(interactions, userId);
}

async function getMovieRecommendations(pool, { userId = null, city = '', limit = 12 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 12, 1), 24);
    const preferences = await getPreferences(pool, userId);
    const personalizationEnabled = Boolean(preferences?.personalization_enabled);
    const values = [];
    const cityJoin = city ? `AND t.city = ?` : '';
    if (city) values.push(String(city).slice(0, 50));
    const periodCondition = {
        morning: 'HOUR(shp.starts_at) BETWEEN 5 AND 11', afternoon: 'HOUR(shp.starts_at) BETWEEN 12 AND 16',
        evening: 'HOUR(shp.starts_at) BETWEEN 17 AND 20', night: '(HOUR(shp.starts_at) >= 21 OR HOUR(shp.starts_at) < 5)'
    }[preferences?.preferred_show_period];
    const preferredAvailability = periodCondition ? `EXISTS(
        SELECT 1 FROM shows shp JOIN theatre tp ON tp.theatre_id = shp.theatre_id
        WHERE shp.movie_id = m.movie_id AND shp.status = 'scheduled' AND shp.starts_at >= NOW()
        ${city ? 'AND tp.city = ?' : ''} AND ${periodCondition}
    )` : 'TRUE';
    if (periodCondition && city) values.push(String(city).slice(0, 50));
    const [movies] = await pool.query(`
        SELECT m.movie_id, m.movie_name, m.genre, m.duration_min, m.language, m.rating,
               m.poster_url, m.backdrop_url, m.base_price,
               ((SELECT COUNT(*) FROM booking b JOIN shows sb ON sb.show_id = b.show_id WHERE sb.movie_id = m.movie_id) +
                (SELECT COUNT(DISTINCT o.order_id) FROM orders o JOIN order_seats os ON os.order_id = o.order_id
                 JOIN shows so ON so.show_id = os.show_id WHERE so.movie_id = m.movie_id AND o.status = 'confirmed')) booking_count,
               EXISTS(
                   SELECT 1 FROM shows sh JOIN theatre t ON t.theatre_id = sh.theatre_id
                   WHERE sh.movie_id = m.movie_id AND sh.status = 'scheduled' AND sh.starts_at >= NOW() ${cityJoin}
               ) available_in_city,
               ${preferredAvailability} preferred_show_available
        FROM movies m
        ORDER BY m.movie_id
    `, values);

    const genreAffinity = new Map();
    const languageAffinity = new Map();
    let collaborative = { scores: {}, supporters: {}, neighbor_count: 0, interaction_count: 0 };
    if (userId && personalizationEnabled) {
        const [signals] = await pool.query(`
            SELECT m.genre, m.language, SUM(signal_data.weight) affinity
            FROM (
                SELECT sh.movie_id, 6 weight FROM booking b JOIN shows sh ON sh.show_id = b.show_id WHERE b.user_id = ?
                UNION ALL
                SELECT sh.movie_id, 8 weight FROM orders o JOIN order_seats os ON os.order_id = o.order_id
                    JOIN shows sh ON sh.show_id = os.show_id WHERE o.user_id = ? AND o.status = 'confirmed' GROUP BY o.order_id, sh.movie_id
                UNION ALL
                SELECT e.movie_id, CASE e.event_type WHEN 'recommendation_click' THEN 4 ELSE 2 END weight
                    FROM user_behavior_events e WHERE e.user_id = ? AND e.movie_id IS NOT NULL
                    AND e.event_type IN ('movie_view', 'recommendation_click')
                    AND e.created_at >= DATE_SUB(NOW(), INTERVAL 180 DAY)
            ) signal_data JOIN movies m ON m.movie_id = signal_data.movie_id
            GROUP BY m.genre, m.language
        `, [userId, userId, userId]);
        for (const signal of signals) {
            genreAffinity.set(signal.genre, Number(signal.affinity));
            languageAffinity.set(signal.language, Math.max(languageAffinity.get(signal.language) || 0, Number(signal.affinity)));
        }
        collaborative = await getCollaborativeSignals(pool, userId);
    }

    const maxBookings = Math.max(...movies.map(movie => Number(movie.booking_count)), 1);
    const preferredGenres = new Set((preferences?.favorite_genres || []).map(String));
    const preferredLanguages = new Set((preferences?.preferred_languages || []).map(String));
    const ranked = movies.map(movie => {
        let score = Number(movie.rating) * 5;
        const scoreBreakdown = {
            catalogue_quality: Math.round(Number(movie.rating) * 5 * 10) / 10,
            content_preference: 0,
            behavior_affinity: 0,
            collaborative: 0,
            popularity: 0
        };
        const reasons = [];
        if (city && !movie.available_in_city) score -= 100;
        if (personalizationEnabled) {
            if (preferredGenres.has(movie.genre)) {
                score += 28;
                scoreBreakdown.content_preference += 28;
                reasons.push(`matches your ${movie.genre} preference`);
            }
            if (preferredLanguages.has(movie.language)) {
                score += 14;
                scoreBreakdown.content_preference += 14;
                reasons.push(`is available in your preferred language, ${movie.language}`);
            }
            if (preferences.max_duration_min && Number(movie.duration_min) <= preferences.max_duration_min) {
                score += 7;
                scoreBreakdown.content_preference += 7;
                reasons.push(`fits your ${preferences.max_duration_min}-minute duration preference`);
            }
            if (periodCondition && movie.preferred_show_available) {
                score += 9;
                scoreBreakdown.content_preference += 9;
                reasons.push(`has a ${preferences.preferred_show_period} show matching your usual time`);
            }
            const genreSignal = genreAffinity.get(movie.genre) || 0;
            if (genreSignal) {
                score += Math.min(genreSignal, 24);
                scoreBreakdown.behavior_affinity += Math.min(genreSignal, 24);
                reasons.push(`similar to movies you explored or booked`);
            }
            const languageSignal = Math.min(languageAffinity.get(movie.language) || 0, 10);
            score += languageSignal;
            scoreBreakdown.behavior_affinity += languageSignal;
            const collaborativeScore = (collaborative.scores[movie.movie_id] || 0) * 30;
            score += collaborativeScore;
            scoreBreakdown.collaborative = Math.round(collaborativeScore * 10) / 10;
            if (collaborativeScore > 1) {
                const support = collaborative.supporters[movie.movie_id] || 1;
                reasons.unshift(`was chosen by ${support} similar ${support === 1 ? 'viewer' : 'viewers'}`);
            }
        }
        const popularity = Number(movie.booking_count) / maxBookings;
        score += popularity * 12;
        scoreBreakdown.popularity = Math.round(popularity * 12 * 10) / 10;
        if (!reasons.length) {
            reasons.push(Number(movie.booking_count) > 0 ? 'is popular with SmartFlix viewers' : `is rated ${Number(movie.rating).toFixed(1)}/10 in the catalogue`);
        }
        return {
            ...movie,
            booking_count: Number(movie.booking_count),
            available_in_city: Boolean(movie.available_in_city),
            recommendation_score: Math.round(score * 10) / 10,
            score_breakdown: scoreBreakdown,
            reasons: reasons.slice(0, 2)
        };
    }).filter(movie => !city || movie.available_in_city)
        .sort((a, b) => b.recommendation_score - a.recommendation_score || Number(b.rating) - Number(a.rating))
        .slice(0, safeLimit);

    return {
        strategy: personalizationEnabled ? 'hybrid-personalized' : 'catalogue-popularity-fallback',
        model: {
            name: personalizationEnabled ? 'SmartFlix Hybrid Ranker v1' : 'SmartFlix Cold-start Ranker',
            components: personalizationEnabled
                ? ['content preferences', 'behavior affinity', 'collaborative filtering', 'catalogue quality', 'popularity']
                : ['catalogue quality', 'popularity'],
            collaborative_neighbors: collaborative.neighbor_count,
            user_interactions: collaborative.interaction_count,
            cold_start: !personalizationEnabled || collaborative.interaction_count === 0
        },
        personalization_enabled: personalizationEnabled,
        needs_preferences: Boolean(userId && !preferences),
        items: ranked
    };
}

module.exports = { calculateCollaborativeScores, getMovieRecommendations, getPreferences, parseJsonArray };
