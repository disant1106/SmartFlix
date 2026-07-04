const pool = require('./db');

function formatDate(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

async function repairShows() {
    const conn = await pool.getConnection();
    try {
        const [screens] = await conn.query('SELECT screen_id, theatre_id FROM screens ORDER BY theatre_id, screen_id');
        if (!screens.length) throw new Error('No screens exist. Run the Phase 3 migration first.');

        const [movies] = await conn.query(`
            SELECT m.movie_id
            FROM movies m
            LEFT JOIN shows s ON s.movie_id = m.movie_id AND s.show_date >= CURDATE()
            GROUP BY m.movie_id
            HAVING COUNT(s.show_id) = 0
            ORDER BY m.movie_id
        `);

        const times = ['10:00 AM', '01:30 PM', '05:00 PM', '08:30 PM', '10:45 PM'];
        await conn.beginTransaction();
        for (let index = 0; index < movies.length; index++) {
            const movie = movies[index];
            const screen = screens[index % screens.length];
            const showDate = new Date();
            showDate.setDate(showDate.getDate() + 1 + (index % 7));
            const time24 = ['10:00', '13:30', '17:00', '20:30', '22:45'][index % 5];
            const date = formatDate(showDate);
            await conn.query(`
                INSERT INTO shows
                    (movie_id, theatre_id, screen_id, show_time, show_date, starts_at, price_multiplier, status)
                VALUES (?, ?, ?, ?, ?, ?, 1, 'scheduled')
            `, [movie.movie_id, screen.theatre_id, screen.screen_id, time24, date, `${date} ${time24}:00`]);
        }
        await conn.commit();
        console.log(`Added upcoming shows for ${movies.length} movie(s) without one.`);
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
        await pool.end();
    }
}

repairShows().catch(error => {
    console.error('Show repair failed:', error.message);
    process.exitCode = 1;
});
