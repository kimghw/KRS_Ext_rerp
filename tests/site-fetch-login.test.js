/* 증빙 찾아오기 — 등록한 아이디·비밀번호를 가맹점 로그인 출처에만 넣기(site-fetch/cdp.mjs login · loginAllowed, prompt.js loginHosts, 2026-12-03 보안 검토
 * "저장된 가맹점 비밀번호를 다른 사이트에 입력할 수 있습니다") 테스트.
 * 순수 함수(허용 판단·등록 도메인·허용 호스트 목록)와, 중계 임시 서버 + 가짜 확장으로 작업 폴더의 cdp.mjs login 을 실제로 돌려
 * 다른 사이트·메일함 칸에서는 Input.insertText 가 나가지 않고 가맹점(하위 도메인 포함) 칸에서만 나가는지를 본다.
 * 실행: node tests/site-fetch-login.test.js */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const sf = require('../site-fetch/index.js');
const P = require('../site-fetch/prompt');

const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((ok, no) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => { try { ok(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch (e) { no(e); } }); });

(async () => {
  let n = 0, failed = 0;
  const test = async (name, fn) => { n++; try { await fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.stack || e}`); } };
  const cdp = await import(pathToFileURL(path.join(__dirname, '..', 'site-fetch', 'cdp.mjs')).href);
  const sec = { hosts: ['merchant.example'], site: 'https://www.merchant.example/' };

  await test('허용: 가맹점 도메인과 그 하위 도메인(https)', () => {
    assert.ok(cdp.loginAllowed('https://merchant.example', sec).ok);
    assert.ok(cdp.loginAllowed('https://login.merchant.example', sec).ok);
    assert.ok(cdp.loginAllowed('https://www.merchant.example', sec).ok);
  });
  await test('거절: 다른 사이트 · 이름만 비슷한 도메인 · http · 알 수 없는 출처', () => {
    for (const o of ['https://unrelated.example', 'https://evilmerchant.example', 'https://merchant.example.evil.com', 'http://merchant.example', 'null', '', 'about:blank']) {
      assert.ok(!cdp.loginAllowed(o, sec).ok, o);
    }
    assert.ok(/로그인 주소/.test(cdp.loginAllowed('https://unrelated.example', sec).why));
  });
  await test('거절: 메일함(Gmail·Outlook)은 허용 도메인 안이어도', () => {
    const g = { hosts: ['google.com', 'live.com', 'office.com'], site: 'https://admin.google.com/' };
    for (const o of ['https://mail.google.com', 'https://outlook.live.com', 'https://outlook.office.com']) {
      const r = cdp.loginAllowed(o, g);
      assert.ok(!r.ok && /메일함/.test(r.why), o);
    }
    assert.ok(cdp.loginAllowed('https://accounts.google.com', g).ok, '구글 로그인 화면은 됨');
  });
  await test('http 가맹점이면 http 도 · hosts 가 없으면 가맹점 주소의 호스트만', () => {
    assert.ok(cdp.loginAllowed('http://old.shop.co.kr', { hosts: ['shop.co.kr'], site: 'http://old.shop.co.kr/' }).ok);
    assert.ok(cdp.loginAllowed('https://shop.example.com', {}, 'https://www.shop.example.com/').ok);
    assert.ok(!cdp.loginAllowed('https://other.example.com', {}, 'https://www.shop.example.com/').ok);
  });
  await test('등록 도메인 · 허용 호스트 목록(사이트 안내 hosts: 줄 포함)', () => {
    assert.strictEqual(P.baseDomain('www.inflearn.com'), 'inflearn.com');
    assert.strictEqual(P.baseDomain('my.shop.co.kr'), 'shop.co.kr');
    assert.strictEqual(P.baseDomain('a.b.example.com.au'), 'example.com.au');
    assert.strictEqual(P.baseDomain('claude.ai'), 'claude.ai');
    const az = P.loginHosts(P.clean({ site: { url: 'https://portal.azure.com/#billing' } }));
    assert.ok(az.includes('azure.com') && az.includes('microsoftonline.com'), az.join(','));
    assert.deepStrictEqual(P.loginHosts(P.clean({ site: { url: 'https://www.merchant.example/' } })), ['merchant.example']);
  });

  // ---- cdp.mjs login 을 실제로 (중계 + 가짜 확장) ----
  const srv = http.createServer((req, res) => sf.route(req, res, new URL(req.url, 'http://127.0.0.1'), { readBody, send }).catch((e) => send(res, 500, { ok: false, error: e.message })));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${srv.address().port}`;
  const id = 'login-test';
  const job = { id, state: 'running', lines: [], relay: sf._test.newRelay(BASE) };
  sf._test.jobs.set(id, job);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krx-login-test-'));
  fs.copyFileSync(path.join(__dirname, '..', 'site-fetch', 'cdp.mjs'), path.join(dir, 'cdp.mjs'));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ relay: { url: BASE, id, token: job.relay.token }, external: true, hidden: false, reuse: true, site: 'https://www.merchant.example/', tabs: ['T12'], cur: 'T12' }));
  const secretFile = path.join(os.tmpdir(), `krx-login-test-${process.pid}.secret.json`);
  const PW = 's3cret-PW!';
  fs.writeFileSync(secretFile, JSON.stringify({ id: 'me@corp', pw: PW, hosts: ['merchant.example'], site: 'https://www.merchant.example/' }));

  // 칸 번호 → 그 칸이 있는 문서의 출처·종류
  const FIELDS = {
    1: { origin: 'https://unrelated.example', type: 'text' }, 2: { origin: 'https://unrelated.example', type: 'password' },
    3: { origin: 'https://login.merchant.example', type: 'email' }, 4: { origin: 'https://login.merchant.example', type: 'password' },
    5: { origin: 'https://mail.google.com', type: 'password' }, 6: { origin: 'https://login.merchant.example', type: 'text' },
  };
  const inserted = [];
  let ended = false;
  const answer = (c) => {
    switch (c.method) {
      case 'Target.getTargets': return { targetInfos: [{ targetId: 'T12', type: 'page', url: 'https://www.merchant.example/login', title: '로그인' }] };
      case 'Target.attachToTarget': return { sessionId: 'S12' };
      case 'Input.insertText': inserted.push(c.params.text); return {};
      case 'Runtime.evaluate': {
        const e = String(c.params.expression || '');
        const m = /"ref":"(\d+)","op":"(\w+)"/.exec(e);
        if (m) { const f = FIELDS[m[1]]; if (!f) return { result: { value: { ok: false } } }; return { result: { value: m[2] === 'focus' ? { ok: true, tag: 'input', type: f.type, origin: f.origin } : { ok: true, value: inserted[inserted.length - 1] || '' } } }; }
        return { result: { value: { rs: 'complete', u: 'https://www.merchant.example/login', t: '로그인' } } };
      }
      default: return {};
    }
  };
  const ext = (async () => {
    while (!ended) {
      const r = await (await fetch(`${BASE}/fetch/relay/next?id=${id}`)).json();
      if (r.end) { ended = true; break; }
      for (const c of r.calls) await fetch(`${BASE}/fetch/relay/result`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, results: [{ n: c.n, result: answer(c) }], events: [] }) });
    }
  })();
  const env = Object.assign({}, process.env, { KRX_FETCH_SECRET: secretFile });
  const run = (...a) => new Promise((ok) => execFile(process.execPath, ['cdp.mjs', ...a], { cwd: dir, env, timeout: 30000 }, (err, so) => ok({ code: err ? err.code || 1 : 0, out: String(so || '').trim() })));

  await test('다른 사이트(unrelated.example)의 로그인 칸: 아이디·비밀번호 모두 넣지 않음', async () => {
    inserted.length = 0;
    const r = await run('login', '1', '2');
    assert.notStrictEqual(r.code, 0, r.out);
    assert.ok(/\[1\] 에 넣지 않았습니다 — unrelated\.example 는 이 가맹점의 로그인 주소/.test(r.out), r.out);
    assert.deepStrictEqual(inserted, []);
    const r2 = await run('login', '-', '2');
    assert.notStrictEqual(r2.code, 0, r2.out);
    assert.deepStrictEqual(inserted, [], '비밀번호도 나가지 않음');
    assert.ok(!r.out.includes(PW) && !r2.out.includes(PW));
  });
  await test('메일함(mail.google.com)의 비밀번호 칸: 넣지 않음', async () => {
    inserted.length = 0;
    const r = await run('login', '-', '5');
    assert.notStrictEqual(r.code, 0, r.out);
    assert.ok(/메일함/.test(r.out), r.out);
    assert.deepStrictEqual(inserted, []);
  });
  await test('가맹점 로그인 칸(하위 도메인)이면 넣음, type=password 검사는 그대로', async () => {
    inserted.length = 0;
    const r = await run('login', '3', '4');
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(inserted, ['me@corp', PW]);
    assert.ok(!r.out.includes(PW), r.out);
    inserted.length = 0;
    const r2 = await run('login', '-', '6');
    assert.ok(r2.code !== 0 && /type=password/.test(r2.out), r2.out);
    assert.deepStrictEqual(inserted, []);
  });

  job.state = 'done';
  sf._test.closeRelay(job.relay);
  await Promise.race([ext, new Promise((r) => setTimeout(r, 3000))]);
  srv.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); fs.unlinkSync(secretFile); } catch (e) {}
  console.log(`\n${n - failed}/${n} 통과`);
  process.exit(failed ? 1 : 0);
})();
