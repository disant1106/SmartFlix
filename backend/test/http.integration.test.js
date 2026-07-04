const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const pool = require('../db');

let server;
let baseUrl;

test.before(async () => {
    await new Promise(resolve => {
        server = app.listen(0, '127.0.0.1', () => {
            baseUrl = `http://127.0.0.1:${server.address().port}`;
            resolve();
        });
    });
});

test.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
});

test('health endpoint includes a request id', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('x-request-id'));
    const body = await response.json();
    assert.equal(body.service, 'smartflix-api');
    assert.equal(body.status, 'ok');
});

test('readiness endpoint verifies the database connection', async () => {
    const response = await fetch(`${baseUrl}/api/ready`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ready', database: 'connected' });
});

test('server session authenticates a user and blocks admin access', async () => {
    const login = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identifier: 'rahul@email.com', password: 'password123' })
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const profile = await fetch(`${baseUrl}/api/me`, { headers: { cookie } });
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).user.email, 'rahul@email.com');
    const admin = await fetch(`${baseUrl}/api/admin/revenue`, { headers: { cookie } });
    assert.equal(admin.status, 403);
});

test('booking history requires authentication', async () => {
    assert.equal((await fetch(`${baseUrl}/api/bookings`)).status, 401);
});

test('Phase 9 stores opt-in preferences and returns explainable recommendations', async () => {
    const email = `phase9-${Date.now()}@example.com`;
    let userId;
    try {
        const registration = await fetch(`${baseUrl}/api/register`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Phase Nine Test', email, password: 'secure-test-pass' })
        });
        assert.equal(registration.status, 201);
        userId = (await registration.clone().json()).user.user_id;
        const cookie = registration.headers.get('set-cookie').split(';')[0];
        const saved = await fetch(`${baseUrl}/api/preferences`, {
            method: 'PUT', headers: { 'content-type': 'application/json', cookie },
            body: JSON.stringify({
                favorite_genres: ['Sci-Fi'], preferred_languages: ['English'],
                preferred_show_period: 'evening', max_duration_min: 150,
                viewing_group: 'friends', personalization_enabled: true
            })
        });
        assert.equal(saved.status, 200);
        assert.equal((await saved.json()).preferences.personalization_enabled, true);
        const recommendations = await fetch(`${baseUrl}/api/recommendations/movies?limit=5`, { headers: { cookie } });
        const result = await recommendations.json();
        assert.equal(recommendations.status, 200);
        assert.equal(result.strategy, 'hybrid-personalized');
        assert.equal(result.items.length, 5);
        assert.ok(result.items.some(movie => movie.reasons.length));
        const event = await fetch(`${baseUrl}/api/behavior-events`, {
            method: 'POST', headers: { 'content-type': 'application/json', cookie },
            body: JSON.stringify({ event_type: 'movie_view', movie_id: result.items[0].movie_id, metadata: { test: true } })
        });
        assert.equal(event.status, 201);
    } finally {
        if (userId) await pool.query('DELETE FROM users WHERE user_id = ?', [userId]);
    }
});

test('natural-language search exposes its parsed interpretation', async () => {
    const response = await fetch(`${baseUrl}/api/movies/search/natural?q=${encodeURIComponent('highly rated sci-fi under 2 hours')}`);
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.intent.genres[0], 'Sci-Fi');
    assert.equal(result.intent.max_duration_min, 120);
    assert.equal(result.intent.min_rating, 7.5);
    assert.match(result.interpretation, /Sci-Fi/);
});

test('password reset token is single-use and changes the password', async () => {
    const email = `reset-${Date.now()}@example.com`;
    let userId;
    try {
        const registration = await fetch(`${baseUrl}/api/register`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Reset Test', email, password: 'original-pass' })
        });
        assert.equal(registration.status, 201);
        userId = (await registration.json()).user.user_id;
        const request = await fetch(`${baseUrl}/api/password-reset/request`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email })
        });
        const reset = await request.json();
        assert.equal(request.status, 200);
        assert.match(reset.development_token, /^[a-f0-9]{64}$/);
        const confirm = await fetch(`${baseUrl}/api/password-reset/confirm`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: reset.development_token, new_password: 'new-secure-pass' })
        });
        assert.equal(confirm.status, 200);
        const reused = await fetch(`${baseUrl}/api/password-reset/confirm`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: reset.development_token, new_password: 'another-pass' })
        });
        assert.equal(reused.status, 400);
        const login = await fetch(`${baseUrl}/api/login`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ identifier: email, password: 'new-secure-pass' })
        });
        assert.equal(login.status, 200);
    } finally {
        if (userId) {
            await pool.query('DELETE FROM notification_outbox WHERE user_id = ?', [userId]);
            await pool.query('DELETE FROM users WHERE user_id = ?', [userId]);
        }
    }
});
