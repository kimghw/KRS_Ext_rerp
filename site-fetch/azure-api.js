/* site-fetch — Azure 인보이스를 포털 화면 대신 Azure 청구 API 로 받기 (2026-11-19).
 * 사내망이 portal.azure.com 을 막아도(한국선급 웹 필터 "클라우드인프라" 분류 — 2026-11-19 실측, 작업용 Chrome 에 차단 화면) API 주소 management.azure.com 은 열려 있어
 * 카드 가맹점 이름의 "Microsoft-G<숫자>"(= Azure 인보이스 ID, sites/azure.md)로 그 인보이스 PDF 를 곧바로 받는다. Claude·브라우저를 쓰지 않아 몇 초 · $0.
 *  - 로그인: 이 PC 의 Azure CLI(`az login`, 서버를 띄운 Windows 사용자)의 토큰을 빌림 — az account get-access-token. 토큰은 메모리에서만 쓰고 로그·파일에 남기지 않는다.
 *  - 순서: 청구 계정 목록 → 계정마다 invoices/<G…> → documents 의 Invoice → POST …/download?documentName= (202 면 Location 을 Retry-After 만큼 기다리며 다시) → { url }(SAS) → PDF
 *  - 못 하면(az 없음 · 로그인 만료 · 그 ID 의 인보이스 없음 · 네트워크) null 과 이유를 돌려주고, index.js 는 원래대로 브라우저(포털)로 찾는다.
 * 환경 변수: KRX_FETCH_AZ(az 실행 파일 — 기본 PATH 의 az, Windows 는 az.cmd) · KRX_FETCH_AZURE_API=0 (이 경로를 끔) */
'use strict';
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const ARM = 'https://management.azure.com';
const API = 'api-version=2024-04-01';
const HOWTO = '가맹점 이름의 G<숫자>(인보이스 ID)로 Help 서버가 Azure 청구 API(management.azure.com)에서 인보이스 PDF 를 바로 받습니다 — 이 PC 의 az login 토큰 사용, 브라우저·포털 화면 없음. az 로그인이 없거나 만료면 포털 화면(Cost Management + Billing › 청구서 › 그 ID 행의 다운로드)으로 시도합니다.';   // 확장이 가맹점의 "기억한 찾는 방법"으로 저장 (lib/fetch-sites.js AZURE_HOWTO 와 같은 글)
const HOSTS =/(^|\.)(azure\.com|azure\.net|microsoft\.com|microsoftonline\.com)$/i;

/* 카드 가맹점 이름 → Azure 인보이스 ID ("Ｍｉｃｒｏｓｏｆｔ－Ｇ１９８０８４２５６" 처럼 전각으로 와도) | '' */
function invoiceId(shop) {
  const s = String(shop || '').normalize('NFKC');
  if (!/microsoft|azure|msft/i.test(s)) return '';
  const m = /(?:^|[^A-Za-z0-9])(G\d{6,})(?![0-9])/i.exec(s) || /(G\d{6,})(?![0-9])/i.exec(s);
  return m ? m[1].toUpperCase() : '';
}
/* 이 요청을 API 로 받을 수 있나: Azure(마이크로소프트) 사이트 · 가맹점 이름에 G 번호 · 거래명세서를 원함 · 끄지 않음 */
function applies(input) {
  if (String(process.env.KRX_FETCH_AZURE_API || '') === '0') return '';
  const site = (input && input.site) || {};
  if (!HOSTS.test(String(site.host || ''))) return '';
  if (!(site.docs || []).includes('거래명세서')) return '';
  return invoiceId(input.tx && input.tx.shop);
}

function azBins() {
  if (process.env.KRX_FETCH_AZ) return [process.env.KRX_FETCH_AZ];
  if (process.platform !== 'win32') return ['az'];
  const fixed = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((b) => path.join(b, 'Microsoft SDKs', 'Azure', 'CLI2', 'wbin', 'az.cmd'));
  return fixed.filter((p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }).concat(['az.cmd']);   // 기본 설치 위치가 있으면 그것부터, 없으면 PATH
}
/* az account get-access-token → { token } | { error } */
function getToken(env) {
  const args = `account get-access-token --resource ${ARM}/ --query accessToken -o tsv`;
  const tryBin = (bins, last) => new Promise((resolve) => {
    if (!bins.length) return resolve({ error: last || 'Azure CLI(az)를 찾지 못했습니다' });
    // az 는 Windows 에서 az.cmd(배치 파일)라 셸로 실행한다 — 명령 줄은 고정 글자와 실행 파일 경로뿐(요청에서 온 글자 없음)
    exec(`"${bins[0]}" ${args}`, { env, timeout: 60000, windowsHide: true }, (err, out, errOut) => {
      const tok = String(out || '').trim();
      if (!err && tok) return resolve({ token: tok });
      const msg = String(errOut || (err && err.message) || '');
      if (/AADSTS|az login|expired|interaction|refresh token/i.test(msg)) return resolve({ error: 'Azure CLI 로그인이 없거나 만료됐습니다 — 이 PC 에서 az login 뒤 다시', login: true });
      if (!/ERROR/.test(msg)) return resolve(tryBin(bins.slice(1), 'Azure CLI(az)를 찾지 못했습니다'));   // az 가 돌았으면 "ERROR: …" — 아니면 실행 파일을 못 찾은 것(셸 메시지는 코드 페이지라 글자로 가리지 않음)
      resolve({ error: `Azure CLI 토큰을 받지 못했습니다: ${msg.split(/\r?\n/).find((l) => l.trim()) || (err && err.code) || '알 수 없음'}` });
    });
  });
  return tryBin(azBins());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function arm(token, method, url, ms) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms || 30000);
  try {
    const res = await fetch(url.startsWith('http') ? url : ARM + url, { method, headers: { Authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'Content-Length': '0' } : {}) }, signal: ac.signal });
    let body = null;
    try { body = await res.json(); } catch (e) {}
    return { status: res.status, body, location: res.headers.get('location') || res.headers.get('azure-asyncoperation') || '', retry: Number(res.headers.get('retry-after')) || 0 };
  } finally { clearTimeout(t); }
}
const errOf = (r) => (r && r.body && r.body.error && (r.body.error.message || r.body.error.code)) || `HTTP ${r && r.status}`;

/* 인보이스 하나 찾기: 내가 볼 수 있는 청구 계정마다 invoices/<id> */
async function findInvoice(token, id) {
  const acc = await arm(token, 'GET', `/providers/Microsoft.Billing/billingAccounts?${API}`);
  if (acc.status !== 200) return { error: `청구 계정 목록을 받지 못했습니다 (${errOf(acc)})` };
  const list = (acc.body && acc.body.value) || [];
  if (!list.length) return { error: '이 Azure 계정으로 볼 수 있는 청구 계정이 없습니다' };
  for (const a of list) {
    const r = await arm(token, 'GET', `${a.id}/invoices/${encodeURIComponent(id)}?${API}`);
    if (r.status === 200 && r.body) return { account: a, invoice: r.body };
  }
  return { error: `청구 계정 ${list.length}개에서 인보이스 ${id} 를 찾지 못했습니다` };
}
/* 다운로드 링크(SAS) 받기 — 202 면 Location 을 기다리며 */
async function downloadUrl(token, invoiceResId, docName) {
  let r = await arm(token, 'POST', `${invoiceResId}/download?${API}&documentName=${encodeURIComponent(docName)}`);
  for (let i = 0; r.status === 202 && r.location && i < 12; i++) {
    await sleep(Math.min(Math.max(r.retry, 2), 10) * 1000);
    r = await arm(token, 'GET', r.location);
  }
  const url = r.body && (r.body.url || (r.body.properties && r.body.properties.url));
  return url ? { url } : { error: `인보이스 PDF 링크를 받지 못했습니다 (${errOf(r)})` };
}

/* PDF 내려받기 (SAS 주소 — 인증 헤더 없음). 사내망이 *.blob.core.windows.net 을 회사 인증서로 다시 서명해(TLS 검사 — 2026-11-19 SELF_SIGNED_CERT_IN_CHAIN)
 * Node 기본 인증서 목록만으로는 못 믿으므로, 브라우저·PowerShell 처럼 OS 인증서 저장소(tls.getCACertificates('system'), Node 22.15+/23.5+)도 믿는다. 검증 자체는 그대로 한다 */
function download(url, hops) {
  const https = require('https'), tls = require('tls');
  let ca;
  try { ca = tls.getCACertificates('default').concat(tls.getCACertificates('system')); } catch (e) {}
  return new Promise((resolve, reject) => {
    const req = https.get(url, { ca, timeout: 60000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (hops || 0) < 3) { res.resume(); return resolve(download(new URL(res.headers.location, url).href, (hops || 0) + 1)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => resolve(Buffer.concat(parts)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('시간 초과')));
    req.on('error', reject);
  });
}

const won = (n) => `${Math.round(Number(n) || 0).toLocaleString('en-US')}원`;
const day = (s) => String(s || '').slice(0, 10);

/* job: { dir }, input: prompt.clean 결과, log(k, s) → { patch(finish 에 줄 것) } | { skip: 이유 } */
async function fetchInvoice(job, input, log, env) {
  const id = applies(input);
  if (!id) return { skip: '' };
  log('info', `Azure 청구 API 로 인보이스 ${id} 받기 (포털 화면 없이)`);
  const tk = await getToken(env || process.env);
  if (!tk.token) return { skip: tk.error, login: !!tk.login };
  const found = await findInvoice(tk.token, id);
  if (!found.invoice) return { skip: found.error };
  const inv = found.invoice, p = inv.properties || {};
  const doc = (p.documents || []).find((d) => /invoice/i.test(String(d.kind || ''))) || (p.documents || [])[0];
  if (!doc || !doc.name) return { skip: `인보이스 ${id} 에 받을 문서가 없습니다 (상태 ${p.status || '?'})` };
  const dl = await downloadUrl(tk.token, inv.id, doc.name);
  if (!dl.url) return { skip: dl.error };
  let buf;
  try { buf = await download(dl.url); } catch (e) { return { skip: `인보이스 PDF 를 내려받지 못했습니다 (${(e && e.code) || (e && e.message) || e})` }; }
  if (buf.length < 5 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') return { skip: '받은 파일이 PDF 가 아닙니다' };
  const out = path.join(job.dir, 'out');
  fs.mkdirSync(out, { recursive: true });
  const name = `${id}.pdf`;
  fs.writeFileSync(path.join(out, name), buf);

  const total = p.totalAmount || {}, cur = String(total.currency || ''), amt = Number(total.value) || 0;
  const card = Math.abs(Number(input.tx.amount) || 0);
  const period = p.invoicePeriodStartDate ? `${day(p.invoicePeriodStartDate)} ~ ${day(p.invoicePeriodEndDate)}` : '';
  const diff = cur === 'KRW' && card ? card - amt : 0;
  const amtText = cur === 'KRW' ? won(amt) : `${cur} ${amt}`;
  const facts = [period && `청구 기간 ${period}`, `합계 ${amtText}`, diff ? `카드 금액 ${won(card)}과 ${won(Math.abs(diff))} 차이(해외 결제 환산)` : ''].filter(Boolean).join(' · ');
  const note = `인보이스 ${id} · ${facts}`;
  log('info', `저장: ${name} (${Math.round(buf.length / 1024)}KB) — ${note}`);
  return {
    patch: {
      state: 'done',
      summary: `Azure 청구 API 로 인보이스 ${id} PDF 저장`,
      item: `Microsoft Azure 사용 요금${period ? ` (${period})` : ''}`,
      matched: `인보이스 ID ${id} = 카드 가맹점 이름의 G 번호 · 문서 날짜 ${day(p.invoiceDate)} · ${facts}`,
      howto: HOWTO,
      ref: id,   // 인보이스 ID — 구독 자동 청구가 같은 인보이스를 두 거래에 붙이지 않게 (lib/sub-auto.js checkDoc, 2026-11-27)
      files: [{ name, kind: '거래명세서', base: `Azure_인보이스_${id}.pdf`, mime: 'application/pdf', bytes: buf.length, note, url: '', title: `Microsoft Azure 인보이스 ${id}` }],
      missing: [],
      cost: 0,
    },
  };
}

module.exports = { invoiceId, applies, fetchInvoice };
