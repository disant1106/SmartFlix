const pool = require('./db');

async function hasColumn(conn, table, column) {
    const [rows] = await conn.query(`
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?
    `, [table, column]);
    return rows.length > 0;
}

async function hasIndex(conn, table, index) {
    const [rows] = await conn.query(`
        SELECT 1 FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?
    `, [table, index]);
    return rows.length > 0;
}

function parseShowDateTime(showDate, showTime) {
    const date = showDate instanceof Date
        ? [showDate.getFullYear(), String(showDate.getMonth() + 1).padStart(2, '0'), String(showDate.getDate()).padStart(2, '0')].join('-')
        : String(showDate).slice(0, 10);
    const match12 = String(showTime).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    const match24 = String(showTime).trim().match(/^([01]?\d|2[0-3]):(\d{2})$/);
    let hour;
    let minute;
    if (match12) {
        hour = Number(match12[1]) % 12 + (match12[3].toUpperCase() === 'PM' ? 12 : 0);
        minute = Number(match12[2]);
    } else if (match24) {
        hour = Number(match24[1]);
        minute = Number(match24[2]);
    } else {
        hour = 12;
        minute = 0;
    }
    return `${date} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

function buildScreenSeats(screenId) {
    const rows = [
        ['A', 20, 'Silver'], ['B', 20, 'Silver'],
        ['C', 20, 'Gold'], ['D', 20, 'Gold'],
        ['E', 15, 'Platinum'], ['F', 15, 'Platinum']
    ];
    return rows.flatMap(([row, count, category], rowIndex) =>
        Array.from({ length: count }, (_, index) => [
            screenId,
            `${row}${index + 1}`,
            category,
            row,
            index + 1,
            rowIndex >= 4 && (index === 0 || index === count - 1) ? 1 : 0
        ])
    );
}

async function ensureScreenSeats(conn, screenId) {
    const [countRows] = await conn.query('SELECT COUNT(*) count FROM screen_seats WHERE screen_id = ?', [screenId]);
    if (!Number(countRows[0].count)) {
        await conn.query(`
            INSERT INTO screen_seats
                (screen_id, seat_number, seat_category, row_label, seat_index, is_accessible)
            VALUES ?
        `, [buildScreenSeats(screenId)]);
    }
}

async function migrate() {
    const conn = await pool.getConnection();
    try {
        await conn.query(`
            CREATE TABLE IF NOT EXISTS screens (
                screen_id INT PRIMARY KEY AUTO_INCREMENT,
                theatre_id INT NOT NULL,
                screen_name VARCHAR(50) NOT NULL,
                capacity INT NOT NULL DEFAULT 110 CHECK (capacity > 0),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (theatre_id) REFERENCES theatre(theatre_id) ON DELETE RESTRICT,
                UNIQUE KEY unique_theatre_screen (theatre_id, screen_name)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS screen_seats (
                screen_seat_id INT PRIMARY KEY AUTO_INCREMENT,
                screen_id INT NOT NULL,
                seat_number VARCHAR(10) NOT NULL,
                seat_category ENUM('Silver', 'Gold', 'Platinum') NOT NULL DEFAULT 'Silver',
                row_label VARCHAR(5) NOT NULL,
                seat_index INT NOT NULL CHECK (seat_index > 0),
                is_accessible BOOLEAN NOT NULL DEFAULT FALSE,
                FOREIGN KEY (screen_id) REFERENCES screens(screen_id) ON DELETE RESTRICT,
                UNIQUE KEY unique_screen_seat (screen_id, seat_number)
            )
        `);

        if (!(await hasColumn(conn, 'shows', 'screen_id'))) {
            await conn.query('ALTER TABLE shows ADD COLUMN screen_id INT NULL AFTER theatre_id');
            await conn.query('ALTER TABLE shows ADD CONSTRAINT fk_shows_screen FOREIGN KEY (screen_id) REFERENCES screens(screen_id) ON DELETE RESTRICT');
        }
        if (!(await hasColumn(conn, 'shows', 'starts_at'))) {
            await conn.query('ALTER TABLE shows ADD COLUMN starts_at DATETIME NULL AFTER show_date');
        }
        if (!(await hasColumn(conn, 'shows', 'status'))) {
            await conn.query("ALTER TABLE shows ADD COLUMN status ENUM('scheduled','cancelled','completed') NOT NULL DEFAULT 'scheduled'");
        }

        const [theatres] = await conn.query('SELECT theatre_id, GREATEST(total_screens, 1) total_screens FROM theatre ORDER BY theatre_id');
        const screensByTheatre = new Map();
        for (const theatre of theatres) {
            for (let number = 1; number <= Number(theatre.total_screens); number++) {
                await conn.query(
                    'INSERT IGNORE INTO screens (theatre_id, screen_name, capacity) VALUES (?, ?, 110)',
                    [theatre.theatre_id, `Screen ${number}`]
                );
            }
            const [screens] = await conn.query('SELECT screen_id FROM screens WHERE theatre_id = ? ORDER BY screen_id', [theatre.theatre_id]);
            screensByTheatre.set(Number(theatre.theatre_id), screens.map(row => Number(row.screen_id)));
            for (const screen of screens) await ensureScreenSeats(conn, screen.screen_id);
        }

        const occupied = new Map();
        const [assignedShows] = await conn.query(`
            SELECT theatre_id, screen_id, DATE_FORMAT(starts_at, '%Y-%m-%d %H:%i:%s') starts_at
            FROM shows WHERE screen_id IS NOT NULL AND starts_at IS NOT NULL
        `);
        for (const show of assignedShows) {
            const key = `${Number(show.theatre_id)}:${show.starts_at}`;
            const used = occupied.get(key) || new Set();
            used.add(Number(show.screen_id));
            occupied.set(key, used);
        }

        const [shows] = await conn.query(`
            SELECT show_id, theatre_id, show_date, show_time
            FROM shows
            WHERE screen_id IS NULL OR starts_at IS NULL
            ORDER BY theatre_id, show_date, show_time, show_id
        `);
        for (const show of shows) {
            const theatreId = Number(show.theatre_id);
            const startsAt = parseShowDateTime(show.show_date, show.show_time);
            const key = `${theatreId}:${startsAt}`;
            const used = occupied.get(key) || new Set();
            let screenId = (screensByTheatre.get(theatreId) || []).find(id => !used.has(id));
            if (!screenId) {
                const [result] = await conn.query(
                    'INSERT INTO screens (theatre_id, screen_name, capacity) VALUES (?, ?, 110)',
                    [theatreId, `Overflow ${show.show_id}`]
                );
                screenId = Number(result.insertId);
                screensByTheatre.get(theatreId).push(screenId);
                await ensureScreenSeats(conn, screenId);
            }
            used.add(screenId);
            occupied.set(key, used);
            await conn.query('UPDATE shows SET screen_id = ?, starts_at = ? WHERE show_id = ?', [screenId, startsAt, show.show_id]);
        }

        await conn.query('ALTER TABLE shows MODIFY screen_id INT NOT NULL, MODIFY starts_at DATETIME NOT NULL');
        if (!(await hasIndex(conn, 'shows', 'unique_screen_start'))) {
            await conn.query('CREATE UNIQUE INDEX unique_screen_start ON shows(screen_id, starts_at)');
        }

        await conn.query(`
            CREATE TABLE IF NOT EXISTS seat_holds (
                hold_id CHAR(36) PRIMARY KEY,
                user_id INT NOT NULL,
                show_id INT NOT NULL,
                status ENUM('active','converted','released','expired') NOT NULL DEFAULT 'active',
                expires_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
                FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE RESTRICT,
                INDEX idx_hold_expiry (status, expires_at)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS seat_hold_items (
                hold_id CHAR(36) NOT NULL,
                show_id INT NOT NULL,
                screen_seat_id INT NOT NULL,
                PRIMARY KEY (hold_id, screen_seat_id),
                UNIQUE KEY unique_held_show_seat (show_id, screen_seat_id),
                FOREIGN KEY (hold_id) REFERENCES seat_holds(hold_id) ON DELETE CASCADE,
                FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE RESTRICT,
                FOREIGN KEY (screen_seat_id) REFERENCES screen_seats(screen_seat_id) ON DELETE RESTRICT
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS orders (
                order_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                public_id CHAR(36) UNIQUE NOT NULL,
                user_id INT NOT NULL,
                hold_id CHAR(36),
                idempotency_key VARCHAR(64) NOT NULL,
                status ENUM('pending','confirmed','cancelled','expired') NOT NULL DEFAULT 'pending',
                currency CHAR(3) NOT NULL DEFAULT 'INR',
                seats_total DECIMAL(10,2) NOT NULL DEFAULT 0,
                food_total DECIMAL(10,2) NOT NULL DEFAULT 0,
                total_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
                UNIQUE KEY unique_user_idempotency (user_id, idempotency_key),
                INDEX idx_orders_user_created (user_id, created_at)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS order_seats (
                order_seat_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                order_id BIGINT NOT NULL,
                show_id INT NOT NULL,
                screen_seat_id INT NOT NULL,
                seat_number VARCHAR(10) NOT NULL,
                seat_category VARCHAR(20) NOT NULL,
                unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price > 0),
                FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE RESTRICT,
                FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE RESTRICT,
                FOREIGN KEY (screen_seat_id) REFERENCES screen_seats(screen_seat_id) ON DELETE RESTRICT,
                UNIQUE KEY unique_order_show_seat (show_id, screen_seat_id)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS order_food (
                order_food_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                order_id BIGINT NOT NULL,
                item_id INT NOT NULL,
                item_name VARCHAR(100) NOT NULL,
                unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
                quantity INT NOT NULL CHECK (quantity > 0),
                FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE RESTRICT,
                FOREIGN KEY (item_id) REFERENCES food_items(item_id) ON DELETE RESTRICT,
                UNIQUE KEY unique_order_food_item (order_id, item_id)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS order_payments (
                order_payment_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                order_id BIGINT NOT NULL UNIQUE,
                provider VARCHAR(30) NOT NULL DEFAULT 'mock',
                provider_reference CHAR(36) UNIQUE NOT NULL,
                payment_mode ENUM('UPI','Card','Net Banking') NOT NULL,
                status ENUM('created','processing','paid','failed','refunded') NOT NULL DEFAULT 'created',
                amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE RESTRICT
            )
        `);

        console.log(`Phase 3 migration complete: ${theatres.length} theatres and ${shows.length} shows migrated.`);
    } finally {
        conn.release();
        await pool.end();
    }
}

migrate().catch(error => {
    console.error('Phase 3 migration failed:', error.message);
    process.exitCode = 1;
});
