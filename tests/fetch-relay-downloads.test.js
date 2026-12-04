/* 증빙 찾아오기 확장 중계(lib/fetch-relay.js) — 내려받기 주인 가리기 테스트 (2026-12-03 검토 P1: 다른 탭에서 받은 파일을 증빙으로 가져가고 원본까지 지우던 것).
 * 가짜 chrome(debugger·downloads·tabs)·가짜 fetch 로 백그라운드 코드를 vm 에 올려, 이 작업 탭(붙인 탭)에서 시작한 내려받기만 cdp.mjs 에 알리고
 * Relay.removeDownload 가 그것만 지우는지 본다.
 * 실행: node tests/fetch-relay-downloads.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function load() {
  const L = { event: [], detach: [], created: [], changed: [] };
  const items = new Map();
  const removed = [], erased = [];
  const posted = [];
  const tabs = [
    { id: 11, url: 'https://other.example/inbox' },             // 사용자의 다른 탭
    { id: 12, url: 'https://shop.example.com/orders' },         // 이 작업이 붙은 탭
    { id: 13, url: 'https://dl.shop.example.com/r', openerTabId: 12 },   // 작업 탭이 연 내려받기 창
  ];
  const chrome = {
    debugger: {
      onEvent: { addListener: (f) => L.event.push(f) },
      onDetach: { addListener: (f) => L.detach.push(f) },
      attach: async () => {}, detach: async () => {}, getTargets: async () => [], sendCommand: async () => ({}),
    },
    downloads: {
      onCreated: { addListener: (f) => L.created.push(f) },
      onChanged: { addListener: (f) => L.changed.push(f) },
      search: async (q) => (items.has(q.id) ? [Object.assign({}, items.get(q.id))] : []),
      removeFile: async (id) => { removed.push(id); },
      erase: async (q) => { erased.push(q.id); },
    },
    tabs: { query: async () => tabs.map((t) => Object.assign({}, t)), get: async (id) => tabs.find((t) => t.id === id) },
    windows: {},
  };
  const fetch = async (url, o) => { if (o && o.body) posted.push(JSON.parse(o.body)); return { status: 200, json: async () => ({ ok: true }) }; };
  const ctx = vm.createContext({ chrome, fetch, URL, AbortController, setTimeout, clearTimeout, console, Promise });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'fetch-relay.js'), 'utf8') + '\nthis.R = KRX_FETCH_RELAY;', ctx);
  const R = ctx.R;
  const events = () => posted.flatMap((b) => b.events || []);
  const create = async (it) => { items.set(it.id, Object.assign({ state: 'in_progress', filename: '' }, it)); for (const f of L.created) await f(Object.assign({}, items.get(it.id))); await sleep(5); };
  const complete = async (id, filename) => { Object.assign(items.get(id), { state: 'complete', filename }); for (const f of L.changed) await f({ id, state: { previous: 'in_progress', current: 'complete' } }); await sleep(5); };
  const pageEvent = async (tabId, url) => { for (const f of L.event) f({ tabId }, 'Page.downloadWillBegin', { url, guid: 'x', frameId: 'F' }); await sleep(5); };
  return { R, items, removed, erased, events, create, complete, pageEvent, flush: () => sleep(120) };
}

(async () => {
  let n = 0, failed = 0;
  const test = async (name, fn) => { n++; try { await fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.stack || e}`); } };

  const setup = async () => {
    const h = load();
    h.R._test.arm('http://127.0.0.1:1', 'job');
    h.R._test.attached.add(12);
    await h.R._test.call('Browser.setDownloadBehavior', { behavior: 'allowAndName' });
    return h;
  };
  const began = (h, id) => h.events().some((e) => e.method === 'Browser.downloadWillBegin' && e.params.guid === String(id));
  const done = (h, id) => h.events().find((e) => e.method === 'Browser.downloadProgress' && e.params.guid === String(id) && e.params.state === 'completed');

  await test('다른 탭에서 받은 파일은 알리지 않고, removeDownload 가 와도 지우지 않음', async () => {
    const h = await setup();
    await h.create({ id: 1, url: 'https://other.example/personal.pdf', referrer: 'https://other.example/inbox' });
    await h.complete(1, 'C:\\Users\\u\\Downloads\\personal.pdf');
    await h.flush();
    assert.ok(!began(h, 1) && !done(h, 1), JSON.stringify(h.events()));
    const r = await h.R._test.call('Relay.removeDownload', { guid: '1' });
    assert.strictEqual(r.removed, false);
    assert.deepStrictEqual(h.removed, []);
    assert.deepStrictEqual(h.erased, []);
  });

  await test('작업 탭 출처(referrer)에서 시작한 내려받기는 알리고, 옮긴 뒤 지움', async () => {
    const h = await setup();
    await h.create({ id: 2, url: 'https://cdn.example.net/r.pdf', referrer: 'https://shop.example.com/orders' });
    await h.complete(2, 'C:\\Users\\u\\Downloads\\r.pdf');
    await h.flush();
    assert.ok(began(h, 2));
    assert.strictEqual(done(h, 2).params.filePath, 'C:\\Users\\u\\Downloads\\r.pdf');
    const r = await h.R._test.call('Relay.removeDownload', { guid: '2' });
    assert.strictEqual(r.removed, true);
    assert.deepStrictEqual(h.removed, [2]);
  });

  await test('blob: 주소·작업 탭이 연 창의 출처도 이 작업 것', async () => {
    const h = await setup();
    await h.create({ id: 3, url: 'blob:https://shop.example.com/0b1c', referrer: '' });
    await h.create({ id: 4, url: 'https://dl.shop.example.com/r/4.pdf', referrer: '' });
    await h.flush();
    assert.ok(began(h, 3) && began(h, 4), JSON.stringify(h.events()));
  });

  await test('출처로 모르는 것은 작업 탭의 Page.downloadWillBegin 주소가 맞으면 (먼저 오든 나중에 오든)', async () => {
    const h = await setup();
    await h.create({ id: 5, url: 'https://files.example.io/x.pdf', referrer: '' });
    await h.flush();
    assert.ok(!began(h, 5));
    h.items.get(5).state = 'complete'; h.items.get(5).filename = 'C:\\d\\x.pdf';   // 주인을 가리는 사이에 끝남
    await h.pageEvent(12, 'https://files.example.io/x.pdf');
    await h.flush();
    assert.ok(began(h, 5) && done(h, 5), JSON.stringify(h.events()));
    await h.pageEvent(12, 'https://files.example.io/y.pdf');
    await h.create({ id: 6, url: 'https://files.example.io/y.pdf', referrer: '' });
    await h.flush();
    assert.ok(began(h, 6));
  });

  await test('붙이지 않은 탭의 Page.downloadWillBegin 으로는 잡지 않음', async () => {
    const h = await setup();
    await h.create({ id: 7, url: 'https://files.example.io/z.pdf', referrer: '' });
    await h.pageEvent(11, 'https://files.example.io/z.pdf');
    await h.flush();
    assert.ok(!began(h, 7));
  });

  await test('지켜보기를 끄면(default) 그 뒤 내려받기는 무시', async () => {
    const h = await setup();
    await h.R._test.call('Browser.setDownloadBehavior', { behavior: 'default' });
    await h.create({ id: 8, url: 'https://shop.example.com/a.pdf', referrer: 'https://shop.example.com/orders' });
    await h.flush();
    assert.ok(!began(h, 8));
    assert.strictEqual((await h.R._test.call('Relay.removeDownload', { guid: '8' })).removed, false);
  });

  console.log(`\n${n - failed}/${n} 통과`);
  process.exit(failed ? 1 : 0);
})();
