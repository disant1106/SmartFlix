const pool = require('./db');

async function hasColumn(conn, table, column) {
    const [rows] = await conn.query(`
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?
    `, [table, column]);
    return rows.length > 0;
}

async function addColumn(conn, table, column, definition) {
    if (!(await hasColumn(conn, table, column))) {
        await conn.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
}

async function migrate() {
    const conn = await pool.getConnection();
    try {
        await addColumn(conn, 'users', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
        await addColumn(conn, 'food_items', 'stock_quantity', 'INT NOT NULL DEFAULT 100 CHECK (stock_quantity >= 0)');
        await addColumn(conn, 'food_items', 'is_active', 'BOOLEAN NOT NULL DEFAULT TRUE');
        await addColumn(conn, 'orders', 'cancelled_at', 'DATETIME NULL');
        await addColumn(conn, 'orders', 'cancellation_reason', 'VARCHAR(255) NULL');
        await addColumn(conn, 'orders', 'subtotal', 'DECIMAL(10,2) NOT NULL DEFAULT 0');
        await addColumn(conn, 'orders', 'discount_amount', 'DECIMAL(10,2) NOT NULL DEFAULT 0');
        await addColumn(conn, 'orders', 'convenience_fee', 'DECIMAL(10,2) NOT NULL DEFAULT 0');
        await addColumn(conn, 'orders', 'tax_amount', 'DECIMAL(10,2) NOT NULL DEFAULT 0');
        await addColumn(conn, 'order_payments', 'refunded_at', 'DATETIME NULL');

        await conn.query(`
            CREATE TABLE IF NOT EXISTS order_events (
                event_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                order_id BIGINT NOT NULL,
                actor_user_id INT,
                event_type ENUM('created','confirmed','cancelled','refund_recorded','ticket_viewed') NOT NULL,
                metadata JSON,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE RESTRICT,
                FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE SET NULL,
                INDEX idx_order_events_order_time (order_id, created_at)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS notification_outbox (
                notification_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                user_id INT NOT NULL,
                order_id BIGINT,
                channel ENUM('email','sms') NOT NULL DEFAULT 'email',
                recipient VARCHAR(254) NOT NULL,
                template VARCHAR(50) NOT NULL,
                payload JSON NOT NULL,
                status ENUM('pending','simulated','sent','failed') NOT NULL DEFAULT 'pending',
                attempts INT NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                processed_at DATETIME,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
                FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE RESTRICT,
                INDEX idx_outbox_status_created (status, created_at)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                reset_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                user_id INT NOT NULL,
                token_hash CHAR(64) UNIQUE NOT NULL,
                expires_at DATETIME NOT NULL,
                used_at DATETIME,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
                INDEX idx_password_reset_expiry (expires_at, used_at)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS coupons (
                code VARCHAR(30) PRIMARY KEY,
                discount_type ENUM('percent','fixed') NOT NULL,
                discount_value DECIMAL(10,2) NOT NULL CHECK (discount_value > 0),
                max_discount DECIMAL(10,2),
                minimum_subtotal DECIMAL(10,2) NOT NULL DEFAULT 0,
                starts_at DATETIME NOT NULL,
                expires_at DATETIME NOT NULL,
                total_usage_limit INT,
                per_user_limit INT NOT NULL DEFAULT 1,
                is_active BOOLEAN NOT NULL DEFAULT TRUE
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS coupon_redemptions (
                redemption_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                code VARCHAR(30) NOT NULL,
                order_id BIGINT NOT NULL UNIQUE,
                user_id INT NOT NULL,
                discount_amount DECIMAL(10,2) NOT NULL,
                status ENUM('used','reversed') NOT NULL DEFAULT 'used',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                reversed_at DATETIME,
                FOREIGN KEY (code) REFERENCES coupons(code) ON DELETE RESTRICT,
                FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE RESTRICT,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
                INDEX idx_coupon_user_status (code, user_id, status)
            )
        `);
        await conn.query(`
            INSERT INTO coupons
                (code, discount_type, discount_value, max_discount, minimum_subtotal,
                 starts_at, expires_at, total_usage_limit, per_user_limit, is_active)
            VALUES ('FIRST50', 'percent', 50, 200, 100, '2025-01-01 00:00:00', '2030-12-31 23:59:59', 10000, 1, TRUE)
            ON DUPLICATE KEY UPDATE code = VALUES(code)
        `);

        console.log('Phase 7 migration complete.');
    } finally {
        conn.release();
        await pool.end();
    }
}

migrate().catch(error => {
    console.error('Phase 7 migration failed:', error.message);
    process.exitCode = 1;
});
