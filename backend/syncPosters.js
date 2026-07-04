const fs = require('node:fs/promises');
const path = require('node:path');
const pool = require('./db');

const FRONTEND_ROOT = path.join(__dirname, '..', 'frontend');
const POSTER_DIR = path.join(FRONTEND_ROOT, 'assets', 'posters');
const MANIFEST_PATH = path.join(POSTER_DIR, 'manifest.json');
const FALLBACK_URL = '/assets/poster-fallback.svg';
const VALIDATE_ONLY = process.argv.includes('--validate');
const FORCE = process.argv.includes('--force');
const CONCURRENCY = 2;
const REQUEST_HEADERS = {
    'user-agent': 'SmartFlixPortfolio/1.0 (local development poster cache)',
    'accept-language': 'en-US,en;q=0.9'
};

async function fetchWithRetry(url, options = {}, attempts = 5) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            const response = await fetch(url, {
                ...options,
                headers: { ...REQUEST_HEADERS, ...(options.headers || {}) },
                signal: AbortSignal.timeout(20000)
            });
            if (response.ok) return response;
            if (response.status < 500 && response.status !== 429) throw new Error(`HTTP ${response.status}`);
            lastError = new Error(`HTTP ${response.status}`);
            const retryAfter = Number(response.headers.get('retry-after'));
            if (response.status === 429) {
                await new Promise(resolve => setTimeout(resolve, Number.isFinite(retryAfter) ? retryAfter * 1000 : 2500 * attempt));
            }
        } catch (error) {
            lastError = error;
        }
        if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 600 * attempt));
    }
    throw lastError;
}

function firstMatch(pattern, value) {
    return value.match(pattern)?.[1] || null;
}

async function resolvePoster(movie) {
    const searchUrl = `https://www.themoviedb.org/search/movie?query=${encodeURIComponent(movie.movie_name)}&language=en-US`;
    const html = await (await fetchWithRetry(searchUrl)).text();
    const moviePath = firstMatch(/href="(\/movie\/\d+(?:-[^"?]+)?)(?:\?[^" ]*)?"/i, html);
    const filename = firstMatch(/https:\/\/media\.themoviedb\.org\/t\/p\/w188_and_h282_face\/([^"? ]+)/i, html);
    if (!moviePath || !filename) throw new Error('No matching TMDB movie poster found');
    const imageUrl = `https://image.tmdb.org/t/p/w500/${filename}`;
    const imageResponse = await fetchWithRetry(imageUrl);
    const contentType = imageResponse.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) throw new Error(`Unexpected content type: ${contentType || 'unknown'}`);
    const bytes = Buffer.from(await imageResponse.arrayBuffer());
    if (bytes.length < 2000) throw new Error('Downloaded poster is unexpectedly small');
    const fileName = `${movie.movie_id}.jpg`;
    await fs.writeFile(path.join(POSTER_DIR, fileName), bytes);
    return {
        movie_id: Number(movie.movie_id),
        movie_name: movie.movie_name,
        local_url: `/assets/posters/${fileName}`,
        source_page: `https://www.themoviedb.org${moviePath}`,
        source_image: imageUrl,
        bytes: bytes.length,
        status: 'cached'
    };
}

async function loadManifest() {
    try { return JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8')); }
    catch { return { attribution: 'This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.', movies: {} }; }
}

async function validatePosters(movies, manifest) {
    const problems = [];
    for (const movie of movies) {
        const expected = `/assets/posters/${movie.movie_id}.jpg`;
        if (movie.poster_url !== expected) problems.push(`${movie.movie_name}: database URL is ${movie.poster_url || 'empty'}`);
        try {
            const stat = await fs.stat(path.join(POSTER_DIR, `${movie.movie_id}.jpg`));
            if (stat.size < 2000) problems.push(`${movie.movie_name}: cached file is too small`);
        } catch {
            problems.push(`${movie.movie_name}: cached file is missing`);
        }
        if (!manifest.movies?.[movie.movie_id]?.source_page) problems.push(`${movie.movie_name}: source manifest entry is missing`);
    }
    if (problems.length) {
        console.error(`Poster validation failed with ${problems.length} problem(s):`);
        problems.slice(0, 30).forEach(problem => console.error(`- ${problem}`));
        if (problems.length > 30) console.error(`- …and ${problems.length - 30} more`);
        process.exitCode = 1;
        return false;
    }
    console.log(`Poster validation passed: ${movies.length}/${movies.length} movies use cached, sourced poster files.`);
    return true;
}

async function main() {
    await fs.mkdir(POSTER_DIR, { recursive: true });
    const [movies] = await pool.query('SELECT movie_id, movie_name, poster_url FROM movies ORDER BY movie_id');
    const manifest = await loadManifest();
    if (VALIDATE_ONLY) {
        await validatePosters(movies, manifest);
        return;
    }

    const results = new Array(movies.length);
    let cursor = 0;
    async function worker() {
        while (cursor < movies.length) {
            const index = cursor++;
            const movie = movies[index];
            const existing = manifest.movies?.[movie.movie_id];
            if (!FORCE && existing?.local_url) {
                try {
                    const stat = await fs.stat(path.join(POSTER_DIR, `${movie.movie_id}.jpg`));
                    if (stat.size >= 2000) { results[index] = existing; continue; }
                } catch { /* Resolve it again. */ }
            }
            try {
                results[index] = await resolvePoster(movie);
                console.log(`[${index + 1}/${movies.length}] Cached ${movie.movie_name}`);
            } catch (error) {
                results[index] = {
                    movie_id: Number(movie.movie_id), movie_name: movie.movie_name,
                    local_url: FALLBACK_URL, source_page: null, source_image: null,
                    status: 'fallback', error: error.message
                };
                console.warn(`[${index + 1}/${movies.length}] Fallback for ${movie.movie_name}: ${error.message}`);
            }
        }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, movies.length) }, worker));

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        for (const result of results) {
            await conn.query('UPDATE movies SET poster_url = ? WHERE movie_id = ?', [result.local_url, result.movie_id]);
        }
        await conn.commit();
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }

    const nextManifest = {
        attribution: 'This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.',
        generated_at: new Date().toISOString(),
        movies: Object.fromEntries(results.map(result => [result.movie_id, result]))
    };
    await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(nextManifest, null, 2)}\n`);
    const cached = results.filter(result => result.status === 'cached').length;
    console.log(`Poster sync complete: ${cached} cached, ${results.length - cached} using the local fallback.`);
}

main().catch(error => {
    console.error('Poster sync failed:', error.message);
    process.exitCode = 1;
}).finally(() => pool.end());
