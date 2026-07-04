const pool = require('./db');
const { hashPassword } = require('./security');

async function migrate() {
    const conn = await pool.getConnection();
    try {
        await conn.query(`
            CREATE TABLE IF NOT EXISTS user_sessions (
                session_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                token_hash CHAR(64) UNIQUE NOT NULL,
                user_id INT NOT NULL,
                expires_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
                INDEX idx_session_expiry (expires_at)
            )
        `);

        const [users] = await conn.query('SELECT user_id, password FROM users');
        let upgraded = 0;
        for (const user of users) {
            if (!String(user.password).startsWith('scrypt$')) {
                await conn.query('UPDATE users SET password = ? WHERE user_id = ?', [await hashPassword(user.password), user.user_id]);
                upgraded += 1;
            }
        }
        console.log(`Security migration complete. Upgraded ${upgraded} password(s).`);
    } finally {
        conn.release();
        await pool.end();
    }
}

migrate().catch(error => {
    console.error('Security migration failed:', error.message);
    process.exitCode = 1;
});
