const fs = require('node:fs');
const path = require('node:path');
const pool = require('./db');

const movieTitles = {
    Action: ['The Dark Knight', 'Mad Max: Fury Road', 'John Wick', 'Die Hard', 'Gladiator', 'The Matrix', 'Avengers: Endgame', 'Terminator 2', 'Lethal Weapon', 'Casino Royale', 'Mission: Impossible', 'Speed', 'Predator', 'Kill Bill', 'Rambo'],
    'Sci-Fi': ['Interstellar', 'Dune', 'Blade Runner 2049', 'Inception', 'The Martian', 'Arrival', 'Avatar', 'Alien', 'E.T.', 'Gravity', 'Minority Report', 'Jurassic Park', 'Star Wars', 'Tenet', 'Ex Machina'],
    Drama: ['Oppenheimer', 'The Godfather', 'Shawshank Redemption', 'Forrest Gump', 'Schindlers List', 'Fight Club', 'Pulp Fiction', 'Goodfellas', '12 Angry Men', 'The Green Mile', 'A Beautiful Mind', 'Whiplash', 'The Social Network', 'Parasite', 'Joker'],
    Comedy: ['3 Idiots', 'The Hangover', 'Superbad', 'Dumb and Dumber', 'Step Brothers', 'Anchorman', 'Tropic Thunder', 'Mean Girls', 'Shaun of the Dead', 'Hot Fuzz', 'Ghostbusters', 'Borat', 'Zoolander', '21 Jump Street', 'Deadpool'],
    Thriller: ['Se7en', 'Silence of the Lambs', 'Prisoners', 'Gone Girl', 'Shutter Island', 'Zodiac', 'Nightcrawler', 'Memento', 'The Usual Suspects', 'No Country for Old Men', 'The Sixth Sense', 'Mystic River', 'Fargo', 'Rear Window', 'Vertigo'],
    Romance: ['La La Land', 'Titanic', 'The Notebook', 'Pride and Prejudice', 'Before Sunrise', 'A Walk to Remember', 'Notting Hill', 'Love Actually', 'About Time', '500 Days of Summer', 'Silver Linings Playbook', 'Casablanca', 'Roman Holiday', 'Amelie', 'Her'],
    Horror: ['The Conjuring', 'Hereditary', 'A Quiet Place', 'Get Out', 'It', 'The Shining', 'Halloween', 'The Exorcist', 'Psycho', 'A Nightmare on Elm Street', 'Scream', 'Saw', 'The Ring', 'Insidious', 'Sinister']
};

function loadPosterManifest() {
    const manifestPath = path.join(__dirname, '..', 'frontend', 'assets', 'posters', 'manifest.json');
    try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        return new Map(Object.values(manifest.movies || {}).map(movie => [movie.movie_name, movie.local_url]));
    } catch {
        console.warn('Poster manifest unavailable; seeded movies will use the local fallback until posters:sync runs.');
        return new Map();
    }
}

async function seedDatabase() {
    try {
        console.log('Starting database seed…');
        const [[existing]] = await pool.query('SELECT COUNT(*) count FROM movies');
        if (Number(existing.count) > 0) {
            console.log(`Seed skipped: catalogue already contains ${existing.count} movies.`);
            return;
        }
        const cachedPosters = loadPosterManifest();
        const movies = [];
        for (const [genre, titles] of Object.entries(movieTitles)) {
            for (let index = 0; index < titles.length; index += 1) {
                const title = titles[index];
                const rating = (7 + ((index + genre.length) % 20) / 10).toFixed(1);
                const basePrice = [100, 150, 200, 250][(index + genre.length) % 4];
                const duration = 100 + ((index * 7 + genre.length) % 60);
                const poster = cachedPosters.get(title) || '/assets/poster-fallback.svg';
                movies.push([title, genre, duration, 'English', rating, basePrice, poster]);
            }
        }

        console.log(`Inserting ${movies.length} movies…`);
        for (const movie of movies) {
            await pool.query(`
                INSERT INTO movies (movie_name, genre, duration_min, language, rating, base_price, poster_url)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `, movie);
        }

        const [theatres] = await pool.query('SELECT theatre_id FROM theatre');
        const [dbMovies] = await pool.query('SELECT movie_id FROM movies');
        const times = ['10:00 AM', '01:30 PM', '05:00 PM', '08:30 PM', '10:45 PM'];
        console.log('Generating shows and seats…');
        for (let index = 0; index < dbMovies.length; index += 1) {
            const movieId = dbMovies[index].movie_id;
            const theatreId = theatres[index % theatres.length].theatre_id;
            const showDate = new Date();
            showDate.setDate(showDate.getDate() + 1 + (index % 7));
            const date = [
                showDate.getFullYear(),
                String(showDate.getMonth() + 1).padStart(2, '0'),
                String(showDate.getDate()).padStart(2, '0')
            ].join('-');
            const multiplier = [0.9, 1, 1.1, 1.2][index % 4];
            const [result] = await pool.query(`
                INSERT INTO shows (movie_id, theatre_id, show_time, show_date, price_multiplier)
                VALUES (?, ?, ?, ?, ?)
            `, [movieId, theatreId, times[index % times.length], date, multiplier]);

            const showId = result.insertId;
            const seats = [];
            for (let number = 1; number <= 20; number += 1) seats.push([showId, `A${number}`, 'Silver', 'available']);
            for (let number = 1; number <= 20; number += 1) seats.push([showId, `B${number}`, 'Silver', 'available']);
            for (let number = 1; number <= 20; number += 1) seats.push([showId, `C${number}`, 'Gold', 'available']);
            for (let number = 1; number <= 20; number += 1) seats.push([showId, `D${number}`, 'Gold', 'available']);
            for (let number = 1; number <= 15; number += 1) seats.push([showId, `E${number}`, 'Platinum', 'available']);
            for (let number = 1; number <= 15; number += 1) seats.push([showId, `F${number}`, 'Platinum', 'available']);
            await pool.query('INSERT INTO seats (show_id, seat_number, seat_category, status) VALUES ?', [seats]);
        }
        console.log(`Seed complete: ${dbMovies.length} movies with local poster references and upcoming shows.`);
    } finally {
        await pool.end();
    }
}

seedDatabase().catch(error => {
    console.error('Seed failed:', error.message);
    process.exitCode = 1;
});
