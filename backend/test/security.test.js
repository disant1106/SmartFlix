const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword } = require('../security');

test('passwords are scrypt-hashed and verifiable', async () => {
    const hash = await hashPassword('correct horse battery staple');
    assert.match(hash, /^scrypt\$[a-f0-9]+\$[a-f0-9]+$/);
    assert.equal(await verifyPassword('correct horse battery staple', hash), true);
    assert.equal(await verifyPassword('incorrect', hash), false);
    assert.equal(hash.includes('correct horse'), false);
});

test('legacy password comparison rejects different-length values safely', async () => {
    assert.equal(await verifyPassword('x', 'much-longer-legacy-value'), false);
});
