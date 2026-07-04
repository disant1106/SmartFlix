const express = require('express');
const crypto = require('crypto');
const pool = require('../../db');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { authenticate } = require('../middleware/auth');
const {
    createRateLimiter,
    createSession,
    hashPassword,
    isValidEmail,
    normalizeEmail,
    sessionCookie,
    sessionTokenHash,
    verifyPassword
} = require('../../security');
const { queueNotification } = require('../services/notificationService');

const router = express.Router();
const authLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: 'Too many authentication attempts. Please try again later.'
});

router.post('/register', authLimiter, asyncHandler(async (req, res) => {
    const name = String(req.body.name || '').trim();
    const email = normalizeEmail(req.body.email);
    const phone = String(req.body.phone || '').trim() || null;
    const password = String(req.body.password || '');
    if (!name || name.length > 50 || !isValidEmail(email)) {
        return res.status(400).json({ error: 'Enter a valid name and email address' });
    }
    if (password.length < 8 || password.length > 128) {
        return res.status(400).json({ error: 'Password must be between 8 and 128 characters' });
    }
    if (phone && !/^\+?[0-9]{8,15}$/.test(phone)) {
        return res.status(400).json({ error: 'Enter a valid phone number' });
    }
    try {
        const [result] = await pool.query(
            'INSERT INTO users (name, email, phone, password) VALUES (?, ?, ?, ?)',
            [name, email, phone, await hashPassword(password)]
        );
        const token = await createSession(pool, result.insertId);
        res.setHeader('Set-Cookie', sessionCookie(token));
        res.status(201).json({ message: 'Registration successful', user: { user_id: result.insertId, name, email, phone, role: 'user' } });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Email or phone is already registered' });
        throw error;
    }
}));

router.post('/login', authLimiter, asyncHandler(async (req, res) => {
    const identifier = String(req.body.identifier || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!identifier || !password) return res.status(400).json({ error: 'Email/Phone and password are required' });
    const [rows] = await pool.query(
        'SELECT user_id, name, email, phone, role, password FROM users WHERE email = ? OR phone = ? LIMIT 1',
        [identifier, identifier]
    );
    if (!rows.length || !(await verifyPassword(password, rows[0].password))) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }
    const token = await createSession(pool, rows[0].user_id);
    res.setHeader('Set-Cookie', sessionCookie(token));
    const { password: ignored, ...user } = rows[0];
    res.json({ message: 'Login successful', user });
}));

router.get('/me', authenticate, (req, res) => res.json({ user: req.user }));

router.post('/logout', authenticate, asyncHandler(async (req, res) => {
    await pool.query('DELETE FROM user_sessions WHERE token_hash = ?', [sessionTokenHash(req.sessionToken)]);
    res.setHeader('Set-Cookie', sessionCookie('', 0));
    res.json({ message: 'Logged out' });
}));

router.post('/password-reset/request', authLimiter, asyncHandler(async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const [users] = await pool.query('SELECT user_id, email FROM users WHERE email = ? LIMIT 1', [email]);
    let developmentToken;
    if (users.length) {
        const token = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        await pool.query('DELETE FROM password_reset_tokens WHERE user_id = ? OR expires_at <= NOW() OR used_at IS NOT NULL', [users[0].user_id]);
        await pool.query('INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE))', [users[0].user_id, tokenHash]);
        await queueNotification(pool, {
            userId: users[0].user_id, recipient: users[0].email, template: 'password_reset',
            payload: { token, expires_in_minutes: 15 }
        });
        if (process.env.NODE_ENV !== 'production') developmentToken = token;
    }
    res.json({
        message: 'If that account exists, a reset instruction has been queued.',
        ...(developmentToken ? { development_token: developmentToken } : {})
    });
}));

router.post('/password-reset/confirm', authLimiter, asyncHandler(async (req, res) => {
    const token = String(req.body.token || '');
    const newPassword = String(req.body.new_password || '');
    if (!/^[a-f0-9]{64}$/i.test(token) || newPassword.length < 8 || newPassword.length > 128) {
        return res.status(400).json({ error: 'Valid reset token and password are required' });
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [rows] = await conn.query('SELECT reset_id, user_id FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW() FOR UPDATE', [tokenHash]);
        if (!rows.length) throw new AppError(400, 'Reset token is invalid or expired');
        await conn.query('UPDATE users SET password = ? WHERE user_id = ?', [await hashPassword(newPassword), rows[0].user_id]);
        await conn.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE reset_id = ?', [rows[0].reset_id]);
        await conn.query('DELETE FROM user_sessions WHERE user_id = ?', [rows[0].user_id]);
        await conn.commit();
        res.json({ message: 'Password reset successful. Please log in again.' });
    } catch (error) {
        await conn.rollback(); throw error;
    } finally { conn.release(); }
}));

module.exports = router;
