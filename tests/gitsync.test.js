/* GitHub 새 커밋 확인·받기 테스트 — 서버 쪽(help-server/gitsync.js)과 확장 쪽(lib/gitsync.js).
 * 앞부분은 임시 폴더에 진짜 저장소를 만든다 — GitHub 대신 맨 저장소(origin) 하나와 그것을 받은 둘(here = 확장 폴더, there = 다른 PC).
 * there 에서 올린 커밋을 here 가 알아보는지, 빨리 감기로 받는지, 이 폴더와 맞지 않으면(겹침·갈라짐) GitHub 쪽에 맞추고 여기 것을 남겨 두는지, 받은 뒤 확장 다시 불러오기·서버 다시 띄우기가 필요한지를 본다.
 * 뒷부분은 확장 쪽 — 상태에 따른 단추 모양(view·button·act), 백그라운드의 확인(check: 10분 캐시·저장소)·받기(pull: busy → 받기 완료 ✓(reload 표시와 함께일 수도) / 실패 → pullError). chrome·fetch 는 가짜.
 * 실행: node tests/gitsync.test.js */
globalThis.self = globalThis;
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { spawnSync } = require('child_process');
const root = path.join(__dirname, '..');
const G = require(path.join(root, 'help-server/gitsync.js'));

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

/* ---------- 임시 저장소 ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'krx-gitsync-'));
const sh = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0' }) });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const commit = (dir, file, text, subject) => { write(dir, file, text); sh(dir, 'add', file); sh(dir, 'commit', '-q', '-m', subject); };
const who = (dir) => { sh(dir, 'config', 'user.name', '시험'); sh(dir, 'config', 'user.email', 'test@example.org'); sh(dir, 'config', 'core.autocrlf', 'false'); };
const origin = path.join(tmp, 'origin.git'), here = path.join(tmp, 'here'), there = path.join(tmp, 'there');
sh(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
sh(tmp, 'clone', '-q', '-c', 'core.autocrlf=false', origin, there);
who(there);
sh(there, 'symbolic-ref', 'HEAD', 'refs/heads/main');
commit(there, 'lib/render.js', 'v1\n', '처음');
commit(there, 'README.md', '# 설명\n', '설명 추가');
sh(there, 'push', '-q', '-u', 'origin', 'main');
sh(tmp, 'clone', '-q', '-c', 'core.autocrlf=false', origin, here);
who(here);
const git = (args, o) => G.runGit(args, Object.assign({}, o, { cwd: here }));   // 테스트는 here 를 확장 폴더로 본다

test('서버: 받은 그대로면 같다(뒤진 것도 앞선 것도 없다)', async () => {
  const s = await G.gitStatus({ git });
  assert.deepStrictEqual([s.ok, s.branch, s.upstream, s.ahead, s.behind, s.commits, s.dirty, s.overlap, 'fetchError' in s], [true, 'main', 'origin/main', 0, 0, [], 0, [], false]);
});
test('서버: 다른 곳에서 올린 커밋을 받아 와서 센다 — 한글 제목도 그대로, 겹치는 파일 없음', async () => {
  commit(there, 'lib/render.js', 'v2\n', '패널 고침');
  commit(there, 'README.md', '# 설명 둘\n', '설명 고침');
  sh(there, 'push', '-q');
  const s = await G.gitStatus({ git });
  assert.strictEqual(s.behind, 2); assert.strictEqual(s.ahead, 0);
  assert.deepStrictEqual(s.commits.map((c) => c.subject), ['설명 고침', '패널 고침']);
  assert.ok(/^[0-9a-f]{7,}$/.test(s.commits[0].hash)); assert.strictEqual(s.commits[0].author, '시험');
  assert.deepStrictEqual(s.overlap, []); assert.strictEqual(s.dirty, 0);
});
test('서버: 고치고 있는 파일이 받을 커밋과 겹치면 overlap 에 든다(확인은 아무것도 건드리지 않는다)', async () => {
  write(here, 'lib/render.js', '내가 고치는 중\n');
  const s = await G.gitStatus({ git, fetch: false });
  assert.deepStrictEqual(s.overlap, ['lib/render.js']); assert.strictEqual(s.dirty, 1);
  assert.strictEqual(fs.readFileSync(path.join(here, 'lib/render.js'), 'utf8'), '내가 고치는 중\n');
  sh(here, 'checkout', '--', 'lib/render.js');
});
test('서버: 빨리 감기로 받는다 — 받은 커밋 수·바뀐 파일, 확장 파일이 있어 reload, 서버 파일은 없어 server 아님', async () => {
  const p = await G.gitPull({ git, loaded: ['lib/classify-core.js'] });
  assert.strictEqual(p.ok, true); assert.strictEqual(p.pulled, 2);
  assert.deepStrictEqual(p.files.sort(), ['README.md', 'lib/render.js']); assert.strictEqual(p.fileCount, 2);
  assert.strictEqual(p.reload, true); assert.strictEqual(p.server, false); assert.strictEqual(p.deps, false);
  assert.deepStrictEqual([p.mode, p.ahead, p.kept], ['ff', 0, {}]);
  assert.ok(/^[0-9a-f]{7}$/.test(p.from) && /^[0-9a-f]{7}$/.test(p.to) && p.from !== p.to);
  const s = await G.gitStatus({ git, fetch: false });
  assert.strictEqual(s.behind, 0);
});
test('서버: 다시 받으면 받을 것이 없다(pulled 0, reload 아님)', async () => {
  const p = await G.gitPull({ git });
  assert.deepStrictEqual([p.ok, p.pulled, p.fileCount, p.reload, p.server], [true, 0, 0, false, false]);
});
test('서버: 문서만 바뀐 커밋은 reload 가 아니고, help-server 코드·require 한 lib 가 바뀌면 server', async () => {
  commit(there, 'README.md', '# 설명 셋\n', '설명만');
  sh(there, 'push', '-q');
  let p = await G.gitPull({ git });
  assert.deepStrictEqual([p.pulled, p.reload, p.server], [1, false, false]);
  commit(there, 'help-server/server.js', 'srv\n', '서버 고침');
  commit(there, 'help-server/rules.md', '규칙\n', '규칙 고침');
  sh(there, 'push', '-q');
  p = await G.gitPull({ git });
  assert.deepStrictEqual([p.pulled, p.reload, p.server], [2, false, true]);
  commit(there, 'lib/classify-core.js', 'core\n', '분류 공용 고침');
  sh(there, 'push', '-q');
  p = await G.gitPull({ git, loaded: new Set(['lib/classify-core.js']) });
  assert.deepStrictEqual([p.pulled, p.reload, p.server], [1, true, true]);   // 확장도 읽고(reload) 서버도 require(server)
});
/* 이 폴더와 맞지 않으면 GitHub 쪽에 맞춘다 (2027-01-01 사용자 "동기가 늦었는데 현재 프로젝트랑 맞지 않은 경우 원격지에 맞도록 해줘") */
test('서버: 여기에만 있는 커밋이 있으면 갈라짐(ahead) — 그 커밋을 받은 것 위에 다시 얹는다(병합 커밋 없음), 고치던 것도 그대로', async () => {
  commit(here, 'lib/plan.js', 'mine\n', '여기서만');
  commit(there, 'lib/pay.js', 'theirs\n', '저기서만');
  sh(there, 'push', '-q');
  const s = await G.gitStatus({ git });
  assert.strictEqual(s.ahead, 1); assert.strictEqual(s.behind, 1);
  write(here, 'README.md', '# 여기서 고치는 중\n');
  const p = await G.gitPull({ git });
  assert.deepStrictEqual([p.ok, p.pulled, p.mode, p.ahead, p.kept, p.files], [true, 1, 'rebase', 1, {}, ['lib/pay.js']]);
  assert.strictEqual(sh(here, 'rev-parse', 'HEAD~1'), sh(here, 'rev-parse', '@{u}'), '받은 것 바로 위에 얹히지 않았다');
  assert.strictEqual(sh(here, 'log', '-1', '--format=%s'), '여기서만'); assert.strictEqual(sh(here, 'rev-list', '--merges', '--count', 'HEAD'), '0');
  assert.strictEqual(fs.readFileSync(path.join(here, 'README.md'), 'utf8'), '# 여기서 고치는 중\n'); assert.strictEqual(sh(here, 'stash', 'list'), '');
  const s2 = await G.gitStatus({ git, fetch: false });
  assert.deepStrictEqual([s2.ahead, s2.behind], [1, 0]);
  sh(here, 'checkout', '--', 'README.md');
  sh(here, 'reset', '-q', '--hard', 'origin/main');
});
test('서버: 다시 얹다가 부딪치면 GitHub 쪽으로 맞추고, 여기에만 있던 커밋은 가지로 남긴다', async () => {
  commit(here, 'lib/plan.js', '여기 커밋\n', '계획 여기서');
  commit(there, 'lib/plan.js', '저기 커밋\n', '계획 저기서');
  sh(there, 'push', '-q');
  const mine = sh(here, 'rev-parse', 'HEAD');
  const p = await G.gitPull({ git, now: () => new Date(2027, 0, 1, 9, 31, 0) });
  assert.deepStrictEqual([p.ok, p.pulled, p.mode, p.ahead, p.kept], [true, 1, 'reset', 0, { branch: 'gitsync/20270101-093100' }]);
  assert.strictEqual(sh(here, 'rev-parse', 'HEAD'), sh(here, 'rev-parse', '@{u}')); assert.strictEqual(sh(here, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.strictEqual(sh(here, 'rev-parse', 'gitsync/20270101-093100'), mine, '여기에만 있던 커밋이 가지에 없다');
  assert.strictEqual(fs.readFileSync(path.join(here, 'lib/plan.js'), 'utf8'), '저기 커밋\n');
  assert.ok(!fs.existsSync(path.join(here, '.git', 'rebase-merge')) && !fs.existsSync(path.join(here, '.git', 'rebase-apply')), '다시 얹기가 끝나지 않았다');
  const s = await G.gitStatus({ git, fetch: false });
  assert.deepStrictEqual([s.ahead, s.behind, s.dirty], [0, 0, 0]);
  sh(here, 'branch', '-q', '-D', 'gitsync/20270101-093100');
});
test('서버: 고치던 파일이 겹쳐도 줄이 부딪치지 않으면 받은 뒤 다시 얹고, 부딪치면 그 파일은 받은 것으로 두고 고치던 것은 stash 에 남긴다', async () => {
  commit(there, 'lib/notes.js', '하나\n둘\n셋\n넷\n다섯\n', '노트');
  sh(there, 'push', '-q');
  await G.gitPull({ git });
  commit(there, 'lib/notes.js', '하나 저기\n둘\n셋\n넷\n다섯\n', '노트 앞');
  sh(there, 'push', '-q');
  write(here, 'lib/notes.js', '하나\n둘\n셋\n넷\n다섯 여기\n');
  let p = await G.gitPull({ git });
  assert.deepStrictEqual([p.ok, p.pulled, p.mode, p.kept], [true, 1, 'ff', {}]);
  assert.strictEqual(fs.readFileSync(path.join(here, 'lib/notes.js'), 'utf8'), '하나 저기\n둘\n셋\n넷\n다섯 여기\n'); assert.strictEqual(sh(here, 'stash', 'list'), '');
  commit(there, 'lib/notes.js', '하나 저기\n둘\n셋\n넷\n다섯 저기\n', '노트 끝');
  sh(there, 'push', '-q');
  write(here, 'README.md', '# 여기서 고치는 중\n');
  p = await G.gitPull({ git, now: () => new Date(2027, 0, 1, 9, 30, 5) });
  assert.deepStrictEqual([p.ok, p.pulled, p.mode, p.ahead, p.kept], [true, 1, 'ff', 0, { stash: 'git 단추 20270101-093005', files: ['lib/notes.js'] }]);
  assert.strictEqual(sh(here, 'rev-parse', 'HEAD'), sh(here, 'rev-parse', '@{u}'));
  assert.strictEqual(fs.readFileSync(path.join(here, 'lib/notes.js'), 'utf8'), '하나 저기\n둘\n셋\n넷\n다섯 저기\n');
  assert.strictEqual(fs.readFileSync(path.join(here, 'README.md'), 'utf8'), '# 여기서 고치는 중\n', '부딪치지 않은 파일은 고치던 대로');
  assert.ok(/^stash@\{0\}: On main: git 단추 20270101-093005$/.test(sh(here, 'stash', 'list')), sh(here, 'stash', 'list'));
  assert.ok(/\+다섯 여기/.test(sh(here, 'stash', 'show', '-p', 'stash@{0}')));
  assert.strictEqual(sh(here, 'diff', '--name-only', '--diff-filter=U'), ''); assert.strictEqual(sh(here, 'diff', '--cached', '--name-only'), '');
  sh(here, 'checkout', '--', 'README.md'); sh(here, 'stash', 'drop', '-q');
});
test('서버: classify 규칙 — 확장 파일·서버 파일·package.json', () => {
  assert.deepStrictEqual(G.classify(['lib/render.js'], []), { reload: true, server: false, deps: false });
  assert.deepStrictEqual(G.classify(['README.md', 'tests/x.test.js', '.claude/skills/a/SKILL.md', 'site-fetch/sites/인프런.md'], []), { reload: false, server: false, deps: false });
  assert.deepStrictEqual(G.classify(['site-fetch/index.js'], []), { reload: false, server: true, deps: false });
  assert.deepStrictEqual(G.classify(['package.json'], []), { reload: false, server: false, deps: true });
  assert.deepStrictEqual(G.classify(['manifest.json', 'popup/popup.html'], []), { reload: true, server: false, deps: false });
  assert.strictEqual(G.isExtensionFile('help-server/gitsync.js'), false);
  assert.strictEqual(G.isServerFile('lib/allow-chat-core.js', ['lib/allow-chat-core.js']), true);
  assert.strictEqual(G.isServerFile('lib/render.js', ['lib/allow-chat-core.js']), false);
});
test('서버: git 의 말 → 할 일', () => {
  assert.ok(/인증이 필요/.test(G.gitError('fatal: Authentication failed for ...')));
  assert.ok(/닿지 못했습니다/.test(G.gitError('fatal: unable to access ...: Could not resolve host')));
  assert.ok(/다른 git 작업/.test(G.gitError('fatal: Unable to create index.lock: File exists')));
  assert.ok(/겹쳐 받지 않았습니다\(lib\/a\.js, lib\/b\.js\)/.test(G.gitError('error: Your local changes to the following files would be overwritten by merge:\n\tlib/a.js\n\tlib/b.js\nPlease commit')));
});

/* ---------- 확장 쪽 (lib/gitsync.js) — 가짜 chrome·fetch ---------- */
/* 깃 공유 파일(설정 › 자주 사용 가맹점 [깃에 공유] — POST /git/share-sites, 2026-12-02): 그 파일만 커밋해 올리고, 같으면 아무것도, 뒤졌으면 거절, 전부터 올리지 않은 커밋이 있으면 커밋만 */
test('서버(깃 공유): 공유 파일을 쓰고 그 파일만 커밋해 올린다 — 스테이징해 둔 다른 파일은 넣지 않음, 같은 글이면 same', async () => {
  sh(here, 'pull', '-q', '--ff-only');
  write(here, 'lib/other.js', 'staged\n'); sh(here, 'add', 'lib/other.js');
  const r = await G.gitShareFile({ rel: 'shared/fetch-sites.json', text: '{"a":1}\n', message: '가맹점 공유', git, root: here });
  assert.deepStrictEqual([r.ok, r.pushed, !!r.committed], [true, true, true], JSON.stringify(r));
  assert.strictEqual(sh(here, 'show', '--name-only', '--format=%s', 'HEAD'), '가맹점 공유\n\nshared/fetch-sites.json');
  assert.ok(sh(here, 'diff', '--cached', '--name-only').includes('lib/other.js'), '스테이징한 다른 파일은 그대로');
  sh(here, 'reset', '-q', 'lib/other.js'); fs.unlinkSync(path.join(here, 'lib/other.js'));
  sh(there, 'pull', '-q', '--ff-only');
  assert.strictEqual(fs.readFileSync(path.join(there, 'shared/fetch-sites.json'), 'utf8'), '{"a":1}\n');
  const again = await G.gitShareFile({ rel: 'shared/fetch-sites.json', text: '{"a":1}\n', git, root: here });
  assert.deepStrictEqual(again, { ok: true, same: true });
});
test('서버(깃 공유): 경로는 shared/*.json 만, 뒤졌으면 쓰지 않고, 전부터 올리지 않은 커밋이 있으면 커밋만 한다', async () => {
  assert.strictEqual((await G.gitShareFile({ rel: 'lib/render.js', text: 'x', git, root: here })).ok, false);
  commit(there, 'README.md', '# 뒤짐\n', '다른 PC'); sh(there, 'push', '-q');
  const behind = await G.gitShareFile({ rel: 'shared/fetch-sites.json', text: '{"a":2}\n', git, root: here });
  assert.ok(!behind.ok && /먼저 받은 뒤/.test(behind.error), JSON.stringify(behind));
  assert.strictEqual(fs.readFileSync(path.join(here, 'shared/fetch-sites.json'), 'utf8'), '{"a":1}\n');
  sh(here, 'pull', '-q', '--ff-only');
  commit(here, 'lib/mine.js', 'x\n', '아직 안 올린 커밋');
  const ahead = await G.gitShareFile({ rel: 'shared/fetch-sites.json', text: '{"a":3}\n', git, root: here });
  assert.deepStrictEqual([ahead.ok, ahead.pushed, !!ahead.committed], [true, false, true]); assert.ok(/올리지 않은 커밋이 1개/.test(ahead.why), ahead.why);
});

let store = {}, sets = 0, listeners = [];
globalThis.chrome = { storage: {
  local: {
    get: async (k) => { const out = {}; for (const x of [].concat(k)) if (x in store) out[x] = JSON.parse(JSON.stringify(store[x])); return out; },
    set: async (o) => { sets++; for (const [k, v] of Object.entries(o)) { const old = store[k]; store[k] = JSON.parse(JSON.stringify(v)); for (const fn of listeners) fn({ [k]: { oldValue: old, newValue: store[k] } }, 'local'); } },
    remove: async (k) => { for (const x of [].concat(k)) delete store[x]; },
  },
  onChanged: { addListener: (fn) => listeners.push(fn) },
} };
let replies = [], calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url, method: (init && init.method) || 'GET' });
  const r = replies.length ? replies.shift() : { ok: false, error: '응답 없음' };
  if (r === 'down') throw new TypeError('Failed to fetch');
  return { status: 200, json: async () => r };
};
require(path.join(root, 'lib/gitsync.js'));
const K = KRX_GIT;
const reset = () => { store = {}; sets = 0; replies = []; calls = []; listeners = []; };
const URL0 = 'http://127.0.0.1:8106';

test('확장: 상태가 없거나 서버가 닿지 않으면 단추가 없고, 닿으면 늘 보인다 — 같으면 그냥 로고, 확인 실패는 흐림 (workspace 와 같게)', () => {
  assert.strictEqual(K.button({}), ''); assert.strictEqual(K.button({ git: null }), '');
  assert.strictEqual(K.button({ git: { ok: false, unreachable: true, error: '연결 안 됨' } }), '');
  const err = K.button({ git: { ok: false, error: 'git 이 없습니다' } });
  assert.ok(err.includes('krext-git-error') && err.includes('GitHub 확인 실패 — git 이 없습니다'), err);
  const same = { git: { ok: true, behind: 0, ahead: 0, upstream: 'origin/main' } };
  assert.ok(K.button(same).includes('krext-git-same') && !K.button(same).includes('krext-git-count') && K.button(same).includes('같습니다'), K.button(same));
  assert.deepStrictEqual(K.act(same), { type: 'gitCheck', force: true });
  assert.strictEqual(K.notice(same), '');
  assert.strictEqual(K.view({ ok: true, behind: 0, ahead: 2, upstream: 'origin/main' }).mode, 'same');
  const h = K.button({ git: { ok: true, behind: 3, ahead: 0, upstream: 'origin/main', commits: [{ hash: 'abc1234', subject: '패널 고침' }], dirty: 1, overlap: [] } });
  assert.ok(h.includes('data-act="git"') && h.includes('krext-git-new') && h.includes('<span class="krext-git-count">3</span>'), h);
  assert.ok(h.includes('새 커밋 3개') && h.includes('abc1234 패널 고침') && h.includes('고치고 있는 파일 1개는 그대로'), h);
  assert.ok(!h.includes('disabled'));
});
test('확장: 겹침·갈라짐은 빨간 귀퉁이 수(누르면 GitHub 쪽에 맞춰 받기), 받는 중은 깜박이는 단추(눌러도 아무것도), 받은 뒤는 초록 ✓ 받기 완료(누르면 다시 불러오기)', () => {
  const blocked = { git: { ok: true, behind: 1, ahead: 0, upstream: 'origin/main', commits: [], overlap: ['lib/render.js'] } };
  assert.strictEqual(K.view(blocked.git).mode, 'blocked'); assert.ok(K.button(blocked).includes('krext-git-blocked'));
  assert.ok(K.view(blocked.git).title.includes('새 커밋 1개 — 누르면 GitHub 쪽에 맞춥니다') && K.view(blocked.git).title.includes('받을 커밋과 겹칩니다(lib/render.js)') && K.view(blocked.git).title.includes('git stash 에 남깁니다'), K.view(blocked.git).title);
  assert.deepStrictEqual(K.act(blocked), { type: 'gitPull' });   // 2027-01-01: 맞지 않아도 누르면 받는다(서버가 GitHub 쪽에 맞춤)
  const div = { git: { ok: true, behind: 1, ahead: 1, upstream: 'origin/main', commits: [] } };
  assert.strictEqual(K.view(div.git).mode, 'diverged'); assert.deepStrictEqual(K.act(div), { type: 'gitPull' });
  assert.ok(K.view(div.git).title.includes('여기에만 있는 커밋 1개는 받은 것 위에 다시 얹습니다 — 부딪치면 GitHub 쪽으로 맞추고 그 커밋은 가지(gitsync/…)로 남깁니다'), K.view(div.git).title);
  const busy = { git: { ok: true, behind: 1, busy: 'pull' } };
  assert.strictEqual(K.view(busy.git).mode, 'busy'); assert.ok(K.button(busy).includes('disabled') && K.button(busy).includes('krext-git-busy')); assert.strictEqual(K.act(busy), null);
  assert.strictEqual(K.view({ ok: true, busy: 'check' }).title, 'GitHub 새 커밋 확인 중…');
  const rl = { git: { ok: true, reload: true, reloadText: 'GitHub 에서 커밋 2개를 받았습니다(a → b, 파일 3개)' } };
  assert.strictEqual(K.view(rl.git).mode, 'reload'); assert.ok(K.button(rl).includes('krext-git-reload') && K.button(rl).includes('받았습니다') && K.button(rl).includes('<span class="krext-git-count">✓</span>')); assert.deepStrictEqual(K.act(rl), { type: 'gitReload' });
  assert.ok(K.view(rl.git).title.startsWith('받기 완료 — GitHub 에서 커밋 2개를 받았습니다'), K.view(rl.git).title);
  const note = K.notice(rl);
  assert.ok(note.includes('krext-git-note') && note.includes('data-act="git"') && note.includes('확장 새로고침') && note.includes('✓ 받기 완료') && note.includes('커밋 2개를 받았습니다'), note);
  assert.deepStrictEqual(K.act({ git: { ok: true, behind: 2, ahead: 0, commits: [], overlap: [] } }), { type: 'gitPull' });
  assert.strictEqual(K.view({ ok: false, reload: true }).mode, 'reload', '서버가 끊겨도 받은 것의 ✓(다시 불러오기 대기)는 남는다');
});
test('확장: 받기 완료(done)는 초록 ✓ — 10분 동안, 누르면 다시 확인. 오래된 busy(워커가 죽어 남은 것)는 풀린다', () => {
  const now = Date.now();
  const dn = { git: { ok: true, behind: 0, ahead: 0, upstream: 'origin/main', done: { at: now, text: '이미 GitHub 과 같습니다.' } } };
  const v = K.view(dn.git);
  assert.deepStrictEqual([v.mode, v.count], ['done', '✓']); assert.ok(v.title.startsWith('받기 완료 (') && v.title.includes('이미 GitHub 과 같습니다.'), v.title);
  assert.ok(K.button(dn).includes('krext-git-done') && K.button(dn).includes('<span class="krext-git-count">✓</span>') && !K.button(dn).includes('disabled'));
  assert.deepStrictEqual(K.act(dn), { type: 'gitCheck', force: true }); assert.strictEqual(K.notice(dn), '', '다시 불러올 것이 없으면 알림 줄은 없다');
  assert.strictEqual(K.view({ ok: true, behind: 0, done: { at: now - K.CHECK_MS - 1000, text: 'x' } }).mode, 'same', '10분이 지나면 그냥 로고');
  assert.strictEqual(K.view({ ok: true, behind: 2, commits: [], overlap: [], done: { at: now, text: 'x' } }).mode, 'new', '그 사이 새 커밋이 생기면 새 커밋이 먼저');
  const stale = { git: { ok: true, behind: 1, ahead: 0, commits: [], overlap: [], busy: 'pull', busyAt: now - 3 * 60000 } };
  assert.strictEqual(K.view(stale.git).mode, 'new', '3분 넘은 받는 중은 끝난 것으로'); assert.deepStrictEqual(K.act(stale), { type: 'gitPull' });
  assert.strictEqual(K.view({ ok: true, behind: 1, busy: 'pull', busyAt: now - 5000 }).mode, 'busy');
});
test('확장: 받은 결과의 말', () => {
  assert.deepStrictEqual(K.said(null), { ok: false, reload: false, text: 'GitHub 에서 받지 못했습니다 — Help 서버가 답하지 않았습니다' });
  assert.deepStrictEqual(K.said({ ok: false, error: '인증 필요' }), { ok: false, reload: false, text: 'GitHub 에서 받지 못했습니다 — 인증 필요' });
  assert.deepStrictEqual(K.said({ ok: true, pulled: 0 }), { ok: true, reload: false, text: '이미 GitHub 과 같습니다.' });
  const s = K.said({ ok: true, pulled: 2, from: 'aaaaaaa', to: 'bbbbbbb', fileCount: 3, reload: true, server: true, restart: 'later', deps: true });
  assert.strictEqual(s.reload, true);
  assert.strictEqual(s.text, 'GitHub 에서 커밋 2개를 받았습니다(aaaaaaa → bbbbbbb, 파일 3개) — 확장을 곧 저절로 다시 불러옵니다(패널이 닫힙니다 · 청구서 작성 중이면 끝난 뒤, 기다리기 싫으면 ✓ 를 누름). Help 서버는 하던 일(채팅·분류·찾아오기)을 마치면 스스로 다시 뜹니다. package.json 이 바뀌었습니다 — 저장소 폴더에서 npm install 을 돌리세요.');
  assert.strictEqual(K.said({ ok: true, pulled: 1, from: 'a', to: 'b', fileCount: 1, reload: false, server: true, restart: 'now' }).text, 'GitHub 에서 커밋 1개를 받았습니다(a → b, 파일 1개). Help 서버는 스스로 다시 뜹니다.');
  // 이 폴더와 맞지 않아 GitHub 쪽에 맞춘 것 — 여기 것을 어디에 남겼는지 (2027-01-01)
  assert.strictEqual(K.said({ ok: true, pulled: 1, from: 'a', to: 'b', fileCount: 1, reload: false, mode: 'rebase', ahead: 2, kept: {} }).text, 'GitHub 에서 커밋 1개를 받았습니다(a → b, 파일 1개). 여기에만 있던 커밋 2개는 받은 것 위에 다시 얹었습니다.');
  assert.ok(K.said({ ok: true, pulled: 1, from: 'a', to: 'b', fileCount: 1, mode: 'reset', kept: { branch: 'gitsync/20270101-093100' } }).text.endsWith('여기에만 있던 커밋은 받은 것과 부딪쳐 GitHub 쪽으로 맞췄습니다 — 그 커밋은 가지 gitsync/20270101-093100 에 남겨 두었습니다.'));
  assert.ok(K.said({ ok: true, pulled: 1, from: 'a', to: 'b', fileCount: 1, mode: 'ff', kept: { stash: 'git 단추 20270101-093005', files: ['lib/a.js'] } }).text.endsWith('고치던 것 가운데 부딪친 파일(lib/a.js)은 받은 것으로 두었습니다 — 고치던 것은 git stash(git 단추 20270101-093005)에 남겨 두었습니다.'));
  // 설정 gitAutoReload 끔: 저절로 다시 불러오지 않으므로 "누르면" 말 (2026-11-27)
  assert.strictEqual(K.said({ ok: true, pulled: 1, from: 'a', to: 'b', fileCount: 1, reload: true }, { auto: false }).text, 'GitHub 에서 커밋 1개를 받았습니다(a → b, 파일 1개) — 단추를 한 번 더 누르면 확장을 다시 불러옵니다(패널이 닫힙니다).');
});
test('확장(백그라운드): 확인은 GET /git 을 상태로 바꿔 저장하고, 10분 안의 재요청은 다시 묻지 않으며(force 면 ?fetch=1 로 다시), 같은 모양이면 저장소를 다시 쓰지 않는다', async () => {
  reset();
  replies = [{ ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 2, commits: [{ hash: 'abc1234', author: 'x', date: 'd', subject: '하나' }, { hash: 'def5678', subject: '둘' }], dirty: 0, overlap: [], fetchedAt: 5 }];
  const st = await K.check('http://127.0.0.1:8106/', false);
  assert.strictEqual(calls[0].url, `${URL0}/git`);
  assert.deepStrictEqual([st.ok, st.behind, st.ahead, st.upstream, st.commits.length, st.commits[0], st.fetchedAt, st.busy], [true, 2, 0, 'origin/main', 2, { hash: 'abc1234', subject: '하나' }, 5, '']);
  assert.strictEqual(store.gitStatus.behind, 2); assert.strictEqual(sets, 1);
  const again = await K.check(URL0, false);
  assert.strictEqual(calls.length, 1, '10분 안이면 다시 묻지 않음'); assert.strictEqual(again, st);
  replies = [{ ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 2, commits: [{ hash: 'abc1234', subject: '하나' }, { hash: 'def5678', subject: '둘' }], dirty: 0, overlap: [], fetchedAt: 9 }];
  const seen = [];
  listeners.push((ch) => { if (ch.gitStatus) seen.push(ch.gitStatus.newValue.busy); });
  await K.check(URL0, true);
  assert.strictEqual(calls[1].url, `${URL0}/git?fetch=1`); assert.deepStrictEqual(seen, ['check', ''], '누른 확인은 확인 중(busy check)을 저장했다가 결과로');
  await K.check(URL0, false);   // 10분 안 · 결과가 같으면 저장소는 그대로
  assert.strictEqual(sets, 3);
  replies = ['down'];
  const off = await K.check(URL0, true);
  assert.strictEqual(off.ok, false); assert.strictEqual(off.unreachable, true); assert.ok(/연결할 수 없습니다/.test(off.error)); assert.strictEqual(K.button({ git: store.gitStatus }), '');
  replies = [{ ok: false, error: 'git 이 없습니다' }];
  const bad = await K.check(URL0, true);
  assert.deepStrictEqual([bad.ok, !!bad.unreachable, K.view(bad).mode], [false, false, 'error'], '서버가 답한 실패는 흐린 단추로 남는다');
});
test('확장(백그라운드): 서버가 없거나 이전 버전이면 offline 이 상태를 비운다 — 받은 것의 ✓(다시 불러오기 대기) 표시는 남긴다', async () => {
  const o = await K.offline(URL0, '이전 버전 Help 서버');
  assert.deepStrictEqual([o.ok, o.error], [false, '이전 버전 Help 서버']);
  assert.strictEqual(K.button({ git: store.gitStatus }), '');
});
test('확장(백그라운드): 받기 — 받는 동안 busy 를 저장하고, 끝나면 다시 확인하지 않고 곧바로 받기 완료(✓, 확장 파일이 있으면 reload 표시와 함께), 실패면 깜박임 없이 다시 확인해 pullError', async () => {
  reset();
  // 먼저 새 커밋 2개인 상태를 만든다
  replies = [{ ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 2, commits: [{ hash: 'a', subject: '하나' }], dirty: 0, overlap: [] }];
  await K.check(URL0, true);
  const seen = [];
  listeners.push((ch) => { if (ch.gitStatus) seen.push(K.view(ch.gitStatus.newValue).mode); });
  // 1) 받음 — 확장 파일 바뀜 → reload
  replies = [{ ok: true, from: 'aaaaaaa', to: 'bbbbbbb', pulled: 2, files: ['lib/render.js'], fileCount: 1, reload: true, server: false, deps: false }];
  let r = await K.pull(URL0);
  assert.strictEqual(calls[1].url, `${URL0}/git/pull`); assert.strictEqual(calls[1].method, 'POST');
  assert.deepStrictEqual([r.ok, r.reload, r.restart], [true, true, '']); assert.ok(r.text.startsWith('GitHub 에서 커밋 2개를 받았습니다(aaaaaaa → bbbbbbb, 파일 1개) — 확장을 곧 저절로'));
  assert.deepStrictEqual(seen, ['busy', 'reload']);
  assert.strictEqual(store.gitStatus.reload, true); assert.strictEqual(store.gitStatus.pulled.fileCount, 1);
  assert.ok(store.gitStatus.done && store.gitStatus.done.at > 0 && store.gitStatus.done.text.startsWith('GitHub 에서 커밋 2개를 받았습니다'));
  assert.strictEqual(calls.length, 2, '받은 뒤 다시 확인하지 않는다');
  // reload 표시가 있는 동안은 확인도 받기도 하지 않는다
  const before = calls.length;
  assert.strictEqual((await K.check(URL0, true)).reload, true); assert.strictEqual((await K.pull(URL0)).reload, true); assert.strictEqual(calls.length, before);
  // 확장이 다시 올라오면(background onInstalled → reset) ↻ 표시가 지워지고 다음 확인부터 새로
  await K.reset();
  assert.strictEqual('gitStatus' in store, false); assert.strictEqual(await K.load(), null);
  // 2) 서버·문서만 바뀜 → reload 아님, 다시 묻지 않고 받기 완료(✓)로 둔다
  reset();
  replies = [{ ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 1, commits: [{ hash: 'c', subject: '서버' }], dirty: 0, overlap: [] }];
  await K.check(URL0, true);
  replies = [{ ok: true, from: 'bbbbbbb', to: 'ccccccc', pulled: 1, files: ['help-server/server.js'], fileCount: 1, reload: false, server: true, restart: 'now' }];
  r = await K.pull(URL0);
  assert.deepStrictEqual([r.ok, r.reload, r.restart], [true, false, 'now']); assert.ok(r.text.includes('Help 서버는 스스로 다시 뜹니다'));
  assert.strictEqual(calls.length, 2, '받은 뒤 다시 묻지 않음'); assert.strictEqual(K.view(store.gitStatus).mode, 'done'); assert.strictEqual(store.gitStatus.busy, '');
  assert.strictEqual(store.gitStatus.upstream, 'origin/main'); assert.ok(store.gitStatus.done.text.includes('Help 서버는 스스로 다시 뜹니다'));
  // 서버가 다시 뜬 뒤의 조용한 확인(백그라운드 gitPull 의 6초 뒤) — 깜박이지 않고 ✓ 도 그대로
  const quietSeen = [];
  listeners.push((ch) => { if (ch.gitStatus) quietSeen.push(K.view(ch.gitStatus.newValue).mode); });
  replies = [{ ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, commits: [], dirty: 0, overlap: [] }];
  await K.check(URL0, true, { quiet: true });
  assert.strictEqual(calls[2].url, `${URL0}/git?fetch=1`); assert.ok(!quietSeen.includes('busy'), quietSeen.join()); assert.strictEqual(K.view(store.gitStatus).mode, 'done');
  // 사용자가 ✓ 를 누른 확인은 깜박이고 ✓ 를 지운다
  quietSeen.length = 0;
  replies = [{ ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, commits: [], dirty: 0, overlap: [] }];
  await K.check(URL0, true);
  assert.deepStrictEqual(quietSeen, ['busy', 'same']);
  // 서버가 잠깐 끊겨도(offline) ✓ 는 들고 있다가 다시 닿으면 보인다
  reset(); await K.reset();
  replies = [{ ok: true, from: 'c', to: 'd', pulled: 1, files: ['README.md'], fileCount: 1, reload: false, server: false }];
  await K.pull(URL0);
  assert.strictEqual(K.view(store.gitStatus).mode, 'done');
  await K.offline(URL0, '연결 안 됨');
  assert.strictEqual(K.button({ git: store.gitStatus }), ''); assert.ok(store.gitStatus.done);
  replies = [{ ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, commits: [], dirty: 0, overlap: [] }];
  await K.check(URL0, false);
  assert.strictEqual(K.view(store.gitStatus).mode, 'done');
  // 3) 를 위한 상태 — 새 커밋 1개
  replies = [{ ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 1, commits: [{ hash: 'c', subject: '서버' }], dirty: 0, overlap: [] }];
  await K.check(URL0, true);
  calls = calls.slice(0, 2);   // 아래 calls[3](실패 뒤 다시 확인) 자리 맞춤 — 받기가 calls[2]
  // 3) 실패 — 다시 확인하고 그 까닭을 pullError 에
  replies = [{ ok: false, error: 'GitHub 인증이 필요합니다 — 터미널에서 한 번 git pull 해 로그인해 두세요.' }, { ok: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 1, commits: [{ hash: 'c', subject: '서버' }], dirty: 0, overlap: [] }];
  const failSeen = [];
  listeners.push((ch) => { if (ch.gitStatus) failSeen.push(K.view(ch.gitStatus.newValue).mode); });
  r = await K.pull(URL0);
  assert.strictEqual(r.ok, false); assert.ok(r.text.includes('인증이 필요합니다'));
  assert.strictEqual(failSeen.lastIndexOf('busy'), 0, `받는 중 다음엔 깜박이지 않는다: ${failSeen.join()}`);
  assert.strictEqual(calls[3].url, `${URL0}/git?fetch=1`, '실패 뒤 다시 확인');
  const v = K.view(store.gitStatus);
  assert.strictEqual(v.mode, 'new'); assert.ok(v.title.startsWith('GitHub 에서 받지 못했습니다 — GitHub 인증이 필요합니다'), v.title);
  // 4) 서버가 답하지 않음
  replies = ['down', 'down'];
  r = await K.pull(URL0);
  assert.strictEqual(r.ok, false); assert.ok(/답하지 않았습니다|연결할 수 없습니다/.test(r.text), r.text);
  assert.strictEqual(K.button({ git: store.gitStatus }), '', '서버가 없으면 단추도 없다');
});
test('확장(패널): bind 는 저장소의 gitStatus 를 state.git 에 넣고 바뀌면 다시 그린다', async () => {
  reset();
  store.gitStatus = { ok: true, behind: 1, ahead: 0, commits: [], overlap: [] };
  const state = {}; let draws = 0;
  K.bind(state, () => draws++);
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(state.git.behind, 1); assert.strictEqual(draws, 1);
  await chrome.storage.local.set({ gitStatus: { ok: true, behind: 0 } });
  assert.strictEqual(state.git.behind, 0); assert.strictEqual(draws, 2);
  await chrome.storage.local.set({ other: 1 });
  assert.strictEqual(draws, 2);
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); n++; console.log('ok  ', name); }
    catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; }
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  console.log(`\n${failed ? `실패 ${failed}건 / ` : ''}통과 ${n}건`);
})();
