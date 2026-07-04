const express = require('express');
const path = require('path');
const crypto = require('crypto');
const pool = require('../db');
const { sameOriginMutations, securityHeaders } = require('../security');
const authRoutes = require('./routes/auth');
const catalogRoutes = require('./routes/catalog');
const bookingRoutes = require('./routes/bookings');
const adminRoutes = require('./routes/admin');
const profileRoutes = require('./routes/profile');
const recommendationRoutes = require('./routes/recommendations');
const config = require('../config');
const { version } = require('../package.json');

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);
app.use((req, res, next) => {
    req.requestId = req.get('x-request-id') || crypto.randomUUID();
    res.setHeader('X-Request-ID', req.requestId);
    if (config.isProduction) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
});
app.use(securityHeaders);
app.use(express.json({ limit: '100kb' }));
app.use(sameOriginMutations);
app.use(express.static(path.join(__dirname, '..', '..', 'frontend')));

app.get('/api/health', (req, res) => res.json({
    status: 'ok',
    service: 'smartflix-api',
    version,
    environment: config.nodeEnv,
    commit: process.env.APP_COMMIT || null,
    uptime_seconds: Math.floor(process.uptime())
}));
app.get('/api/ready', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'ready', database: 'connected' });
    } catch (error) {
        console.error(JSON.stringify({
            level: 'error', request_id: req.requestId, path: req.path,
            error: 'Database readiness check failed', code: error.code
        }));
        res.status(503).json({ status: 'not_ready', database: 'unavailable', request_id: req.requestId });
    }
});
app.use('/api', authRoutes);
app.use('/api', recommendationRoutes);
app.use('/api', catalogRoutes);
app.use('/api', bookingRoutes);
app.use('/api', profileRoutes);
app.use('/api/admin', adminRoutes);

app.post('/api/book', (req, res) => {
    res.status(410).json({ error: 'Legacy booking endpoint retired. Create a seat hold and submit one atomic order.' });
});
app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found' }));

app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', '..', 'frontend', 'index.html')));

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error.status) || 500;
    if (status >= 500) {
        console.error(JSON.stringify({ level: 'error', request_id: req.requestId, method: req.method, path: req.path, error: error.message, code: error.code }));
    }
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : error.message, code: error.code || undefined, request_id: req.requestId });
});

module.exports = app;
