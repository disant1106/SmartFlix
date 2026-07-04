const app = require('./src/app');
const pool = require('./db');
const config = require('./config');

const server = app.listen(config.port, () => {
    console.log(`SmartFlix server running on http://localhost:${config.port} (${config.nodeEnv})`);
});

async function shutdown(signal) {
    console.log(`${signal} received; closing server.`);
    server.close(async () => {
        await pool.end();
        process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
