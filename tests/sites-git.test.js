/* 깃 공유 가맹점(lib/fetch-sites.js gitDoc · gitText · mergeGit — 저장소의 shared/fetch-sites.json, 2026-12-02 사용자 "깃에 개인정보 빼고 이것도 공유할 수 있게").
 * 파일에는 이름·가맹점 글자·주소·종류·필요 서류·찾는 곳 메모·기억한 찾는 방법·수정 시각만 들어가고 아이디·비밀번호·로그인해 둔 Chrome·마지막 결과·개선점·고친 사람 이름은 빠지는지,
 * 합칠 때 새 가맹점은 들어오고 늦게 고친 쪽이 이기며, 내가 지운 가맹점은 되살리지 않고 로컬에만 있는 칸(Chrome·마지막 결과)은 그대로인지. 실행: node tests/sites-git.test.js */
globalThis.self = globalThis;
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const root = path.join(__dirname, '..');
require(path.join(root, 'lib/fetch-sites.js'));
const S = KRX_SITES;
let n = 0, failed = 0;
const test = (name, fn) => { n++; try { fn(); console.log(`ok ${n} - ${name}`); } catch (e) { failed++; console.log(`not ok ${n} - ${name}\n  ${e && e.stack || e}`); } };

const site = (o) => Object.assign({ id: 'i1', label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture', docs: [], docsV: 2, hint: '구매 내역', hintV: 1, howto: '주문 행', at: 100, by: '김가나',
  browser: 'SUB 전용 · 9444', issue: '수강증이 안 됨', last: { ts: 1, state: 'done', n: 2, msg: '받음' }, loginId: 'me@x', loginPw: 'secret', ts: 1 }, o || {});

test('파일에는 공유 칸과 수정 시각만 — 아이디·비밀번호·Chrome·마지막 결과·개선점·사람 이름 없음', () => {
  const text = S.gitText([site()]);
  const j = JSON.parse(text);
  assert.strictEqual(j.kind, 'fetchSites');
  assert.deepStrictEqual(Object.keys(j.sites[0]).sort(), ['at', 'docs', 'hint', 'howto', 'id', 'kind', 'label', 'match', 'url'].sort());
  for (const bad of ['secret', 'me@x', 'SUB 전용', '9444', '수강증이 안 됨', '김가나', '"last"']) assert.ok(!text.includes(bad), `${bad} 가 들어감`);
  assert.deepStrictEqual(j.del, {});
  assert.ok(S.parseShared(text), 'parseShared 로 다시 읽힘');
  assert.strictEqual(S.GIT_FILE, 'shared/fetch-sites.json');
});

test('합치기: 새 가맹점은 들어오고(Chrome·개선점 빈 칸), 늦게 고친 쪽이 이기며 로컬에만 있는 칸은 그대로', () => {
  const mine = site({ at: 100 });
  const doc = S.parseShared(S.gitText([site({ hint: '새 메모', at: 200 }), site({ id: 'i2', label: 'ChatGPT', match: 'openai', url: 'https://chatgpt.com/settings/billing', kind: 'subscription', at: 50 })]));
  const r = S.mergeGit({ local: [mine], meta: { sites: { i1: { h: JSON.stringify(S.sharedOf(mine)), at: 100, by: '김가나' } }, del: {} }, doc, now: 1000, who: '김가나' });
  assert.deepStrictEqual([r.added, r.updated, r.localChanged], [1, 1, true]);
  const a = r.sites.find((x) => x.id === 'i1'), b = r.sites.find((x) => x.id === 'i2');
  assert.strictEqual(a.hint, '새 메모'); assert.strictEqual(a.browser, 'SUB 전용 · 9444'); assert.deepStrictEqual(a.last, mine.last); assert.strictEqual(a.issue, '수강증이 안 됨');
  assert.deepStrictEqual([b.label, b.browser, b.issue, b.last], ['ChatGPT', '', '', null]);
});

test('합치기: 로컬이 더 늦게 고쳤으면 로컬, 내가 지운 가맹점(지난 동기화엔 있었음)은 되살리지 않음, 파일에 없는 로컬 가맹점은 남김', () => {
  const mine = site({ hint: '내 메모', at: 300 });
  const extra = site({ id: 'i9', label: '패스트캠퍼스', match: '데이원컴퍼니', url: 'https://fastcampus.co.kr', at: 10 });
  const doc = S.parseShared(S.gitText([site({ hint: '옛 메모', at: 200 }), site({ id: 'i3', label: 'Claude', match: 'anthropic', url: 'https://claude.ai/settings/billing', at: 50 })]));
  const meta = { sites: { i3: { h: 'x', at: 50, by: '', match: 'anthropic', label: 'Claude' } }, del: {} };   // i3 은 지난번에 있었는데 지금 목록에 없음 = 내가 지움
  const r = S.mergeGit({ local: [mine, extra], meta, doc, now: 1000, who: '' });
  assert.deepStrictEqual(r.sites.map((x) => x.id).sort(), ['i1', 'i9']);
  assert.strictEqual(r.sites.find((x) => x.id === 'i1').hint, '내 메모');
  assert.strictEqual(r.added, 0);
});

test('background.js 는 설치·시작·설정 페이지 메시지 때 깃 파일을 합친다', () => {
  const bg = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
  assert.ok(/async function sitesGitMerge\(/.test(bg));
  assert.ok(/onStartup\.addListener\([^\n]*sitesGitMerge\(false\)/.test(bg));
  assert.ok(/case 'sitesGitMerge': return await sitesGitMerge/.test(bg));
  assert.ok(/sitesGitMerge\(false\)\.catch\(\(\) => \{\}\);   \/\/ 깃 공유 가맹점/.test(bg), 'onInstalled');
});

console.log(failed ? `\n${failed}/${n} 실패` : `\n${n}개 모두 통과`);
process.exit(failed ? 1 : 0);
