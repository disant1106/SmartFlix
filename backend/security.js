const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = await scrypt(password, salt, 64);
    return `scrypt$${salt}$${derived.toString('hex')}`;
}

async function verifyPassword(password, storedValue) {
    if (!storedValue || typeof storedValue !== 'string') return false;
    if (!storedValue.startsWith('scrypt$')) {
        // Temporary migration path for the original demo database.
        const actual = Buffer.from(password);
        const expected = Buffer.from(storedValue);
        return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    }

    const [, salt, expectedHex] = storedValue.split('$');
    if (!salt || !expectedHex) return false;
    const actual = await scrypt(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function sessionTokenHash(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function readCookies(header = '') {
    return header.split(';').reduce((cookies, part) => {
        const separator = part.indexOf('=');
        if (separator === -1) return cookies;
        const name = part.slice(0, separator).trim();
        const value = part.slice(separator + 1).trim();
        if (name) cookies[name] = decodeURIComponent(value);
        return cookies;
    }, {});
}

function sessionCookie(token, maxAgeSeconds = SESSION_TTL_MS / 1000) {
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    return `smartflix_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${secure}`;
}

async function createSession(conn, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await conn.query(
        'INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
        [sessionTokenHash(token), userId, expiresAt]
    );
    return token;
}

function securityHeaders(req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    next();
}

function sameOriginMutations(req, res, next) {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) return next();
    try {
        if (new URL(origin).host !== req.get('host')) {
            return res.status(403).json({ error: 'Cross-origin request rejected' });
        }
    } catch {
        return res.status(403).json({ error: 'Invalid request origin' });
    }
    next();
}

function createRateLimiter({ windowMs, max, message }) {
    const attempts = new Map();
    return (req, res, next) => {
        const now = Date.now();
        if (attempts.size > 10000) {
            for (const [storedKey, storedRecord] of attempts) {
                if (storedRecord.resetAt <= now) attempts.delete(storedKey);
            }
        }
        const key = req.ip;
        const record = attempts.get(key);
        if (!record || record.resetAt <= now) {
            attempts.set(key, { count: 1, resetAt: now + windowMs });
            return next();
        }
        record.count += 1;
        if (record.count > max) {
            res.setHeader('Retry-After', Math.ceil((record.resetAt - now) / 1000));
            return res.status(429).json({ error: message });
        }
        next();
    };
}

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function isPositiveInteger(value) {
    return Number.isInteger(Number(value)) && Number(value) > 0;
}

module.exports = {
    createRateLimiter,
    createSession,
    hashPassword,
    isPositiveInteger,
    isValidEmail,
    normalizeEmail,
    readCookies,
    sameOriginMutations,
    securityHeaders,
    sessionCookie,
    sessionTokenHash,
    verifyPassword
};
