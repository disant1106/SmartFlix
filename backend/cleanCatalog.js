const pool = require('./db');

async function cleanCatalog() {
    const conn = await pool.getConnection();
    let removedDuplicates = 0;
    let removedTestMovies = 0;
    try {
        await conn.beginTransaction();
        const [groups] = await conn.query(`
            SELECT movie_name, genre, GROUP_CONCAT(movie_id ORDER BY movie_id) AS ids
            FROM movies
            GROUP BY movie_name, genre
            HAVING COUNT(*) > 1
        `);

        for (const group of groups) {
            const ids = group.ids.split(',').map(Number);
            const canonicalId = ids.shift();
            if (!ids.length) continue;
            const placeholders = ids.map(() => '?').join(',');
            await conn.query(`UPDATE shows SET movie_id = ? WHERE movie_id IN (${placeholders})`, [canonicalId, ...ids]);
            const [result] = await conn.query(`DELETE FROM movies WHERE movie_id IN (${placeholders})`, ids);
            removedDuplicates += result.affectedRows;
        }

        const [testMovies] = await conn.query(`
            SELECT m.movie_id
            FROM movies m
            LEFT JOIN shows s ON s.movie_id = m.movie_id
            LEFT JOIN booking b ON b.show_id = s.show_id
            WHERE m.movie_name LIKE 'TEST\\_%'
            GROUP BY m.movie_id
            HAVING COUNT(b.booking_id) = 0
        `);
        if (testMovies.length) {
            const ids = testMovies.map(movie => movie.movie_id);
            const placeholders = ids.map(() => '?').join(',');
            const [result] = await conn.query(`DELETE FROM movies WHERE movie_id IN (${placeholders})`, ids);
            removedTestMovies = result.affectedRows;
        }

        const [indexRows] = await conn.query(`
            SELECT 1
            FROM information_schema.statistics
            WHERE table_schema = DATABASE() AND table_name = 'movies' AND index_name = 'unique_movie_genre'
        `);
        if (!indexRows.length) {
            await conn.query('CREATE UNIQUE INDEX unique_movie_genre ON movies(movie_name, genre)');
        }

        await conn.commit();
        console.log(`Catalog cleanup complete. Removed ${removedDuplicates} duplicate and ${removedTestMovies} unbooked test movie row(s).`);
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
        await pool.end();
    }
}

cleanCatalog().catch(error => {
    console.error('Catalog cleanup failed:', error.message);
    process.exitCode = 1;
});
