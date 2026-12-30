/* Claude 로그인 상태(help-server/auth.js) 테스트. 실행: node tests/help-auth.test.js */
const assert = require('assert');
const A = require('../help-server/auth.js');
const now = Date.now(), exp = now + 1e7;
assert.deepStrictEqual(A.parse(JSON.stringify({ loggedIn: true, loginExpiresAt: new Date(exp).toISOString(), email: 'x' })), { loggedIn: true, exp });
assert.strictEqual(A.parse('unknown command'), null);
assert.strictEqual(A.judge(null, null, now), '');
assert.strictEqual(A.judge({ loggedIn: true, exp }, null, now), 'ok');
assert.strictEqual(A.judge({ loggedIn: true, exp: now - 1 }, null, now), 'login');
assert.strictEqual(A.judge({ loggedIn: false, exp: 0 }, null, now), 'login');
assert.strictEqual(A.judge({ loggedIn: true, exp }, { at: now, exp }, now), 'login', '실행이 인증 오류');
assert.strictEqual(A.judge({ loggedIn: true, exp: exp + 1 }, { at: now, exp }, now), 'ok', '다시 로그인');
assert.strictEqual(A.judge({ loggedIn: true, exp }, { at: now - 31 * 60000, exp }, now), 'ok');
const a = A.create({ bins: () => ['claude'], env: () => ({}), exec: (b, c, d, cb) => cb({ code: 1 }, JSON.stringify({ loggedIn: true })) });
a.check(); assert.strictEqual(a.get(), 'ok');
a.note('사이트를 열지 못했습니다'); assert.strictEqual(a.get(), 'ok');
a.note('Failed to authenticate: …'); assert.strictEqual(a.get(), 'login');
a.note(''); assert.strictEqual(a.get(), 'ok');
console.log('통과');
