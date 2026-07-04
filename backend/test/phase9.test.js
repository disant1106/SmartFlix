const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNaturalMovieQuery } = require('../src/services/naturalSearchService');
const { calculateDemandForecast, confidenceFor } = require('../src/services/forecastService');
const { calculateCollaborativeScores } = require('../src/services/personalizationService');

test('collaborative filtering recommends unseen movies from similar users', () => {
    const result = calculateCollaborativeScores([
        { user_id: 1, movie_id: 10, weight: 8 },
        { user_id: 1, movie_id: 11, weight: 4 },
        { user_id: 2, movie_id: 10, weight: 8 },
        { user_id: 2, movie_id: 11, weight: 3 },
        { user_id: 2, movie_id: 12, weight: 8 },
        { user_id: 3, movie_id: 99, weight: 8 }
    ], 1);
    assert.equal(result.neighbor_count, 1);
    assert.equal(result.interaction_count, 2);
    assert.equal(result.scores[12], 1);
    assert.equal(result.scores[10], undefined);
    assert.equal(result.supporters[12], 1);
});

test('natural search extracts genre, duration, rating, city and show period', () => {
    const intent = parseNaturalMovieQuery(
        'Highly rated funny English movie under 2 hours tonight in Mumbai',
        ['Mumbai', 'Delhi']
    );
    assert.deepEqual(intent.genres, ['Comedy']);
    assert.deepEqual(intent.languages, ['English']);
    assert.equal(intent.max_duration_min, 120);
    assert.equal(intent.min_rating, 7.5);
    assert.equal(intent.city, 'Mumbai');
    assert.equal(intent.show_period, 'night');
    assert.equal(intent.date_hint, 'today');
});

test('demand forecast never predicts fewer seats than already reserved', () => {
    const forecast = calculateDemandForecast({
        show_id: 1, movie_name: 'Example', theatre_name: 'Example Theatre', city: 'Mumbai', screen_name: 'Screen 1',
        starts_at: '2026-06-20T19:00:00', rating: 8, capacity: 100, reserved_seats: 72,
        movie_booking_samples: 3, movie_show_samples: 1, theatre_booking_samples: 4,
        theatre_show_samples: 2, interest_events: 2
    }, 10);
    assert.ok(forecast.predicted_attendance >= 72);
    assert.ok(forecast.predicted_attendance <= 100);
    assert.equal(forecast.confidence, 'low');
});

test('forecast confidence is tied to real sample size', () => {
    assert.equal(confidenceFor(0).level, 'low');
    assert.equal(confidenceFor(12).level, 'medium');
    assert.equal(confidenceFor(40).level, 'high');
});
