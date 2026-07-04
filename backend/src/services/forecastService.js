function confidenceFor(sampleSize) {
    if (sampleSize >= 40) return { level: 'high', score: 0.85 };
    if (sampleSize >= 12) return { level: 'medium', score: 0.62 };
    return { level: 'low', score: 0.35 };
}

function calculateDemandForecast(row, maxInterest = 1) {
    const capacity = Math.max(Number(row.capacity) || 1, 1);
    const reserved = Number(row.reserved_seats) || 0;
    const currentOccupancy = Math.min(reserved / capacity, 1);
    const movieSamples = Number(row.movie_booking_samples) || 0;
    const theatreSamples = Number(row.theatre_booking_samples) || 0;
    const movieHistorical = Math.min(movieSamples / Math.max((Number(row.movie_show_samples) || 1) * capacity, 1), 1);
    const theatreHistorical = Math.min(theatreSamples / Math.max((Number(row.theatre_show_samples) || 1) * capacity, 1), 1);
    const interest = Math.min((Number(row.interest_events) || 0) / Math.max(maxInterest, 1), 1);
    const startsAt = new Date(row.starts_at);
    const hour = startsAt.getHours();
    const timeFit = hour >= 18 && hour <= 22 ? 1 : hour >= 12 ? 0.72 : 0.5;
    const weekendFit = [0, 6].includes(startsAt.getDay()) ? 1 : 0.65;
    const ratingFit = Math.min(Math.max(Number(row.rating) / 10, 0), 1);
    let predictedRate = currentOccupancy * 0.35 + movieHistorical * 0.2 + theatreHistorical * 0.1 +
        interest * 0.1 + timeFit * 0.1 + weekendFit * 0.05 + ratingFit * 0.1;
    predictedRate = Math.max(currentOccupancy, Math.min(predictedRate, 0.98));
    const sampleSize = movieSamples + theatreSamples + Number(row.interest_events || 0);
    const confidence = confidenceFor(sampleSize);
    return {
        show_id: Number(row.show_id),
        movie_name: row.movie_name,
        theatre_name: row.theatre_name,
        city: row.city,
        screen_name: row.screen_name,
        starts_at: row.starts_at,
        capacity,
        currently_reserved: reserved,
        current_occupancy_percent: Math.round(currentOccupancy * 100),
        predicted_attendance: Math.max(reserved, Math.round(predictedRate * capacity)),
        predicted_occupancy_percent: Math.round(predictedRate * 100),
        confidence: confidence.level,
        confidence_score: confidence.score,
        sample_size: sampleSize,
        factors: [
            `${reserved}/${capacity} seats currently reserved`,
            `${movieSamples} historical bookings for this movie`,
            `${Number(row.interest_events) || 0} recent interest events`,
            hour >= 18 && hour <= 22 ? 'prime evening show' : 'off-peak show time'
        ]
    };
}

async function getDemandForecast(pool) {
    const [rows] = await pool.query(`
        SELECT sh.show_id, sh.starts_at, m.movie_name, m.rating, t.theatre_name, t.city,
               sc.screen_name, sc.capacity,
               ((SELECT COUNT(*) FROM booking b WHERE b.show_id = sh.show_id) +
                (SELECT COUNT(*) FROM order_seats os JOIN orders o ON o.order_id = os.order_id
                 WHERE os.show_id = sh.show_id AND o.status = 'confirmed')) reserved_seats,
               ((SELECT COUNT(*) FROM booking b JOIN shows bs ON bs.show_id = b.show_id WHERE bs.movie_id = sh.movie_id) +
                (SELECT COUNT(*) FROM order_seats os JOIN orders o ON o.order_id = os.order_id
                 JOIN shows bos ON bos.show_id = os.show_id WHERE bos.movie_id = sh.movie_id AND o.status = 'confirmed')) movie_booking_samples,
               (SELECT COUNT(DISTINCT sample_show_id) FROM (
                    SELECT b.show_id sample_show_id FROM booking b
                    UNION ALL SELECT os.show_id FROM order_seats os JOIN orders o ON o.order_id = os.order_id WHERE o.status = 'confirmed'
                ) movie_samples JOIN shows ms ON ms.show_id = movie_samples.sample_show_id WHERE ms.movie_id = sh.movie_id) movie_show_samples,
               ((SELECT COUNT(*) FROM booking b JOIN shows bs ON bs.show_id = b.show_id WHERE bs.theatre_id = sh.theatre_id) +
                (SELECT COUNT(*) FROM order_seats os JOIN orders o ON o.order_id = os.order_id
                 JOIN shows bos ON bos.show_id = os.show_id WHERE bos.theatre_id = sh.theatre_id AND o.status = 'confirmed')) theatre_booking_samples,
               (SELECT COUNT(DISTINCT sample_show_id) FROM (
                    SELECT b.show_id sample_show_id FROM booking b
                    UNION ALL SELECT os.show_id FROM order_seats os JOIN orders o ON o.order_id = os.order_id WHERE o.status = 'confirmed'
                ) theatre_samples JOIN shows ts ON ts.show_id = theatre_samples.sample_show_id WHERE ts.theatre_id = sh.theatre_id) theatre_show_samples,
               (SELECT COUNT(*) FROM user_behavior_events e WHERE e.movie_id = sh.movie_id
                AND e.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)) interest_events
        FROM shows sh JOIN movies m ON m.movie_id = sh.movie_id
        JOIN theatre t ON t.theatre_id = sh.theatre_id JOIN screens sc ON sc.screen_id = sh.screen_id
        WHERE sh.status = 'scheduled' AND sh.starts_at >= NOW()
        ORDER BY sh.starts_at LIMIT 120
    `);
    const maxInterest = Math.max(...rows.map(row => Number(row.interest_events) || 0), 1);
    const forecasts = rows.map(row => calculateDemandForecast(row, maxInterest))
        .sort((a, b) => b.predicted_occupancy_percent - a.predicted_occupancy_percent || new Date(a.starts_at) - new Date(b.starts_at));
    return {
        generated_at: new Date().toISOString(),
        model: 'explainable-weighted-baseline-v1',
        disclaimer: 'Forecasts are decision support, not guarantees. Confidence stays low until sufficient real booking and interaction history exists.',
        items: forecasts
    };
}

module.exports = { calculateDemandForecast, confidenceFor, getDemandForecast };
