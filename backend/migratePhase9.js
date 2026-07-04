const pool = require('./db');

async function migrate() {
    const conn = await pool.getConnection();
    try {
        await conn.query(`
            CREATE TABLE IF NOT EXISTS user_preferences (
                user_id INT PRIMARY KEY,
                favorite_genres JSON NOT NULL,
                preferred_languages JSON NOT NULL,
                preferred_show_period ENUM('any','morning','afternoon','evening','night') NOT NULL DEFAULT 'any',
                max_duration_min INT NULL,
                viewing_group ENUM('solo','couple','family','friends') NOT NULL DEFAULT 'solo',
                personalization_enabled BOOLEAN NOT NULL DEFAULT FALSE,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS user_behavior_events (
                event_id BIGINT PRIMARY KEY AUTO_INCREMENT,
                user_id INT NOT NULL,
                event_type ENUM('movie_view','search','recommendation_impression','recommendation_click') NOT NULL,
                movie_id INT NULL,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
                FOREIGN KEY (movie_id) REFERENCES movies(movie_id) ON DELETE SET NULL,
                INDEX idx_behavior_user_time (user_id, created_at),
                INDEX idx_behavior_movie_type_time (movie_id, event_type, created_at)
            )
        `);
        await conn.query(`
            CREATE TABLE IF NOT EXISTS seat_recommendation_events (
                recommendation_id CHAR(36) PRIMARY KEY,
                user_id INT NULL,
                show_id INT NOT NULL,
                requested_count TINYINT NOT NULL,
                preferences JSON NOT NULL,
                recommended_seats JSON NOT NULL,
                accepted BOOLEAN NULL,
                accepted_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE SET NULL,
                FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE,
                INDEX idx_seat_recommendation_show_time (show_id, created_at),
                INDEX idx_seat_recommendation_user_time (user_id, created_at)
            )
        `);
        console.log('Phase 9 migration complete.');
    } finally {
        conn.release();
        await pool.end();
    }
}

migrate().catch(error => {
    console.error('Phase 9 migration failed:', error.message);
    process.exitCode = 1;
});
