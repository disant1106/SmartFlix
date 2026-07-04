const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const backendDir = path.join(__dirname, '..');

function loadConfig(overrides) {
    return spawnSync(process.execPath, ['-e', 'console.log(JSON.stringify(require("./config")))'], {
        cwd: backendDir,
        env: { ...process.env, ...overrides },
        encoding: 'utf8'
    });
}

test('development configuration has bounded, usable defaults', () => {
    const result = loadConfig({
        NODE_ENV: 'development',
        PORT: '',
        DB_PORT: '',
        DB_CONNECTION_LIMIT: '',
        TRUST_PROXY: ''
    });
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(result.stdout);
    assert.equal(config.port, 3000);
    assert.equal(config.database.port, 3306);
    assert.equal(config.database.connectionLimit, 10);
    assert.equal(config.trustProxy, false);
});

test('production refuses blank passwords and root database access', () => {
    const result = loadConfig({
        NODE_ENV: 'production',
        DB_USER: 'root',
        DB_PASSWORD: '',
        TRUST_PROXY: 'false'
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unsafe production configuration/);
    assert.match(result.stderr, /DB_PASSWORD is required/);
    assert.match(result.stderr, /dedicated non-root account/);
});

test('production accepts an explicit dedicated database account', () => {
    const result = loadConfig({
        NODE_ENV: 'production',
        DB_USER: 'smartflix',
        DB_PASSWORD: 'test-only-password',
        TRUST_PROXY: 'false'
    });
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(result.stdout);
    assert.equal(config.isProduction, true);
    assert.equal(config.database.user, 'smartflix');
});
