/* 증빙 찾아오기 — 평소 브라우저에 열려 있는 그 사이트 탭을 빌려 쓰기(site-fetch/cdp.mjs pickTab · hostScore, 2026-12-02) 테스트.
 * 같은 사이트 탭 고르기(호스트 같음 > 하위 도메인, 사이트 주소로 시작하는 탭 먼저, 막힌 곳·http(s) 아닌 것·iframe 은 제외)와 프롬프트의 안내 줄.
 * 실행: node tests/site-fetch-reuse.test.js */
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');
const P = require('../site-fetch/prompt');

(async () => {
  const cdp = await import(pathToFileURL(path.join(__dirname, '..', 'site-fetch', 'cdp.mjs')).href);
  let n = 0, failed = 0;
  const test = (name, fn) => { n++; try { fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.stack || e}`); } };
  const blocked = (u) => /krs\.co\.kr|127\.0\.0\.1|localhost/.test(new URL(u).hostname);
  const tab = (id, url, type) => ({ targetId: id, url, type: type || 'page' });

  test('호스트 점수: 같음 2 · 하위 도메인 1 · 다름 0 (www 무시)', () => {
    assert.strictEqual(cdp.hostScore('https://claude.ai/new#settings/billing', 'https://claude.ai/settings/billing'), 2);
    assert.strictEqual(cdp.hostScore('https://www.inflearn.com/my', 'https://inflearn.com/'), 2);
    assert.strictEqual(cdp.hostScore('https://a.claude.ai/x', 'https://claude.ai/'), 1);
    assert.strictEqual(cdp.hostScore('https://chatgpt.com/', 'https://claude.ai/'), 0);
    assert.strictEqual(cdp.hostScore('chrome://newtab', 'https://claude.ai/'), 0);
  });

  test('같은 사이트의 열린 탭을 고름 (claude.ai 결제 화면)', () => {
    const list = [tab('1', 'https://hr.krs.co.kr/'), tab('2', 'https://chatgpt.com/c/x'), tab('3', 'https://claude.ai/new#settings/billing'), tab('4', 'chrome-extension://abc/popup.html')];
    assert.strictEqual(cdp.pickTab(list, 'https://claude.ai/settings/billing', blocked).targetId, '3');
  });

  test('호스트가 같은 탭 > 하위 도메인 탭, 사이트 주소로 시작하는 탭 먼저', () => {
    const list = [tab('a', 'https://a.claude.ai/isolated'), tab('b', 'https://claude.ai/chat/1'), tab('c', 'https://claude.ai/settings/billing?x=1')];
    assert.strictEqual(cdp.pickTab(list, 'https://claude.ai/settings/billing', blocked).targetId, 'c');
    assert.strictEqual(cdp.pickTab(list.slice(0, 2), 'https://claude.ai/settings/billing', blocked).targetId, 'b');
    assert.strictEqual(cdp.pickTab(list.slice(0, 1), 'https://claude.ai/settings/billing', blocked).targetId, 'a');
  });

  test('없으면 null — iframe·막힌 곳·다른 사이트는 빌리지 않음', () => {
    const list = [tab('f', 'https://claude.ai/x', 'iframe'), tab('h', 'https://hr.krs.co.kr/'), tab('g', 'https://github.com/')];
    assert.strictEqual(cdp.pickTab(list, 'https://claude.ai/', blocked), null);
    assert.strictEqual(cdp.pickTab([tab('h', 'https://hr.krs.co.kr/a')], 'https://hr.krs.co.kr/', blocked), null, '회사 시스템 탭은 같은 사이트여도 안 됨');
    assert.strictEqual(cdp.pickTab([], 'https://claude.ai/', blocked), null);
  });

  test('프롬프트: 빌린 탭이면 사용자 탭 안내, 아니면 예전 그대로', () => {
    const input = P.clean({ site: { label: 'Claude', url: 'https://claude.ai/settings/billing', kind: 'subscription', docs: ['거래명세서'] }, tx: { shop: 'ANTHROPIC', amount: 150748, usedDate: '2026-11-28 00:00:00' } });
    const a = P.build(Object.assign({}, input, { borrowed: true })).prompt;
    assert.ok(/사용자가 평소 브라우저에 열어 둔/.test(a) && /close 하지 말고/.test(a));
    const b = P.build(input).prompt;
    assert.ok(/\(첫 탭에 열려 있음\)/.test(b) && !/열어 둔 그 사이트 탭/.test(b));
  });

  test('메일에서 찾기: Gmail 검색 주소(이름·도메인·가맹점, 사용일 -3~+4일) · Outlook 은 메일함 · 빈 값이면 사이트', () => {
    const base = { site: { label: 'Claude', url: 'https://claude.ai/settings/billing', kind: 'subscription', docs: ['거래명세서'] }, tx: { shop: 'ANTHROPIC* CLAUDE SUB', amount: 150748, usedDate: '2026-11-28 00:00:00' } };
    const g = P.clean(Object.assign({ mail: 'gmail' }, base));
    assert.strictEqual(P.mailQuery(g), '{claude anthropic} after:2026/11/25 before:2026/12/2');
    assert.ok(P.mailStart(g).startsWith('https://mail.google.com/mail/u/0/#search/%7Bclaude%20anthropic%7D'));
    assert.strictEqual(P.mailQuery(P.clean(Object.assign({ mail: 'gmail' }, base, { tx: Object.assign({}, base.tx, { shop: 'ＡＮＴＨＲＯＰＩＣ＊ ＣＬＡＵＤＥ ＳＵ' }) }))), '{claude anthropic} after:2026/11/25 before:2026/12/2', '카드 내역의 전각 가맹점 이름도 검색어에');
    assert.ok(/메일에서 먼저 찾기 \(Gmail\)/.test(P.build(g).prompt) && /맞는 메일만 열고/.test(P.build(g).prompt));
    assert.strictEqual(P.mailStart(P.clean(Object.assign({ mail: 'outlook' }, base))), 'https://outlook.office.com/mail/');
    const a = P.clean(Object.assign({ mail: 'outlook', mailAfter: true }, base)), t = P.build(a).prompt;
    assert.strictEqual(P.mailStart(a), '', '사이트 먼저면 첫 탭은 사이트');
    assert.ok(/사이트에 없으면 메일에서 찾기 \(Outlook\)/.test(t) && t.includes('open https://outlook.office.com/mail/') && t.includes('(첫 탭에 열려 있음)') && !/메일에서 먼저|메일에서 못 찾은/.test(t));
    const s = P.clean(base);
    assert.strictEqual(P.mailStart(s), '');
    assert.ok(!/메일에서 먼저/.test(P.build(s).prompt));
    assert.strictEqual(P.clean(Object.assign({ mail: 'naver' }, base)).mail, '', '모르는 메일은 사이트로');
  });

  console.log(`\n${n - failed}/${n} 통과`);
  process.exit(failed ? 1 : 0);
})();
