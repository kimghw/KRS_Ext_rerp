/* 브릿지 실행기 — Chrome 네이티브 메시징 호스트 com.krs.krx_help (2026-11-27 사용자 "브릿지가 백그라운드에 실행하게 두고, 서버실행 아이콘을 하나 넣어줘").
 * 확장(브라우저)은 이 PC 에 프로그램을 띄울 수 없으므로, 한 번 등록해 둔 이 호스트(native/install.ps1 — HKCU 레지스트리)를 Chrome 이 띄워 주고
 * 확장 백그라운드(background.js 'helpStart' → chrome.runtime.sendNativeMessage)가 보낸 요청 하나를 처리한 뒤 끝난다.
 *  { cmd: 'ping' }               → { ok, host, version }
 *  { cmd: 'start', url? }        → Help 서버(help-server/server.js)가 /health 에 답하면 그대로(already), 아니면 창 없이 떼어 띄우고(출력은 help-server/logs/server.log)
 *                                   /health 가 답할 때까지 기다린다(최대 START_WAIT_MS). url 은 이 PC 주소만(127.0.0.1·localhost) — 포트가 8106 이 아니면 KRX_HELP_PORT 로 넘김.
 *  { cmd: 'restart', url?, force? } → 그 포트의 Help 서버가 한가하면 끄고(/health 의 pid, 옛 서버는 netstat) start 와 같이 다시 띄움 · 작업 중이면 BUSY (설정 페이지 [서버 다시 띄우기])
 * 서버는 이 호스트와 같은 Windows 사용자(= Chrome 을 띄운 사용자)로 돌므로 Claude CLI 로그인을 그대로 쓴다. 띄우는 방법은 server.js restartSelf 와 같다(detached · windowsHide).
 * 메시지 틀: 4바이트 길이(little-endian) + UTF-8 JSON (Chrome 네이티브 메시징). stdout 은 응답 전용 — 로그는 stderr 로. 의존 패키지 없음. */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execFile } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SERVER = path.join(ROOT, 'help-server', 'server.js');
const LOG_DIR = path.join(ROOT, 'help-server', 'logs');
const LOG = path.join(LOG_DIR, 'server.log');
const DEFAULT_PORT = 8106;
const START_WAIT_MS = 15000;

const version = () => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version || ''; } catch (e) { return ''; } };

/** 이 PC 주소의 포트 (아니면 기본 8106) */
function portOf(url) {
  const m = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::(\d+))?\/?$/i.exec(String(url || '').trim());
  const p = m && m[1] ? Number(m[1]) : DEFAULT_PORT;
  return p > 0 && p < 65536 ? p : DEFAULT_PORT;
}

/** GET /health — krx-help 서버면 그 JSON, 아니면 null (연결 안 됨 · 다른 프로그램) */
function health(port, ms = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: ms }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 65536) req.destroy(); });
      res.on('end', () => { try { const j = JSON.parse(body); resolve(j && j.name === 'krx-help' ? j : { other: true, status: res.statusCode }); } catch (e) { resolve({ other: true, status: res.statusCode }); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

/** server.log 끝 몇 줄 (실패 이유를 확장에 보이려고) */
function logTail(fromSize, max = 1200) {
  try {
    const buf = fs.readFileSync(LOG);
    return buf.subarray(Math.max(fromSize, buf.length - max)).toString('utf8').trim();
  } catch (e) { return ''; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start(msg) {
  const port = portOf(msg.url);
  const before = await health(port);
  if (before && !before.other) return { ok: true, already: true, port, health: before };
  if (before && before.other) return { ok: false, code: 'PORT_BUSY', port, error: `포트 ${port} 를 다른 프로그램이 쓰고 있습니다 (Help 서버가 아님) — 그 프로그램을 끄거나 KRX_HELP_PORT 와 설정의 Help 서버 주소를 바꾸세요` };
  if (!fs.existsSync(SERVER)) return { ok: false, code: 'NO_SERVER', error: `서버 파일이 없습니다: ${SERVER}` };
  let out = 'ignore', size = 0;
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); try { size = fs.statSync(LOG).size; } catch (e) {} out = fs.openSync(LOG, 'a'); } catch (e) {}
  const env = Object.assign({}, process.env, { KRX_HELP_STARTED_BY: 'native' });
  if (port !== DEFAULT_PORT) env.KRX_HELP_PORT = String(port);
  let child;
  try {
    child = spawn(process.execPath, [SERVER], { cwd: ROOT, env, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    child.unref();
  } catch (e) { return { ok: false, code: 'SPAWN', error: `서버를 띄우지 못했습니다: ${e.message}` }; }
  let exited = null;
  child.on('exit', (code) => { exited = code; });
  const until = Date.now() + START_WAIT_MS;
  while (Date.now() < until) {
    await sleep(400);
    const h = await health(port);
    if (h && !h.other) return { ok: true, started: true, pid: child.pid, port, health: h };
    if (exited !== null) break;
  }
  const tail = logTail(size);
  return { ok: false, code: exited !== null ? 'EXITED' : 'TIMEOUT', pid: child.pid, port,
    error: exited !== null ? `서버가 바로 끝났습니다 (종료 코드 ${exited})${tail ? ` — ${tail.split(/\r?\n/).slice(-3).join(' / ')}` : ''}` : `서버가 ${START_WAIT_MS / 1000}초 안에 답하지 않았습니다 — help-server/logs/server.log 를 보세요` };
}

/* 이 포트에서 LISTENING 하는 프로세스 id (netstat -ano) — /health 에 pid 가 없는 옛 서버용 */
function pidOnPort(port) {
  return new Promise((resolve) => {
    execFile('netstat', ['-ano', '-p', 'TCP'], { windowsHide: true, timeout: 8000 }, (e, out) => {
      if (e) return resolve(0);
      const re = new RegExp(`^\\s*TCP\\s+(?:127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1?\\]):${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)\\s*$`, 'mi');
      const m = re.exec(String(out || ''));
      resolve(m ? Number(m[1]) : 0);
    });
  });
}

/* { cmd: 'restart', url?, force? } — 설정 페이지 [서버 다시 띄우기] (2026-11-27 사용자 "다시 띄우는 기능도 넣어"): 서버 코드(help-server·site-fetch)를 고친 뒤 반영.
 * 그 포트의 Help 서버(/health 의 name 이 krx-help 인 것만)가 작업 중이면(busy) force 없이는 하지 않고, 한가하면 그 프로세스를 끈 뒤 start 와 같은 길로 다시 띄운다.
 * 떠 있지 않으면 그냥 띄운다. 다른 프로그램이 포트를 쓰면 건드리지 않음 */
async function restart(msg) {
  const port = portOf(msg.url);
  const h = await health(port);
  if (h && h.other) return { ok: false, code: 'PORT_BUSY', port, error: `포트 ${port} 를 다른 프로그램이 쓰고 있습니다 (Help 서버가 아님) — 건드리지 않았습니다` };
  if (h) {
    if ((h.busy || h.fetchBusy) && !msg.force) return { ok: false, code: 'BUSY', port, error: `Help 서버가 작업 중입니다${h.busy ? ` (${h.busy})` : ' (증빙 찾아오기)'} — 끝난 뒤 다시 누르세요` };
    const pid = Number(h.pid) || await pidOnPort(port);
    if (!pid || pid === process.pid) return { ok: false, code: 'NOPID', port, error: `포트 ${port} 의 서버 프로세스를 찾지 못했습니다` };
    try { process.kill(pid); } catch (e) { return { ok: false, code: 'KILL', port, error: `서버를 끄지 못했습니다 (PID ${pid}): ${e.message}` }; }
    const until = Date.now() + 8000;
    while (Date.now() < until && await health(port, 800)) await sleep(300);
    if (await health(port, 800)) return { ok: false, code: 'KILL', port, error: `서버가 꺼지지 않았습니다 (PID ${pid})` };
  }
  const r = await start(msg);
  return Object.assign(r, { restarted: !!h, already: false });
}

async function handle(msg) {
  const cmd = msg && msg.cmd;
  if (cmd === 'ping') return { ok: true, host: 'krx-help', version: version(), node: process.version, root: ROOT };
  if (cmd === 'start') return start(msg || {});
  if (cmd === 'restart') return restart(msg || {});
  return { ok: false, code: 'UNKNOWN', error: `모르는 요청: ${String(cmd)}` };
}

function send(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  return new Promise((resolve) => process.stdout.write(Buffer.concat([head, body]), () => resolve()));
}

/* 요청 하나를 읽어 답하고 끝난다 (sendNativeMessage 는 한 번 묻고 닫힘) */
function main() {
  let acc = Buffer.alloc(0), done = false;
  const finish = async (obj) => { if (done) return; done = true; await send(obj); process.exit(0); };
  process.stdin.on('data', (chunk) => {
    acc = Buffer.concat([acc, chunk]);
    if (acc.length < 4) return;
    const size = acc.readUInt32LE(0);
    if (!size || size > 1024 * 1024) { finish({ ok: false, code: 'FRAME', error: '요청을 읽지 못했습니다' }); return; }
    if (acc.length < size + 4) return;
    let msg;
    try { msg = JSON.parse(acc.subarray(4, size + 4).toString('utf8')); } catch (e) { finish({ ok: false, code: 'INPUT', error: '요청을 읽지 못했습니다' }); return; }
    handle(msg).then(finish, (e) => finish({ ok: false, code: 'HOST', error: String((e && e.message) || e) }));
  });
  process.stdin.on('end', () => { if (!done) process.exit(0); });
}

if (require.main === module) main();
module.exports = { portOf, health, handle, pidOnPort };
