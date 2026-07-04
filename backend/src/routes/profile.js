const express = require('express');
const pool = require('../../db');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { authenticate } = require('../middleware/auth');
const { hashPassword, sessionTokenHash, verifyPassword } = require('../../security');
const { queueNotification } = require('../services/notificationService');

const router = express.Router();
router.use(authenticate);

router.get('/profile', (req, res) => res.json({ user: req.user }));

router.patch('/profile', asyncHandler(async (req, res) => {
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').trim() || null;
    if (!name || name.length > 50 || (phone && !/^\+?[0-9]{8,15}$/.test(phone))) throw new AppError(400, 'Enter a valid name and phone number');
    try {
        await pool.query('UPDATE users SET name = ?, phone = ? WHERE user_id = ?', [name, phone, req.user.user_id]);
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError(409, 'Phone number is already registered');
        throw error;
    }
    res.json({ message: 'Profile updated', user: { ...req.user, name, phone } });
}));

router.post('/profile/password', asyncHandler(async (req, res) => {
    const currentPassword = String(req.body.current_password || '');
    const newPassword = String(req.body.new_password || '');
    if (newPassword.length < 8 || newPassword.length > 128) throw new AppError(400, 'New password must be between 8 and 128 characters');
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [[user]] = await conn.query('SELECT password, email FROM users WHERE user_id = ? FOR UPDATE', [req.user.user_id]);
        if (!user || !(await verifyPassword(currentPassword, user.password))) throw new AppError(401, 'Current password is incorrect');
        await conn.query('UPDATE users SET password = ? WHERE user_id = ?', [await hashPassword(newPassword), req.user.user_id]);
        await conn.query('DELETE FROM user_sessions WHERE user_id = ? AND token_hash <> ?', [req.user.user_id, sessionTokenHash(req.sessionToken)]);
        await queueNotification(conn, { userId: req.user.user_id, recipient: user.email, template: 'password_changed', payload: {} });
        await conn.commit();
        res.json({ message: 'Password changed; other sessions were signed out' });
    } catch (error) {
        await conn.rollback(); throw error;
    } finally { conn.release(); }
}));

module.exports = router;
