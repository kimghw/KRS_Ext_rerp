/* 증빙 찾는 순서(help.fetchFrom, 2026-12-30): 기본은 서비스 사이트 → Outlook 웹, 옛 fetchMail 은 버림(사이트에서만은 유지). 실행: node tests/fetch-from.test.js */
globalThis.self = globalThis;
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = path.join(__dirname, '..');
globalThis.chrome = { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {} } } };
for (const f of ['lib/format.js', 'lib/settings.js', 'lib/fetch-sites.js', 'lib/prep-fetch.js']) vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const from = (help) => KRX_SETTINGS.fromStored({ help }).help;
assert.strictEqual(from({}).fetchFrom, 'site-outlook');
assert.strictEqual(from({ fetchMail: 'gmail' }).fetchFrom, 'site-outlook', '옛 기본값은 새 기본으로');
assert.strictEqual(from({ fetchMail: 'gmail' }).fetchMail, undefined);
assert.strictEqual(from({ fetchMail: '' }).fetchFrom, 'site');
assert.strictEqual(from({ fetchFrom: 'gmail' }).fetchFrom, 'gmail');
const M = KRX_PREP_FETCH.mailOf;
assert.deepStrictEqual(M('site-outlook'), { mail: 'outlook', mailAfter: true });
assert.deepStrictEqual(M(undefined), { mail: 'outlook', mailAfter: true });
assert.deepStrictEqual(M('gmail'), { mail: 'gmail', mailAfter: false });
assert.deepStrictEqual(M('site'), { mail: '', mailAfter: false });
console.log('통과');
