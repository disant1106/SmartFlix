const pool = require('../../db');
const { readCookies, sessionCookie, sessionTokenHash } = require('../../security');

async function findSessionUser(token) {
    if (!token) return null;
    const [rows] = await pool.query(`
        SELECT u.user_id, u.name, u.email, u.phone, u.role
        FROM user_sessions us
        JOIN users u ON u.user_id = us.user_id
        WHERE us.token_hash = ? AND us.expires_at > NOW()
    `, [sessionTokenHash(token)]);
    return rows[0] || null;
}

async function authenticate(req, res, next) {
    try {
        const token = readCookies(req.headers.cookie).smartflix_session;
        if (!token) return res.status(401).json({ error: 'Authentication required' });
        const user = await findSessionUser(token);
        if (!user) {
            res.setHeader('Set-Cookie', sessionCookie('', 0));
            return res.status(401).json({ error: 'Session expired. Please log in again.' });
        }
        req.user = user;
        req.sessionToken = token;
        next();
    } catch (error) {
        next(error);
    }
}

async function optionalAuthenticate(req, res, next) {
    try {
        const token = readCookies(req.headers.cookie).smartflix_session;
        if (!token) return next();
        const user = await findSessionUser(token);
        if (!user) {
            res.setHeader('Set-Cookie', sessionCookie('', 0));
            return next();
        }
        req.user = user;
        req.sessionToken = token;
        next();
    } catch (error) {
        next(error);
    }
}

function requireAdmin(req, res, next) {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
    next();
}

module.exports = { authenticate, optionalAuthenticate, requireAdmin };
