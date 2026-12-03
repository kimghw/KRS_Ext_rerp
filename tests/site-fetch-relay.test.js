/* 증빙 찾아오기 — 확장 중계(디버그 포트 없이, 2026-12-02 사용자 "cdp 쓰지 말고") 테스트.
 * site-fetch/index.js 의 /fetch/relay/* (call · events · next · result) 를 임시 서버로 띄우고, 확장 자리에는 가짜 실행기(node — Target.*·Page.*·Runtime.evaluate 에 그럴듯하게 답함)를 두고
 * 작업 폴더의 cdp.mjs 를 실제로 돌려 열기·탭 목록·이벤트(확인창)·token 검사·끝(end) 뒤 실행기 종료를 본다. 실 브라우저의 chrome.debugger 는 손으로 시험(README).
 * 실행: node tests/site-fetch-relay.test.js */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFile } = require('child_process');
const sf = require('../site-fetch/index.js');

const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((ok, no) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => { try { ok(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch (e) { no(e); } }); });

(async () => {
  let n = 0, failed = 0;
  const test = async (name, fn) => { n++; try { await fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.stack || e}`); } };
  const srv = http.createServer((req, res) => sf.route(req, res, new URL(req.url, 'http://127.0.0.1'), { readBody, send }).catch((e) => send(res, 500, { ok: false, error: e.message })));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${srv.address().port}`;
  const id = 'relay-test';
  const job = { id, state: 'running', lines: [], relay: sf._test.newRelay(BASE) };
  sf._test.jobs.set(id, job);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krx-relay-test-'));
  fs.copyFileSync(path.join(__dirname, '..', 'site-fetch', 'cdp.mjs'), path.join(dir, 'cdp.mjs'));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ relay: { url: BASE, id, token: job.relay.token }, external: true, hidden: false, reuse: true, site: 'https://shop.example.com/', tabs: [], cur: '' }));

  // 가짜 확장: 탭 두 개(사용자의 다른 사이트 탭 + 같은 사이트 탭)가 열려 있는 브라우저
  const tabs = [{ id: 11, url: 'https://news.example.org/', title: '뉴스' }, { id: 12, url: 'https://shop.example.com/orders', title: '주문 내역' }];
  const seen = [];
  let ended = false, wantDialog = false;
  const answer = (c) => {
    seen.push(c.method + (c.sessionId ? '@' + c.sessionId : ''));
    switch (c.method) {
      case 'Target.getTargets': return { targetInfos: tabs.map((t) => ({ targetId: `T${t.id}`, type: 'page', url: t.url, title: t.title })) };
      case 'Target.createTarget': { const t = { id: 20 + tabs.length, url: c.params.url, title: '' }; tabs.push(t); return { targetId: `T${t.id}` }; }
      case 'Target.attachToTarget': return { sessionId: c.params.targetId.replace('T', 'S') };
      case 'Target.activateTarget': return {};
      case 'Runtime.evaluate': { const t = tabs.find((x) => `S${x.id}` === c.sessionId) || {}; return { result: { value: { rs: 'complete', u: t.url, t: t.title } } }; }
      default: return {};
    }
  };
  const ext = (async () => {
    while (!ended) {
      const r = await (await fetch(`${BASE}/fetch/relay/next?id=${id}`)).json();
      if (r.end) { ended = true; break; }
      for (const c of r.calls) {
        const events = [];
        if (c.method === 'Page.enable' && wantDialog) { wantDialog = false; events.push({ method: 'Page.javascriptDialogOpening', params: { type: 'alert', message: '환영합니다' }, sessionId: c.sessionId }); }
        await fetch(`${BASE}/fetch/relay/result`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, results: [{ n: c.n, result: answer(c) }], events }) });
      }
    }
  })();
  const run = (...a) => new Promise((ok) => execFile(process.execPath, ['cdp.mjs', ...a], { cwd: dir, timeout: 30000 }, (err, so) => ok({ code: err ? err.code || 1 : 0, out: String(so || '').trim() })));

  await test('open: 같은 사이트 탭이 열려 있으면 그 탭을 빌려 씀 (중계로 Target.getTargets → attach)', async () => {
    const r = await run('open', 'https://shop.example.com/');
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(/^열림\(열려 있던 탭 사용\): https:\/\/shop\.example\.com\/orders/.test(r.out), r.out);
    const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    assert.deepStrictEqual(st.borrowed, { id: 'T12', url: 'https://shop.example.com/orders' });
    assert.ok(seen.includes('Target.attachToTarget') && seen.includes('Page.enable@S12'), seen.join(','));
  });
  await test('확장이 보낸 이벤트(확인창)가 cdp.mjs 에 닿음', async () => {
    wantDialog = true;
    const r = await run('wait', '1');
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(/창: alert: 환영합니다/.test(r.out), r.out);
  });
  await test('다른 사이트는 새 탭을 열고 그 탭은 end 에서 닫고, 빌린 탭은 닫지 않음', async () => {
    const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    st.tabs.push('T11'); fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(st));   // (옮긴 탭이 있는 것처럼)
    seen.length = 0;
    const r = await run('end');
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(seen.includes('Target.closeTarget') && !seen.some((s) => s === 'Target.closeTarget' && false));
    assert.ok(/탭 1개를 닫음/.test(r.out), r.out);
  });
  await test('token 이 틀리면 거절 (403)', async () => {
    const r = await fetch(`${BASE}/fetch/relay/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, token: 'x', method: 'Target.getTargets' }) });
    assert.strictEqual(r.status, 403);
  });
  await test('작업이 끝나면(closeRelay) 확장 쪽 next 가 end 를 받고 남은 call 은 실패로 끝남', async () => {
    job.state = 'done';
    sf._test.closeRelay(job.relay);
    await Promise.race([ext, new Promise((_, no) => setTimeout(() => no(new Error('실행기가 끝나지 않음')), 5000))]);
    assert.ok(ended);
    const r = await (await fetch(`${BASE}/fetch/relay/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, token: job.relay.token, method: 'Target.getTargets' }) })).json();
    assert.strictEqual(r.ok, false);
  });

  srv.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  console.log(`\n${n - failed}/${n} 통과`);
  process.exit(failed ? 1 : 0);
})();
