function integer(name, fallback, { min = 1, max = 65535 } = {}) {
    const value = Number(process.env[name] || fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${name} must be an integer between ${min} and ${max}`);
    }
    return value;
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const config = {
    nodeEnv,
    isProduction,
    port: integer('PORT', 3000),
    trustProxy: process.env.TRUST_PROXY === 'true',
    database: {
        host: process.env.DB_HOST || 'localhost',
        port: integer('DB_PORT', 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        name: process.env.DB_NAME || 'smart_movie_booking',
        connectionLimit: integer('DB_CONNECTION_LIMIT', 10, { min: 1, max: 100 })
    }
};

if (isProduction) {
    const errors = [];
    if (!process.env.DB_PASSWORD) errors.push('DB_PASSWORD is required');
    if (config.database.user === 'root') errors.push('DB_USER must be a dedicated non-root account');
    if (!['true', 'false'].includes(String(process.env.TRUST_PROXY || 'false'))) errors.push('TRUST_PROXY must be true or false');
    if (errors.length) throw new Error(`Unsafe production configuration: ${errors.join('; ')}`);
}

module.exports = config;
