// 개인정보 보관함: 주민등록·여권·자동차등록증·건강기록·성적표 등 스캔본과 번호.
//
// 잠금 구조
// - 모든 내용(제목까지)은 보관함 전용 키(AES-GCM 256)로 암호화해 'mydocs' 기록과 blobs(스캔 파일)에 저장.
//   Drive에는 암호문만 올라갑니다.
// - 보관함 키와 인증 앱 비밀값은 계정정보 금고(vault, 로그인 비밀번호로 암호화)에 들어 있습니다.
//   비밀번호를 바꾸면 금고가 함께 다시 암호화하므로 따로 할 일이 없습니다.
// - 열 때마다: 로그인 비밀번호 다시 입력 + 인증 앱 6자리 코드(TOTP). 통과하면 키를 메모리에만 두고,
//   5분 동안 손대지 않거나 화면을 떠나거나 앱이 뒤로 가면 바로 잊습니다.
// - 한계: 앱 안에서 확인하는 2단계 인증이므로, 비밀번호를 알고 코드를 고칠 줄 아는 사람은 2단계를 건너뛸 수 있습니다.
//   비밀번호 없이 내용을 보는 것은 암호화 때문에 불가능합니다.
import * as db from './db.js';
import * as vault from './vault.js';

const te = new TextEncoder(), td = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const K_KEY = 'mydocs.key', K_TOTP = 'mydocs.totp', K_RECOVERY = 'mydocs.recovery';
export const IDLE_MS = 5 * 60 * 1000;

export const events = new EventTarget();
let key = null, idleTimer = null;

export function isOpen() { return !!key; }
export function lock() {
  if (!key) return;
  key = null; clearTimeout(idleTimer);
  events.dispatchEvent(new Event('lock'));
}
export function touch() {
  if (!key) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(lock, IDLE_MS);
}
vault.vaultEvents.addEventListener('change', () => { if (!vault.isOpen()) lock(); });

// ---------- 처음 설정 ----------
export async function isSetUp() {
  if (!vault.isOpen()) return !!(await db.get('secrets', K_TOTP));
  return !!(await vault.getSecret(K_TOTP));
}

async function checkPassword(password) {
  if (!password) throw new Error('비밀번호를 넣어 주세요.');
  if (vault.isOpen()) await vault.confirmPassword(password);
  else await vault.unlock(password);
}

// 1단계: 비밀번호 확인 후 새 인증 앱 비밀값을 만들어 돌려줌 (아직 저장 안 함).
export async function beginSetup(password) {
  await checkPassword(password);
  const raw = crypto.getRandomValues(new Uint8Array(20));
  return base32(raw);
}
// 2단계: 인증 앱에 뜬 코드로 확인 → 저장. 복구 코드 8개를 돌려줌(한 번만 보여 줌).
export async function finishSetup(secret, code) {
  if (!await totpOk(secret, code)) throw new Error('코드가 맞지 않습니다. 인증 앱의 지금 숫자를 넣어 주세요.');
  let k = await vault.getSecret(K_KEY);
  if (!k) {
    const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    k = b64(await crypto.subtle.exportKey('raw', fresh));
    await vault.setSecret(K_KEY, k);
  }
  await vault.setSecret(K_TOTP, secret);
  const codes = Array.from({ length: 8 }, () => {
    const n = crypto.getRandomValues(new Uint32Array(2));
    return (String(n[0] % 100000).padStart(5, '0') + '-' + String(n[1] % 100000).padStart(5, '0'));
  });
  await vault.setSecret(K_RECOVERY, JSON.stringify(await Promise.all(codes.map(sha))));
  await openWith(k);
  return codes;
}

// ---------- 열기 ----------
const FAIL_KEY = 'mydocs.fails';
async function guardFails() {
  const f = await db.kvGet(FAIL_KEY, { n: 0, until: 0 });
  if (f.until > Date.now()) throw new Error(`여러 번 틀려서 잠시 막았습니다. ${Math.ceil((f.until - Date.now()) / 60000)}분 뒤 다시 해 주세요.`);
  return f;
}
async function failed(f) {
  const n = (f.n || 0) + 1;
  await db.kvSet(FAIL_KEY, n >= 5 ? { n: 0, until: Date.now() + 5 * 60000 } : { n, until: 0 });
}

export async function unlock(password, code) {
  const f = await guardFails();
  try { await checkPassword(password); } catch (e) { await failed(f); throw e; }
  const secret = await vault.getSecret(K_TOTP);
  if (!secret) throw new Error('아직 설정하지 않았습니다.');
  const c = String(code || '').replace(/\s/g, '');
  let ok = /^\d{6}$/.test(c) && await totpOk(secret, c);
  if (!ok && /^\d{5}-?\d{5}$/.test(c)) ok = await useRecovery(c);
  if (!ok) { await failed(f); throw new Error('인증 코드가 맞지 않습니다.'); }
  await db.kvSet(FAIL_KEY, { n: 0, until: 0 });
  await openWith(await vault.getSecret(K_KEY));
}
async function openWith(raw) {
  if (!raw) throw new Error('보관함 키가 없습니다. 다른 기기에서 동기화가 끝난 뒤 다시 열어 주세요.');
  key = await crypto.subtle.importKey('raw', unb64(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  touch();
  events.dispatchEvent(new Event('open'));
}
async function useRecovery(code) {
  const list = JSON.parse((await vault.getSecret(K_RECOVERY)) || '[]');
  const hsh = await sha(code.replace(/^(\d{5})-?(\d{5})$/, '$1-$2'));
  const i = list.indexOf(hsh);
  if (i < 0) return false;
  list.splice(i, 1);
  await vault.setSecret(K_RECOVERY, JSON.stringify(list));
  return true;
}
export async function recoveryLeft() { return JSON.parse((await vault.getSecret(K_RECOVERY)) || '[]').length; }

// 인증 앱 바꾸기(열려 있을 때만): 새 비밀값 저장 + 새 복구 코드.
export async function resetAuthenticator(secret, code) {
  if (!key) throw new Error('먼저 보관함을 열어 주세요.');
  return finishSetup(secret, code);
}
export function newSecret() { return base32(crypto.getRandomValues(new Uint8Array(20))); }

// ---------- 암호화 ----------
function need() { if (!key) throw new Error('개인정보가 잠겨 있습니다.'); touch(); }
export async function seal(obj) {
  need();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(ct) };
}
export async function unseal(box) {
  need();
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(td.decode(pt));
}
// 파일: [12바이트 iv][암호문] 한 덩어리.
export async function sealFile(blob) {
  need();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await blob.arrayBuffer());
  return new Blob([iv, ct], { type: 'application/octet-stream' });
}
export async function openFile(blob, type) {
  need();
  const buf = new Uint8Array(await blob.arrayBuffer());
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
  return new Blob([pt], { type: type || 'application/octet-stream' });
}

// ---------- TOTP (RFC 6238, SHA-1, 30초, 6자리) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes) {
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function unbase32(s) {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0; const out = [];
  for (const ch of clean) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export async function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const k = await crypto.subtle.importKey('raw', unbase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new ArrayBuffer(8); const dv = new DataView(msg);
  dv.setUint32(0, Math.floor(step / 2 ** 32)); dv.setUint32(4, step >>> 0);
  const hm = new Uint8Array(await crypto.subtle.sign('HMAC', k, msg));
  const o = hm[19] & 15;
  const n = ((hm[o] & 127) << 24 | hm[o + 1] << 16 | hm[o + 2] << 8 | hm[o + 3]) % 1e6;
  return String(n).padStart(6, '0');
}
async function totpOk(secret, code) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const now = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) if (await totp(secret, now + d) === c) return true;   // 시계가 30초쯤 어긋나도 통과
  return false;
}
export function otpauthUrl(secret) {
  return `otpauth://totp/MY%20AIDE:private?secret=${secret}&issuer=MY%20AIDE&algorithm=SHA1&digits=6&period=30`;
}
async function sha(s) { return b64(await crypto.subtle.digest('SHA-256', te.encode(s))); }
