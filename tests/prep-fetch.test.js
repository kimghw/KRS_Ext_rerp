/* 증빙 찾아오기(0.8.5) 테스트 — lib/fetch-sites.js(가맹점 글자 맞추기·기본값·검사), site-fetch/prompt.js(요청 정리·사이트 안내·결과 검사),
 * lib/prep-store.js addFetched(받은 서류 → 첨부 파일·종류), lib/prep-fetch.js(등록·비밀번호는 확장 페이지만·시작→진행→서류 받기·사이트에 결과 남김),
 * site-fetch/cdp.mjs(비밀번호를 인자로 받지 않음). chrome.storage · fetch · IndexedDB 는 가짜. 실행: node tests/prep-fetch.test.js */
globalThis.self = globalThis;
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const assert = require('assert');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

/* ---------- 가짜 chrome.storage.local · IndexedDB · fetch · 설정 ---------- */
let store = {};
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
globalThis.chrome = { storage: { local: {
  get: async (k) => { const out = {}; for (const x of [].concat(k)) if (x in store) out[x] = clone(store[x]); return out; },
  set: async (o) => { for (const [k, v] of Object.entries(o)) store[k] = clone(v); },
} } };
const blobs = new Map();   // IndexedDB 대신
globalThis.indexedDB = { open: () => { const r = {}; setTimeout(() => { r.result = { objectStoreNames: { contains: () => true }, transaction: () => ({ objectStore: () => ({
  put: (rec) => { const q = {}; blobs.set(rec.id, rec); setTimeout(() => { q.result = rec.id; q.onsuccess && q.onsuccess(); }); return q; },
  get: (id) => { const q = {}; setTimeout(() => { q.result = blobs.get(id); q.onsuccess && q.onsuccess(); }); return q; },
  delete: (id) => { const q = {}; blobs.delete(id); setTimeout(() => { q.onsuccess && q.onsuccess(); }); return q; },
}) }) }; r.onsuccess && r.onsuccess(); }); return r; } };
let settings = null;
globalThis.KRX_SETTINGS = { DEFAULTS: { claimHelper: { attachKinds: ['거래명세서', '수강증', '강의내용', '수료증'] } }, load: async () => settings };
const aiCalls = [];
globalThis.KRX_PREP_AI = { run: (key) => { aiCalls.push(key); return Promise.resolve({ ok: true }); } };

let server = null;   // 가짜 Help 서버: (url, init) → { status, json?, blob? }
globalThis.fetch = async (url, init) => {
  const r = server(String(url), init || {});
  return { ok: r.status === 200, status: r.status, json: async () => r.json, blob: async () => r.blob, headers: { get: () => (r.blob && r.blob.type) || '' } };
};

for (const f of ['lib/fetch-sites.js', 'lib/prep-store.js', 'lib/prep-fetch.js']) vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const SITES = KRX_SITES, PS = KRX_PREP_STORE, PF = KRX_PREP_FETCH;
const P = require(path.join(root, 'site-fetch/prompt.js'));
const reset = () => { store = {}; blobs.clear(); aiCalls.length = 0; settings = { help: { url: 'http://127.0.0.1:8106', fetch: true } }; };

/* ---------- lib/fetch-sites.js ---------- */
test('가맹점 글자: 띄어 쓴 영문·전각 공백·회사 꼬리표를 지우고 맞춘다', () => {
  const sites = [{ id: 'a', label: '인프런', match: '인프랩' }, { id: 'b', label: 'Azure', match: 'microsoft, azure' }];
  assert.strictEqual(SITES.match(sites, '주식회사\u3000인프랩').id, 'a');
  assert.strictEqual(SITES.match(sites, 'M i c r o s o f t - G').id, 'b');
  assert.strictEqual(SITES.match(sites, 'ＭＩＣＲＯＳＯＦＴ＊ＡＺＵＲＥ').id, 'b');
  assert.strictEqual(SITES.match(sites, '스타벅스'), null);
  assert.strictEqual(SITES.match([{ id: 'x', match: 'a' }], 'abc'), null, '한 글자 글자는 쓰지 않음');
});
test('가장 긴 글자가 맞은 사이트를 고른다', () => {
  const sites = [{ id: 'ms', match: 'microsoft' }, { id: 'az', match: 'microsoftazure' }];
  assert.strictEqual(SITES.match(sites, 'MICROSOFT*AZURE').id, 'az');
});
test('등록 기본값: 알려진 가맹점은 주소·종류·서류, 아니면 가맹점 글자만', () => {
  const d = SITES.defaultsFor('주식회사　인프랩');
  assert.strictEqual(d.url, 'https://www.inflearn.com/my/orders');
  assert.strictEqual(d.kind, 'lecture');
  assert.deepStrictEqual(d.docs, ['강의내용', '견적서', '수강증'], '강의 = 종류별 필요 서류 기본');
  assert.deepStrictEqual(SITES.defaultsFor('주식회사　인프랩', { lecture: ['수강증'] }).docs, ['수강증'], '설정의 종류별 필요 서류');
  const m = SITES.defaultsFor('M i c r o s o f t - G');
  assert.strictEqual(m.kind, 'subscription');
  assert.deepStrictEqual(m.docs, ['거래명세서']);
  const o = SITES.defaultsFor('(주)어떤가게 강남점');
  assert.strictEqual(o.url, '');
  assert.strictEqual(o.match, '어떤가게 강남점');
  assert.strictEqual(SITES.keywordOf('OPENAI *CHATGPT SUBSCR'), 'OPENAI');
});
test('저장 전 검사: 주소·가맹점 글자가 없으면 거절, 종류가 이상하면 기타', () => {
  assert.throws(() => SITES.sanitize({ match: '인프랩', url: 'inflearn.com' }), /https/);
  assert.throws(() => SITES.sanitize({ match: 'x', url: 'https://a.com' }), /가맹점 글자/);
  const s = SITES.sanitize({ match: '인프랩', url: 'https://www.inflearn.com', kind: '??', docs: ['거래명세서', '거래명세서', 'a/b'] });
  assert.strictEqual(s.kind, 'other');
  assert.deepStrictEqual(s.docs, ['거래명세서', 'ab']);
  assert.strictEqual(s.label, '인프랩');
  assert.deepStrictEqual(SITES.sanitize({ match: '인프랩', url: 'https://a.com', kind: 'lecture' }).docs, [], '서류를 안 고르면 [] = 종류 기본을 따름');
  assert.strictEqual(SITES.sanitize({ match: '인프랩', url: 'https://a.com', browser: '  SUB 전용  ' }).browser, 'SUB 전용', '로그인해 둔 Chrome(바로가기 이름·포트·주소)');
  assert.strictEqual(SITES.sanitize({ match: '인프랩', url: 'https://a.com' }).browser, '');
  assert.strictEqual(SITES.sanitize({ match: '인프랩', url: 'https://a.com', issue: '  견적서가 없으면\r\n상세 화면 캡처  ' }).issue, '견적서가 없으면\n상세 화면 캡처', '개선점은 줄 바꿈을 살려 저장');
  assert.strictEqual(SITES.sanitize({ match: '인프랩', url: 'https://a.com' }).issue, '');
  assert.deepStrictEqual([SITES.extraOf({ kind: 'lecture', docs: [] }, null), SITES.extraOf({ kind: 'lecture', docs: ['수료증', '강의내용'] }, null), SITES.extraOf({ kind: 'subscription', docs: [] }, null)], [['수료증'], [], []], '있으면 받는 서류: 강의 = 수료증 (따로 고른 필요 서류에 있으면 뺌, 구독은 없음)');
  assert.strictEqual(SITES.defaultsFor('주식회사 인프랩').browser, '');
});
test('찾는 곳 메모는 업체별: 알려진 가맹점은 그 업체의 메뉴 경로, 예전 등록의 빈 메모도 읽을 때 채우고 저장한 뒤 비운 칸은 그대로', async () => {
  assert.ok(SITES.defaultsFor('주식회사 인프랩').hint.includes('/my/orders'));
  assert.ok(SITES.defaultsFor('OPENAI *CHATGPT SUBSCR').hint.includes('청구서'));
  assert.strictEqual(SITES.defaultsFor('(주)어떤가게').hint, '');
  const hints = SITES.KNOWN.map((k) => k.hint);
  assert.ok(hints.every((h) => h && h.length <= 500) && new Set(hints).size === hints.length, '업체마다 다른 메모');
  assert.strictEqual(SITES.knownOf({ label: 'ChatGPT', match: 'openai' }).label, 'ChatGPT');
  assert.strictEqual(SITES.knownOf({ match: 'x', url: 'https://claude.ai/settings/billing' }).label, 'Claude', '주소로도');
  assert.strictEqual(SITES.knownOf({ match: '어떤가게' }), null);
  assert.strictEqual(SITES.sanitize({ match: '인프랩', url: 'https://a.com' }).hintV, 1);
  store = { fetchSites: [
    { id: 'a', label: '인프런', match: '인프랩', hint: '' },
    { id: 'b', label: 'ChatGPT', match: 'openai', hint: '내 메모' },
    { id: 'c', label: 'Claude', match: 'anthropic', hint: '', hintV: 1 },
    { id: 'd', label: '어떤가게', match: '어떤가게', hint: '' },
  ] };
  const got = (await SITES.load()).map((x) => x.hint);
  assert.strictEqual(got[0], SITES.KNOWN[0].hint, '예전 등록의 빈 메모 → 업체 메모');
  assert.deepStrictEqual(got.slice(1), ['내 메모', '', ''], '적어 둔 메모·저장 뒤 비운 칸·모르는 가맹점은 그대로');
  store = {};
});
test('필요 서류: 가맹점이 따로 고른 서류 → 설정의 종류별 필요 서류 → 기본, 0.8.5 개발 중 저장된 기본 서류는 종류 기본으로 읽음', async () => {
  const map = { lecture: ['강의내용', '견적서'], subscription: [] };
  assert.deepStrictEqual(SITES.docsOf({ kind: 'lecture', docs: ['수료증'] }, map), ['수료증']);
  assert.deepStrictEqual(SITES.docsOf({ kind: 'lecture', docs: [] }, map), ['강의내용', '견적서']);
  assert.deepStrictEqual(SITES.docsOf({ kind: 'subscription' }, map), ['거래명세서'], '빈 설정은 기본');
  assert.deepStrictEqual(SITES.docsOf({ kind: '??' }, null), ['거래명세서']);
  assert.deepStrictEqual(SITES.docList('강의내용, 견적서·수강증\n강의내용'), ['강의내용', '견적서', '수강증']);
  store = { fetchSites: [{ id: 'a', kind: 'lecture', docs: ['거래명세서', '수강증', '강의내용'] }, { id: 'b', kind: 'lecture', docs: ['거래명세서', '수강증', '강의내용'], docsV: 2 }, { id: 'c', kind: 'subscription', docs: ['거래명세서'] }, { id: 'd', kind: 'lecture', docs: ['수강증'] }] };
  assert.deepStrictEqual((await SITES.load()).map((x) => x.docs), [[], ['거래명세서', '수강증', '강의내용'], [], ['수강증']]);
  store = {};
});
test('만들기 프롬프트: 가맹점 값·필요 서류를 채우고 fetch-site 스킬을 가리키며, 확장에서 찾아오기를 시작하지 말라는 규칙과 답변 형식(howto:)을 넣음 (없으면 빈 칸 틀, 요청 한 줄은 그대로)', () => {
  const p = SITES.buildPrompt({ label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture', docs: [], browser: 'SUB 전용', loginId: 'me@x.com', loginPw: 'secret-pw' }, { lecture: ['강의내용', '견적서', '수강증'] }, { usedDate: '2026-10-06', amount: 43560 });
  assert.ok(p.includes('인프랩') && p.includes('https://www.inflearn.com/my/orders') && p.includes('강의내용·견적서·수강증 (종류 기본)') && p.includes('43,560원') && p.includes('로그인해 둔 Chrome: SUB 전용'), p);
  assert.ok(p.includes('node site-fetch/run.js') && p.includes('site-fetch/sites/') && p.includes('KRX_PREP_FETCH.start') && p.includes('커밋하지 않는다') && p.includes(SITES.SKILL) && p.includes('howto:'));
  assert.ok(!p.includes('secret-pw') && !p.includes('me@x.com') && !p.includes('요청:'), '아이디·비밀번호는 넣지 않고, 요청 한 줄이 없으면 요청 줄도 없음');
  const blank = SITES.buildPrompt(null);
  assert.ok(blank.includes('- 이름: ＿＿') && blank.includes('필요 서류: ＿＿') && !blank.includes('＿＿ 칸은'));
  const ask = SITES.buildPrompt(null, null, null, '  유데미 https://www.udemy.com/dashboard/purchase-history/ 강의  사이트를 붙여 줘 ');
  assert.ok(ask.includes('요청: 유데미 https://www.udemy.com/dashboard/purchase-history/ 강의 사이트를 붙여 줘') && ask.includes('＿＿ 칸은 아래 요청 글'), ask);
  const iss = SITES.buildPrompt({ label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture', docs: [], issue: '수강증은 캡처 말고\n수료증 pdf 를 내려받아 줘' });
  assert.ok(iss.includes('- 개선점(') && iss.includes('수강증은 캡처 말고 수료증 pdf 를 내려받아 줘') && iss.includes('요청: 개선점대로 고쳐 줘'), '개선점이 있으면 가맹점 블록에 넣고 요청 한 줄이 없으면 그것이 요청: ' + iss);
  assert.ok(SITES.buildPrompt({ label: '인프런', match: '인프랩', url: 'https://a.com', kind: 'lecture', docs: [], issue: '수료증 받아 줘' }, null, null, '안내 고쳐').includes('요청: 안내 고쳐'), '요청 한 줄이 있으면 그것이 요청');
});
test('채팅 답변의 howto: 줄 → 기억한 찾는 방법 (굵게·머리표·따옴표도), 안내 복사 글은 등록 값 + howto + 서버의 안내 파일 원문', () => {
  assert.strictEqual(SITES.howtoOf('인프런 안내를 만들었습니다\nhowto: 마이페이지 > 구매 내역에서 행 찾기 → /orders/<번호>/billing 을 pdf\nguide: site-fetch/sites/inflearn.md'), '마이페이지 > 구매 내역에서 행 찾기 → /orders/<번호>/billing 을 pdf');
  assert.strictEqual(SITES.howtoOf('요약\n- **howto:** "청구 > 청구서 표에서 다운로드"\n'), '청구 > 청구서 표에서 다운로드');
  assert.strictEqual(SITES.howtoOf('howto 는 없음\n파일: x'), '');
  assert.strictEqual(SITES.howtoOf('howto: ' + 'a'.repeat(600)).length, 500);
  const g = SITES.guideText({ label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture', docs: [], hint: '마이페이지', howto: '구매 내역 → billing' }, null, [{ name: 'site-fetch/sites/inflearn.md', text: 'hosts: inflearn.com\n[인프런] 출처…\n- 로그인: …' }]);
  assert.ok(g.startsWith('[인프런] 증빙 찾아오기 안내') && g.includes('- 기억한 찾는 방법: 구매 내역 → billing') && g.includes('- 찾는 곳 메모: 마이페이지') && g.includes('--- site-fetch/sites/inflearn.md ---\nhosts: inflearn.com'), g);
  assert.ok(SITES.guideText({ label: 'X', kind: 'subscription' }, null, []).includes('- 기억한 찾는 방법: (없음)'));
});
test('가맹점 파일: 내보내기는 등록 값만(아이디·비밀번호·id·마지막 결과·개선점 없음), YAML·JSON 왕복, 배열·{ sites } 도 받고 남의 파일·빈 주소는 거절, 같은 가맹점 알아보기', async () => {
  const site = { id: 'abc', label: 'Claude', match: 'anthropic, claude.ai', url: 'https://claude.ai/settings/billing', kind: 'subscription', docs: [], browser: 'KRS 전용(9333)', hint: '설정 › 결제', howto: 'eval 로 /api/…/invoices', issue: '영수증도', loginId: 'me@x.com', loginPw: 'pw', last: { ts: 1, state: 'done', n: 2 } };
  const f = SITES.toFile(site);
  assert.strictEqual(f.format, SITES.FORMAT);
  for (const k of ['id', 'loginId', 'loginPw', 'last', 'issue', 'pw']) assert.ok(!(k in f), `${k} 는 내보내지 않음`);
  assert.deepStrictEqual([f.label, f.match, f.kind, f.docs, f.browser, f.howto], ['Claude', 'anthropic, claude.ai', 'subscription', [], 'KRS 전용(9333)', 'eval 로 /api/…/invoices']);
  const { pathToFileURL } = require('url');
  const YAML = await import(pathToFileURL(path.join(root, 'vendor/yaml/index.js')).href);
  const back = SITES.fromFile(YAML.parse('# 머리 주석\n' + YAML.stringify(f, { lineWidth: 0 })));
  assert.deepStrictEqual(back, [{ label: 'Claude', match: 'anthropic, claude.ai', url: 'https://claude.ai/settings/billing', kind: 'subscription', docs: [], browser: 'KRS 전용(9333)', hint: '설정 › 결제', howto: 'eval 로 /api/…/invoices' }], 'YAML 왕복');
  assert.deepStrictEqual(SITES.fromFile(JSON.parse(JSON.stringify(f))), back, 'JSON 왕복');
  const two = SITES.fromFile({ sites: [f, { match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture', docs: ['수강증'] }] });
  assert.deepStrictEqual([two.length, two[1].label, two[1].docs, two[1].hint], [2, '인프랩', ['수강증'], ''], '{ sites } 와 format 없는 항목, 이름 없으면 가맹점 글자');
  assert.strictEqual(SITES.fromFile([f]).length, 1, '배열');
  assert.strictEqual(SITES.fromFile(Object.assign({}, f, { kind: 'weird' }))[0].kind, 'other');
  assert.throws(() => SITES.fromFile({ format: 'krx-plan', match: 'x', url: 'https://a.com' }), /가맹점 파일이 아닙니다/);
  assert.throws(() => SITES.fromFile(Object.assign({}, f, { url: '' })), /Claude: 사이트 주소/);
  assert.throws(() => SITES.fromFile('글'), /가맹점 파일이 아닙니다/);
  assert.throws(() => SITES.fromFile([]), /가맹점이 없습니다/);
  assert.ok(SITES.sameSite({ match: 'Anthropic' }, { match: 'openai, anthropic' }), '가맹점 글자 하나가 같으면');
  assert.ok(SITES.sameSite({ label: 'Claude', match: 'x1' }, { label: 'claude', match: 'y2' }), '이름이 같으면');
  assert.ok(!SITES.sameSite({ label: '', match: '인프랩' }, { label: '', match: 'udemy' }));
});

/* ---------- site-fetch/prompt.js ---------- */
const body = { site: { label: '인프런', url: 'https://www.inflearn.com/my/orders', kind: 'lecture', docs: ['거래명세서', '수강증', '강의내용'] }, cred: { id: 'me@x.com', pw: ' sp ace ' }, tx: { shop: '주식회사 인프랩', amount: 43560, usedDate: '2026-10-06 09:53:35', appr: '39202010' } };
test('요청 정리: 회사 시스템·이 PC 주소와 http(s) 아닌 주소는 거절, 비밀번호는 다듬지 않음', () => {
  assert.throws(() => P.clean({ site: { url: 'https://rnd.krs.co.kr/x' } }), /회사 시스템/);
  assert.throws(() => P.clean({ site: { url: 'http://127.0.0.1:8106/ask' } }), /회사 시스템|이 PC/);
  assert.throws(() => P.clean({ site: { url: 'file:///c:/x' } }), /http/);
  const c = P.clean(body);
  assert.strictEqual(c.cred.pw, ' sp ace ');
  assert.strictEqual(c.site.host, 'www.inflearn.com');
  assert.strictEqual(c.site.browser, '', '브라우저를 안 고르면 빈 값');
  assert.strictEqual(P.clean(Object.assign({}, body, { site: Object.assign({}, body.site, { browser: ' SUB 전용 ' }) })).site.browser, 'SUB 전용', '고른 Chrome 은 그대로(다듬어서)');
  assert.deepStrictEqual(P.clean({ site: { url: 'https://a.com' } }).site.docs, ['거래명세서'], '서류가 없으면 거래명세서');
});
test('프롬프트: 거래·서류 설명과 그 사이트 안내(sites/inflearn.md)를 붙이고 비밀번호는 넣지 않음, 스키마 enum = 요청 서류', () => {
  const { prompt, schema } = P.build(P.clean(body));
  assert.ok(prompt.includes('43,560원') && prompt.includes('39202010'));
  assert.ok(!prompt.includes('해외 결제'));
  assert.ok(P.build(P.clean(Object.assign({}, body, { tx: Object.assign({}, body.tx, { abroad: true }) }))).prompt.includes('해외 결제'), '국외 거래 안내');
  assert.ok(prompt.includes('/orders/<주문번호>/billing'), '인프런 안내');
  assert.ok(prompt.includes('수강증:') && prompt.includes('강의내용:'));
  assert.ok(!prompt.includes('sp ace') && !prompt.includes('me@x.com'), '아이디·비밀번호는 프롬프트에 없음');
  assert.deepStrictEqual(schema.properties.files.items.properties.kind.enum, ['거래명세서', '수강증', '강의내용']);
  assert.strictEqual(P.guideFor('chatgpt.com').includes('settings/billing'), true);
  assert.strictEqual(P.guideFor('portal.azure.com').includes('iframe'), true);
  assert.strictEqual(P.guideFor('example.com'), '');
  const gf = P.guideFiles('www.inflearn.com');   // 설정 페이지 [안내 복사](GET /fetch/guide): 파일 이름과 원문(hosts 줄 포함), 프롬프트에는 본문만
  assert.strictEqual(gf.length, 1);
  assert.ok(gf[0].name === 'inflearn.md' && gf[0].hosts.includes('inflearn.com') && gf[0].text.startsWith('hosts:') && !gf[0].body.startsWith('hosts:') && P.guideFor('www.inflearn.com') === gf[0].body);
  assert.deepStrictEqual(P.guideFiles('example.com'), []);
});
test('결과 검사: 저장되지 않은 파일·요청 밖 종류는 버리고, 못 찾은 서류는 missing 으로 채움, 구조화 출력이 없으면 저장 목록 전부', () => {
  const input = P.clean(body);
  const manifest = [{ file: '거래명세서_a.pdf', kind: '거래명세서', base: 'capture_a.pdf', mime: 'application/pdf', bytes: 10 }, { file: '기타_b.png', kind: '기타', bytes: 5 }];
  const r = P.parse(input, { summary: 's', files: [{ file: '거래명세서_a.pdf', kind: '거래명세서' }, { file: '없는.pdf', kind: '수강증' }, { file: '거래명세서_a.pdf', kind: '거래명세서' }], missing: [{ kind: '강의내용', reason: '없음' }] }, manifest);
  assert.deepStrictEqual(r.files.map((f) => f.name), ['거래명세서_a.pdf']);
  assert.deepStrictEqual(r.missing.map((m) => m.kind).sort(), ['강의내용', '수강증']);
  const r2 = P.parse(input, null, manifest);
  assert.deepStrictEqual(r2.files.map((f) => f.name), ['거래명세서_a.pdf'], '요청한 종류만');
  // 청구서 번호(구독 자동 청구 checkDoc) — ref 만 받음
  const r3 = P.parse(input, { summary: 's', files: [], missing: [], ref: ' 97E35CF7-0019 ', apprSeen: '1', card4Seen: '4126' }, manifest);
  assert.strictEqual(r3.ref, '97E35CF7-0019'); assert.strictEqual(r3.apprSeen, undefined); assert.strictEqual(r3.card4Seen, undefined);
  assert.ok(P.build(input).schema.properties.ref && !P.build(input).schema.properties.apprSeen && /청구서\(Invoice\) 번호가 있으면 그것/.test(P.SYSTEM));
  // 구독 줄의 지난 청구서 번호 → 같은 계정(앞부분)의 청구서를 고르라는 줄
  const withPrev = P.clean(Object.assign({}, body, { tx: Object.assign({}, body.tx, { prevRef: '97E35CF7-0019' }) }));
  assert.ok(/지난 청구서 번호: 97E35CF7-0019 — .*"97E35CF7-"/.test(P.build(withPrev).prompt));
  assert.ok(!/지난 청구서 번호/.test(P.build(input).prompt), '없으면 줄도 없음');
});

/* ---------- lib/prep-store.js addFetched ---------- */
test('받은 서류 → 첨부 파일: 종류를 정해 두고(fetch) 자동 분류가 다시 묻지 않게, 종류를 바꾸면 이름도 따라감', async () => {
  reset();
  const r = await PS.addFetched('39202010|4126', { appr: '39202010', card4: '4126', shop: '주식회사 인프랩' }, [
    { name: '거래명세서_inflearn.com_1.pdf', base: 'capture_inflearn.com_1.pdf', kind: '거래명세서', why: '주문 4030982', mime: 'application/pdf', blob: new Blob(['%PDF'], { type: 'application/pdf' }) },
    { name: 'x.pdf', kind: '수강증', blob: new Blob([]) },   // 빈 파일은 버림
  ], '찾아오기: 인프런');
  assert.strictEqual(r.added, 1);
  const f = r.entry.files[0];
  assert.strictEqual(f.name, '거래명세서_inflearn.com_1.pdf');
  assert.strictEqual(f.kindBy, 'fetch');
  assert.strictEqual(f.kindTried, true);
  assert.ok(f.kindWhy.includes('인프런') && f.kindWhy.includes('4030982'));
  const e2 = await PS.setFileKind('39202010|4126', f.id, '수강증');
  assert.strictEqual(e2.files[0].name, '수강증_inflearn.com_1.pdf');
  assert.ok(blobs.has(f.id));
});

test('받은 서류의 base 에 확장자가 없어도 올리는 이름에는 확장자가 붙음 (없으면 ERP 첨부가 "올릴 수 있는 파일 없음")', async () => {
  reset();
  const r = await PS.addFetched('00403260|4126', { appr: '00403260', card4: '4126' }, [
    { name: 'G198084256.pdf', base: 'Azure_인보이스_G198084256', kind: '거래명세서', mime: 'application/pdf', blob: new Blob(['%PDF'], { type: 'application/pdf' }) },
  ], '찾아오기: Azure');
  const f = r.entry.files[0];
  assert.strictEqual(f.name, '거래명세서_Azure_인보이스_G198084256.pdf');
  // 고치기 전에 확장자 없이 저장된 항목: 올릴 때(getEntry) 붙임
  await PS.addFiles('00403260|4126', { appr: '00403260', card4: '4126' }, [{ name: '인보이스_Azure_인보이스_G198084256', mime: 'application/pdf', b64: Buffer.from('%PDF').toString('base64') }]);
  const g = await PS.getEntry('00403260', '4126', true);
  assert.strictEqual(g.files[1].name, '인보이스_Azure_인보이스_G198084256.pdf');
  assert.strictEqual(PS.withExt('a.hwp', 'b.pdf', 'application/pdf'), 'a.hwp');   // 이미 확장자가 있으면 그대로
  assert.strictEqual(PS.withExt('메모', '', 'application/x-unknown'), '메모');
});

/* ---------- lib/prep-fetch.js ---------- */
test('등록: 비밀번호는 확장 페이지에서 온 것만 저장, 고쳐 저장해도 기억한 찾는 방법·마지막 결과는 남김', async () => {
  reset();
  const s = await PF.saveSite({ label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture' }, { id: 'me', pw: 'pw1' }, false);
  assert.ok(!(store.fetchCred || {})[s.id], '콘텐츠 스크립트가 보낸 비밀번호는 무시');
  await PF.saveSite(Object.assign({}, s), { id: 'me', pw: 'pw1' }, true);
  assert.deepStrictEqual(store.fetchCred[s.id], { id: 'me', pw: 'pw1' });
  assert.ok(s.at > 0 && store.fetchSites[0].at === s.at, '새 등록은 수정 시각을 찍음');
  store.fetchSites[0].at = 5;   // 같은 값으로 다시 저장하면 수정 시각 그대로
  await PF.saveSite(Object.assign({}, store.fetchSites[0]), null, true);
  assert.strictEqual(store.fetchSites[0].at, 5, '올리는 칸이 같으면 수정 시각 그대로');
  store.fetchSites[0].howto = '구매내역 → 거래명세서'; store.fetchSites[0].last = { ts: 1, state: 'done', n: 2 };
  const s2 = await PF.saveSite({ id: s.id, label: '인프런2', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture' }, null, true);
  assert.strictEqual(s2.howto, '구매내역 → 거래명세서');
  assert.ok(s2.at > 5, '이름을 고치면 수정 시각을 새로');
  assert.strictEqual(store.fetchSites[0].last.n, 2);
  assert.strictEqual(store.fetchSites.length, 1);
  assert.deepStrictEqual(store.fetchCred[s.id], { id: 'me', pw: 'pw1' }, 'cred 없이 저장하면 비밀번호 그대로');
  await PF.removeSite(s.id);
  assert.strictEqual(store.fetchSites.length, 0);
  assert.ok(store.fetchSitesSync && store.fetchSitesSync.del[s.id] && store.fetchSitesSync.del[s.id].match === '인프랩', '지운 시각으로 묘비 (공유 (Plus) 가맹점 파일)');
  assert.ok(!store.fetchCred[s.id]);
});
test('찾아오기: 등록 안 된 가맹점·꺼진 설정·옛 서버는 시작하지 않음', async () => {
  reset();
  server = (url) => (/\/health$/.test(url) ? { status: 200, json: { ok: true, name: 'krx-help', classify: 'h' } } : { status: 404, json: {} });
  let r = await PF.start('k|1', { shop: '스타벅스' });
  assert.strictEqual(r.kind, 'nosite');
  await PF.saveSite({ match: '인프랩', url: 'https://www.inflearn.com' }, null, true);
  r = await PF.start('k|1', { shop: '주식회사 인프랩' });
  assert.strictEqual(r.kind, 'old', '/health 에 fetch 가 없는 서버');
  settings.help.fetch = false;
  r = await PF.start('k|1', { shop: '주식회사 인프랩' });
  assert.ok(!r.ok && /꺼져/.test(r.error));
});
test('찾아오기: 시작 → 진행 줄 → 끝나면 서류를 받아 첨부하고 사이트에 결과·찾는 방법을 남김', async () => {
  reset();
  const site = await PF.saveSite({ label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture', browser: 'SUB 전용' }, { id: 'me@x.com', pw: 'pw!' }, true);
  let posted = null, polls = 0;
  server = (url, init) => {
    if (/\/health$/.test(url)) return { status: 200, json: { ok: true, name: 'krx-help', fetch: 'claude-opus-5-5' } };
    if (/\/fetch$/.test(url)) { posted = JSON.parse(init.body); return { status: 200, json: { ok: true, id: 'J1' } }; }
    if (/\/fetch\/job/.test(url)) {
      polls++;
      if (polls === 1) return { status: 200, json: { ok: true, job: { id: 'J1', state: 'running' }, lines: [{ k: 'tool', s: '브라우저 look' }, { k: 'say', s: '로그인하겠습니다.' }], next: 2 } };
      return { status: 200, json: { ok: true, job: { id: 'J1', state: 'done', summary: '3개 저장', item: 'LLM 강의', matched: '2026-10-06 ₩43,560', howto: '/my/orders → 거래명세서', files: [{ name: '거래명세서_inflearn.com_1.pdf', base: 'capture_inflearn.com_1.pdf', kind: '거래명세서', mime: 'application/pdf', note: '주문 4030982', url: 'https://www.inflearn.com/orders/4030982/billing', title: '거래명세서 - 인프런' }], missing: [{ kind: '수강증', reason: '미발급' }] }, lines: [{ k: 'ok', s: '완료 — 3개 저장' }], next: 3 } };
    }
    if (/\/fetch\/file/.test(url)) return { status: 200, blob: new Blob(['%PDF-1.4'], { type: 'application/pdf' }) };
    return { status: 404, json: {} };
  };
  const meta = { appr: '39202010', card4: '4126', prjNo: 'P1', shop: '주식회사 인프랩', amount: 43560, usedDate: '20261006', usedTime: '095335', abroad: false };
  const r = await PF.start('39202010|4126', meta);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(posted.cred, { id: 'me@x.com', pw: 'pw!' });
  assert.strictEqual(posted.site.browser, 'SUB 전용', '로그인해 둔 Chrome 이 요청에 감');
  assert.deepStrictEqual(posted.site.docs, ['강의내용', '견적서', '수강증', '수료증'], '종류 기본 = 강의의 필요 서류 + 있으면 받는 서류(수료증)');
  assert.deepStrictEqual([r.docs, posted.site.optional], [['강의내용', '견적서', '수강증', '수료증'], ['수료증']], '있으면 서류는 optional 로 같이 감');
  assert.strictEqual(posted.tx.amount, 43560);
  assert.strictEqual(posted.tx.usedDate, '2026-10-06 09:53:35', '사용일 + 사용시각');
  assert.strictEqual(posted.tx.abroad, false);
  assert.strictEqual(store.prepFetch['39202010|4126'].state, 'running');
  assert.strictEqual((await PF.start('39202010|4126', meta)).ok, false, '같은 거래는 한 번에 하나');
  for (let i = 0; i < 60 && store.prepFetch['39202010|4126'].state === 'running'; i++) await new Promise((res) => setTimeout(res, 200));
  const st = store.prepFetch['39202010|4126'];
  assert.strictEqual(st.state, 'done');
  assert.strictEqual(st.n, 1);
  assert.deepStrictEqual(st.missing, [{ kind: '수강증', reason: '미발급' }]);
  assert.ok(st.lines.includes('로그인하겠습니다.'));
  const e = store.claimPrep['39202010|4126'];
  assert.strictEqual(e.files[0].kind, '거래명세서');
  assert.strictEqual(e.files[0].kindBy, 'fetch');
  assert.strictEqual(e.files[0].url, 'https://www.inflearn.com/orders/4030982/billing'); assert.strictEqual(e.files[0].title, '거래명세서 - 인프런');   // 출처 (파일 칩 ↗ · Claude 청구내역 참고)
  assert.strictEqual(store.fetchSites[0].howto, '/my/orders → 거래명세서');
  assert.strictEqual(store.fetchSites[0].last.state, 'done');
  assert.deepStrictEqual(aiCalls, ['39202010|4126'], '청구종류 자동 분류를 한 번');
  assert.strictEqual(site.id, store.fetchSites[0].id);
});
test('찾아오기: 필요 서류 중 이미 첨부 파일 종류로 있는 것은 빼고 찾고, 다 있으면 전부 다시', async () => {
  reset();
  settings.help.fetchDocs = { lecture: ['강의내용', '견적서', '수강증'] };
  await PF.saveSite({ label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture' }, null, true);
  const posts = [];
  server = (url, init) => {
    if (/\/health$/.test(url)) return { status: 200, json: { ok: true, name: 'krx-help', fetch: 'claude-opus-5-5' } };
    if (/\/fetch$/.test(url)) { posts.push(JSON.parse(init.body)); return { status: 200, json: { ok: true, id: 'J' + posts.length } }; }
    if (/\/fetch\/cancel$/.test(url)) return { status: 200, json: { ok: true } };
    return { status: 200, json: { ok: true, job: { state: 'running' }, lines: [] } };
  };
  const meta = { appr: '1', card4: '2', shop: '주식회사 인프랩', amount: 1000, usedDate: '20261006' };
  store.claimPrep = { '1|2': Object.assign({ key: '1|2', type: '', ptcl: '', ts: 1, attached: null, files: [{ id: 'x', name: '수강증_a.png', kind: '수강증', mime: 'image/png', size: 1, ts: 1 }] }, meta) };
  assert.ok((await PF.start('1|2', meta)).ok);
  assert.deepStrictEqual(posts[0].site.docs, ['강의내용', '견적서', '수료증'], '없는 필요 서류 + 아직 없는 있으면 서류');
  await PF.cancel('1|2');
  store.claimPrep['1|2'].files.push({ id: 'y', name: 'a.pdf', kind: '강의내용' }, { id: 'z', name: 'b.pdf', kind: '견적서' });
  assert.ok((await PF.start('1|2', meta)).ok);
  assert.deepStrictEqual(posts[1].site.docs, ['수료증'], '필요 서류가 다 있고 있으면 서류(수료증)만 없으면 그것만');
  await PF.cancel('1|2');
  store.claimPrep['1|2'].files.push({ id: 'w', name: 'c.pdf', kind: '수료증' });
  assert.ok((await PF.start('1|2', meta)).ok);
  assert.deepStrictEqual(posts[2].site.docs, ['강의내용', '견적서', '수강증', '수료증'], '다 있으면 다시 찾아 달라는 것');
  await PF.cancel('1|2');
});

/* ---------- site-fetch/chrome.js: 가맹점이 고른 브라우저 ---------- */
test('브라우저 지정: 바로가기 이름·포트·주소를 가르고, .lnk 파일에서 디버그 포트·프로필을 읽으며, 없는 것은 이유를 말함', async () => {
  const C = require(path.join(root, 'site-fetch/chrome.js'));
  assert.strictEqual(C.parseSpec(''), null);
  assert.deepStrictEqual(C.parseSpec(' 9444 '), { kind: 'port', port: 9444, http: 'http://127.0.0.1:9444', label: '포트 9444' });
  assert.strictEqual(C.parseSpec('127.0.0.1:9333').http, 'http://127.0.0.1:9333');
  assert.deepStrictEqual(C.parseSpec('http://127.0.0.1:9444/'), { kind: 'url', http: 'http://127.0.0.1:9444', label: 'http://127.0.0.1:9444' });
  assert.deepStrictEqual(C.parseSpec('SUB 전용.lnk'), { kind: 'name', name: 'SUB 전용', label: 'SUB 전용' });
  assert.deepStrictEqual([C.parseSpec('크롬 9444포트에 자동연결되어 있음').http, C.parseSpec('port: 9333 의 KR 크롬').http, C.parseSpec('9444번 포트').port], ['http://127.0.0.1:9444', 'http://127.0.0.1:9333', 9444], '문장 안의 포트도 포트로 (2026-10-22)');
  assert.deepStrictEqual(C.parseSpec('KRS 전용(9333)'), { kind: 'port', port: 9333, http: 'http://127.0.0.1:9333', label: 'KRS 전용(9333)' }, '"이름(포트)" 꼴(오류 글의 바로가기 목록 그대로)은 포트로');
  assert.deepStrictEqual(C.parseLnkArgs('--remote-debugging-port=9444 --user-data-dir="E:\\a b\\SUB" x'), { port: 9444, profile: 'E:\\a b\\SUB' });
  assert.deepStrictEqual(C.parseLnkArgs('--profile-directory="Default"'), { port: 0, profile: '' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krx-lnk-test-'));
  try {
    const args = '--remote-debugging-port=9444 --remote-debugging-address=127.0.0.1 --user-data-dir=E:\\dev\\krs-web-agents\\chrome_profile\\SUB';
    const head = Buffer.alloc(0x4c); head.writeUInt32LE(0x4c, 0); head.writeUInt32LE(0x04 | 0x20 | 0x80, 0x14);   // ShellLink: HasName · HasArguments · IsUnicode
    const u16 = (s) => { const b = Buffer.alloc(2); b.writeUInt16LE(s.length, 0); return Buffer.concat([b, Buffer.from(s, 'utf16le')]); };
    fs.writeFileSync(path.join(dir, 'SUB 전용.lnk'), Buffer.concat([head, u16('설명'), u16(args)]));
    fs.writeFileSync(path.join(dir, 'bad.lnk'), Buffer.from('not a shortcut'));
    const l = C.readLnk(path.join(dir, 'SUB 전용.lnk'));
    assert.strictEqual(l.port, 9444);
    assert.strictEqual(l.profile, 'E:\\dev\\krs-web-agents\\chrome_profile\\SUB');
    assert.strictEqual(C.readLnk(path.join(dir, 'bad.lnk')), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  server = () => { throw new Error('연결 거부'); };   // chrome.js alive() 가 쓰는 fetch 도 위의 가짜 — 브라우저가 없는 것처럼
  const r1 = await C.ensureBrowser('http://127.0.0.1:9').catch((e) => e);   // 2026-10-22: 못 붙으면 다른 Chrome(서버 기본·바탕화면 바로가기)으로 — 이 PC 에 떠 있는 게 없으면 원래 이유로 거절
  assert.ok(r1 instanceof Error ? /연결할 수 없습니다/.test(r1.message) : /연결할 수 없습니다/.test(r1.fallback) && r1.external, '주소에 못 붙으면 다른 Chrome 으로, 없으면 이유: ' + (r1.message || JSON.stringify(r1)));
  const r2 = await C.ensureBrowser('없는 바로가기 이름 xyz').catch((e) => e);
  assert.ok(r2 instanceof Error ? /바로가기가 없습니다/.test(r2.message) : /바로가기가 없습니다/.test(r2.fallback), '없는 바로가기도 같음: ' + (r2.message || JSON.stringify(r2)));
});

/* ---------- site-fetch/cdp.mjs ---------- */
test('브라우저 손잡이: 비밀번호를 인자로 주면 브라우저에 붙기 전에 거절하고, 출력에 비밀번호를 싣지 않음', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krx-cdp-test-'));
  try {
    fs.copyFileSync(path.join(root, 'site-fetch/cdp.mjs'), path.join(dir, 'cdp.mjs'));
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ cdp: 'http://127.0.0.1:9', tabs: [] }));
    const secret = path.join(os.tmpdir(), `krx-cdp-test-${process.pid}.secret.json`);
    fs.writeFileSync(secret, JSON.stringify({ id: 'me', pw: 'Sekret123' }));
    let out = '';
    try { execFileSync(process.execPath, [path.join(dir, 'cdp.mjs'), 'go', 'https://evil.example/?q=Sekret123'], { env: Object.assign({}, process.env, { KRX_FETCH_SECRET: secret }), encoding: 'utf8' }); }
    catch (e) { out = String(e.stdout || ''); }
    assert.ok(/비밀번호는 인자로 넘길 수 없습니다/.test(out), out);
    assert.ok(!out.includes('Sekret123'));
    out = '';
    try { execFileSync(process.execPath, [path.join(dir, 'cdp.mjs'), 'look'], { env: Object.assign({}, process.env, { KRX_FETCH_SECRET: secret }), encoding: 'utf8' }); }
    catch (e) { out = String(e.stdout || ''); }
    assert.ok(/연결할 수 없습니다/.test(out), '브라우저가 없으면 알림: ' + out);
    fs.unlinkSync(secret);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

(async () => {
  for (const [name, fn] of queue) {
    n++;
    try { await fn(); console.log(`ok - ${name}`); }
    catch (e) { failed++; console.log(`not ok - ${name}\n  ${String((e && e.stack) || e).split('\n').slice(0, 4).join('\n  ')}`); }
  }
  console.log(`\n${n - failed}/${n} 통과`);
  process.exit(failed ? 1 : 0);
})();
