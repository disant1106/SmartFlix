const GENRES = ['Action', 'Sci-Fi', 'Drama', 'Comedy', 'Thriller', 'Romance', 'Horror'];
const GENRE_ALIASES = {
    funny: 'Comedy', comedy: 'Comedy', romantic: 'Romance', romance: 'Romance', scary: 'Horror', horror: 'Horror',
    suspense: 'Thriller', thriller: 'Thriller', dramatic: 'Drama', drama: 'Drama', action: 'Action',
    'sci-fi': 'Sci-Fi', scifi: 'Sci-Fi', sciencefiction: 'Sci-Fi', futuristic: 'Sci-Fi'
};
const LANGUAGES = ['English', 'Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali'];

function parseNaturalMovieQuery(rawQuery, availableCities = []) {
    const query = String(rawQuery || '').trim().slice(0, 200);
    const normalized = query.toLowerCase();
    const compact = normalized.replace(/[^a-z0-9]+/g, '');
    const intent = { query, genres: [], languages: [], city: null, max_duration_min: null, min_rating: null, show_period: null, date_hint: null };
    for (const [alias, genre] of Object.entries(GENRE_ALIASES)) {
        if (normalized.includes(alias) || compact.includes(alias.replace(/[^a-z0-9]/g, ''))) intent.genres.push(genre);
    }
    intent.genres = [...new Set(intent.genres)];
    for (const language of LANGUAGES) {
        if (normalized.includes(language.toLowerCase())) intent.languages.push(language);
    }
    intent.city = availableCities.find(city => normalized.includes(String(city).toLowerCase())) || null;

    const hours = normalized.match(/(?:under|below|less than|within|max(?:imum)?)\s*(\d+(?:\.\d+)?)\s*hours?/);
    const minutes = normalized.match(/(?:under|below|less than|within|max(?:imum)?)\s*(\d{2,3})\s*(?:min|minutes?)/);
    if (hours) intent.max_duration_min = Math.round(Number(hours[1]) * 60);
    else if (minutes) intent.max_duration_min = Number(minutes[1]);
    else if (/short|quick watch/.test(normalized)) intent.max_duration_min = 120;

    const explicitRating = normalized.match(/(?:rated|rating|above|over|at least)\s*(\d(?:\.\d)?)/);
    if (explicitRating) intent.min_rating = Math.min(Number(explicitRating[1]), 10);
    else if (/highly rated|top rated|best rated/.test(normalized)) intent.min_rating = 7.5;

    if (/morning|before noon/.test(normalized)) intent.show_period = 'morning';
    else if (/afternoon|matinee/.test(normalized)) intent.show_period = 'afternoon';
    else if (/evening/.test(normalized)) intent.show_period = 'evening';
    else if (/late night|night show|tonight/.test(normalized)) intent.show_period = 'night';
    if (/tonight|today/.test(normalized)) intent.date_hint = 'today';
    else if (/tomorrow/.test(normalized)) intent.date_hint = 'tomorrow';
    else if (/weekend/.test(normalized)) intent.date_hint = 'weekend';
    return intent;
}

function periodSql(period) {
    return {
        morning: 'HOUR(sh.starts_at) BETWEEN 5 AND 11',
        afternoon: 'HOUR(sh.starts_at) BETWEEN 12 AND 16',
        evening: 'HOUR(sh.starts_at) BETWEEN 17 AND 20',
        night: '(HOUR(sh.starts_at) >= 21 OR HOUR(sh.starts_at) < 5)'
    }[period] || null;
}

async function naturalMovieSearch(pool, rawQuery, requestedCity = '') {
    const [cityRows] = await pool.query('SELECT DISTINCT city FROM theatre ORDER BY city');
    const intent = parseNaturalMovieQuery(rawQuery, cityRows.map(row => row.city));
    const city = intent.city || String(requestedCity || '').trim().slice(0, 50) || null;
    const filters = ['sh.status = \'scheduled\'', 'sh.starts_at >= NOW()'];
    const values = [];
    if (intent.genres.length) { filters.push(`m.genre IN (${intent.genres.map(() => '?').join(',')})`); values.push(...intent.genres); }
    if (intent.languages.length) { filters.push(`m.language IN (${intent.languages.map(() => '?').join(',')})`); values.push(...intent.languages); }
    if (intent.max_duration_min) { filters.push('m.duration_min <= ?'); values.push(intent.max_duration_min); }
    if (intent.min_rating) { filters.push('m.rating >= ?'); values.push(intent.min_rating); }
    if (city) { filters.push('t.city = ?'); values.push(city); }
    const period = periodSql(intent.show_period);
    if (period) filters.push(period);
    if (intent.date_hint === 'today') filters.push('DATE(sh.starts_at) = CURDATE()');
    if (intent.date_hint === 'tomorrow') filters.push('DATE(sh.starts_at) = DATE_ADD(CURDATE(), INTERVAL 1 DAY)');
    if (intent.date_hint === 'weekend') filters.push('DAYOFWEEK(sh.starts_at) IN (1, 7)');

    const meaningfulFilters = intent.genres.length || intent.languages.length || intent.max_duration_min || intent.min_rating || city || period || intent.date_hint;
    if (!meaningfulFilters && intent.query) {
        filters.push('(m.movie_name LIKE ? OR m.genre LIKE ? OR m.language LIKE ?)');
        const like = `%${intent.query}%`;
        values.push(like, like, like);
    }
    const [items] = await pool.query(`
        SELECT m.movie_id, m.movie_name, m.genre, m.duration_min, m.language, m.rating,
               m.poster_url, m.backdrop_url, m.base_price,
               MIN(sh.starts_at) next_show_at, COUNT(DISTINCT sh.show_id) matching_show_count
        FROM movies m JOIN shows sh ON sh.movie_id = m.movie_id
        JOIN theatre t ON t.theatre_id = sh.theatre_id
        WHERE ${filters.join(' AND ')}
        GROUP BY m.movie_id
        ORDER BY m.rating DESC, next_show_at ASC
        LIMIT 40
    `, values);
    const interpreted = [];
    if (intent.genres.length) interpreted.push(intent.genres.join(' or '));
    if (intent.languages.length) interpreted.push(intent.languages.join(' or '));
    if (intent.max_duration_min) interpreted.push(`up to ${intent.max_duration_min} minutes`);
    if (intent.min_rating) interpreted.push(`rated at least ${intent.min_rating}/10`);
    if (city) interpreted.push(`showing in ${city}`);
    if (intent.show_period) interpreted.push(`${intent.show_period} shows`);
    if (intent.date_hint) interpreted.push(intent.date_hint);
    return {
        interpretation: interpreted.length ? interpreted.join(' · ') : `title, genre or language matching “${intent.query}”`,
        intent: { ...intent, city },
        items
    };
}

module.exports = { GENRES, LANGUAGES, naturalMovieSearch, parseNaturalMovieQuery };
