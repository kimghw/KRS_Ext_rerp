/* 제목 줄 [서버 실행] 아이콘(lib/render.js helpStartBtn · startHelp)과 브릿지 실행기(native/host.js — Chrome 네이티브 메시징 호스트 com.krs.krx_help) 테스트.
 * Help 서버가 없을 때만 아이콘이 보이고, 누르면 background 'helpStart' 를 부르며, 실행기가 등록돼 있지 않으면(NOHOST) 등록 명령을 복사해 본문 줄에 보인다.
 * 호스트는 포트 고르기(이 PC 주소만)와 ping·모르는 요청만 — 실제로 서버를 띄우는 것은 시험하지 않는다. 실행: node tests/help-start.test.js */
globalThis.self = globalThis;
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const root = path.join(__dirname, '..');
for (const f of ['lib/format.js', 'lib/help-setup.js', 'lib/render.js']) require(path.join(root, f));
const R = KRX_RENDER;
const H = require(path.join(root, 'native', 'host.js'));
let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

test('서버 상태를 모르거나 연결돼 있으면 아이콘이 없다', () => {
  assert.strictEqual(R.helpStartBtn({}), '');
  assert.strictEqual(R.helpStartBtn({ llm: { ok: true } }), '');
});

test('연결 안 됨이면 data-act="help-start" 단추 하나, 띄우는 중이면 돌고 눌리지 않음', () => {
  const h = R.helpStartBtn({ llm: { ok: false } });
  assert.ok(h.includes('data-act="help-start"'));
  assert.strictEqual((h.match(/<button/g) || []).length, 1);
  assert.ok(!h.includes('disabled'));
  const b = R.helpStartBtn({ llm: { ok: false }, helpStart: { busy: true } });
  assert.ok(b.includes('krext-spin') && b.includes('disabled'));
});

test('startHelp: 성공이면 llm 을 바꾸고 안내 줄, 실행기 없음이면 등록 명령을 복사하고 본문 줄에', async () => {
  let reply = null, copied = '';
  globalThis.chrome = { runtime: { sendMessage: async (m) => { assert.strictEqual(m.type, 'helpStart'); return reply; } } };
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { copied = t; } } }, configurable: true });   // Node 21+ 의 navigator 는 읽기 전용 getter
  const state = { llm: { ok: false } };
  let draws = 0;
  reply = { ok: true, started: true, llm: { ok: true, url: 'http://127.0.0.1:8106' } };
  await R.startHelp(state, () => { draws++; });
  assert.ok(state.llm.ok, 'llm 갱신');
  assert.ok(!state.helpStart.err && /백그라운드/.test(state.helpStart.msg));
  assert.ok(draws >= 2, '띄우는 중 · 끝 두 번 그림');
  const cmd = 'powershell -NoProfile -ExecutionPolicy Bypass -File "C:\\x\\native\\install.ps1" -ExtensionId abcdefghijklmnopabcdefghijklmnop';
  reply = { ok: false, code: 'NOHOST', error: '브릿지 실행기가 이 PC 에 등록돼 있지 않습니다', install: cmd, repo: 'C:\\x' };
  const s2 = { llm: { ok: false } };
  await R.startHelp(s2, () => {});
  assert.strictEqual(copied, cmd, '등록 명령 복사');
  assert.ok(s2.helpStart.err && s2.helpStart.install === cmd);
});

test('host.portOf: 이 PC 주소의 포트만, 아니면 8106', () => {
  assert.strictEqual(H.portOf('http://127.0.0.1:8106'), 8106);
  assert.strictEqual(H.portOf('http://localhost:9000/'), 9000);
  assert.strictEqual(H.portOf('http://example.com:9000'), 8106);
  assert.strictEqual(H.portOf(''), 8106);
});

test('host.handle: ping 은 저장소·버전, 모르는 요청은 거절', async () => {
  const p = await H.handle({ cmd: 'ping' });
  assert.ok(p.ok && p.host === 'krx-help');
  assert.strictEqual(path.resolve(p.root), path.resolve(root));
  const u = await H.handle({ cmd: 'nope' });
  assert.ok(!u.ok && u.code === 'UNKNOWN');
});

test('자동 실행 간격(KRX_LLM.autoDue): 처음은 바로, 성공 1분 · 실패 10분 · 실행기 없음 30분 뒤 다시', () => {
  const vm = require('vm');
  const sb = { chrome: {}, console };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'lib/llm.js'), 'utf8') + '\nthis.KRX_LLM = KRX_LLM;', sb);
  const L = sb.KRX_LLM, t = 1e12, m = 60000;
  assert.ok(L.autoDue(null, t) && L.autoDue({}, t));
  assert.ok(!L.autoDue({ at: t, ok: true }, t + 30000) && L.autoDue({ at: t, ok: true }, t + m));
  assert.ok(!L.autoDue({ at: t, ok: false, code: 'EXITED' }, t + 9 * m) && L.autoDue({ at: t, ok: false, code: 'EXITED' }, t + 10 * m));
  assert.ok(!L.autoDue({ at: t, ok: false, code: 'NOHOST' }, t + 29 * m) && L.autoDue({ at: t, ok: false, code: 'NOHOST' }, t + 30 * m));
  assert.ok(!L.autoDue({ at: t, busy: true }, t + 5 * m), '띄우는 중(busy)은 실패 간격으로');
});

test('background: 연결 확인이 ok 가 아니면 · 브라우저 시작 때 자동 실행, 설정 help.autoStart 로 끔', () => {
  const bg = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
  assert.ok(/if \(!st\.ok\) helpAutoStart\('refresh'\)/.test(bg));
  assert.ok(/onStartup\.addListener\([^\n]*helpAutoStart\('startup'\)/.test(bg));
  assert.ok(/hp\.autoStart === false\) return null/.test(bg));
  const S = fs.readFileSync(path.join(root, 'lib/settings.js'), 'utf8');
  assert.ok(/autoStart: true/.test(S));
  assert.ok(fs.readFileSync(path.join(root, 'options/options.html'), 'utf8').includes('id="helpAutoStart"'));
});

test('manifest 에 nativeMessaging 권한, 실행기가 만드는 PC 별 파일은 git 제외', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.ok(m.permissions.includes('nativeMessaging'));
  const gi = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.ok(gi.includes('native/krx-help-host.cmd') && gi.includes('native/com.krs.krx_help.json'));
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); console.log(`ok  ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
  }
  console.log(`\n${queue.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
