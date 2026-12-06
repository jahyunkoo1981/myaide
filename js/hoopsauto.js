// 농구 자동 정리 (Windows 앱):
//  1) PC 카톡 '대화 내보내기'로 정해 둔 폴더에 새 대화 파일이 생기면 → 새 글만 AI가 정리 → 대회·경기·기사 자동 저장 + 알림
//  2) 앞으로 열릴(확정) 대회는 일정관리 달력에 🏀 일정으로 (네이버 연동 중이면 네이버에도)
//  3) 끝난 경기는 유튜브에서 경기 영상을 찾아 붙임 (Google 로그인에 '유튜브 읽기' 권한을 추가했을 때만)
import * as db from './db.js';
import { native } from './native.js';
import { uid } from './util.js';

const COL = 'hoops';
export const events = new EventTarget();
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
export const norm = s => String(s || '').replace(/\([^)]*\)/g, '').replace(/[\s·:\-_/[\]]+/g, '').toLowerCase();

export async function cfgGet() { return (await db.get('settings', 'hoops')) || {}; }
async function cfgSave(patch) { const { id, updatedAt, ...c } = { ...(await cfgGet()), ...patch }; await db.put('settings', 'hoops', c); return c; }
export async function log(entry) {
  const c = await cfgGet();
  await cfgSave({ autoLog: [{ at: Date.now(), ...entry }, ...(c.autoLog || [])].slice(0, 30) });
  events.dispatchEvent(new CustomEvent('log', { detail: entry }));
}
const notify = text => native.available && native.call('notify', { title: 'MY AIDE 농구', text }).catch(() => {});

// ---------- 1) 카톡 폴더 지켜보기 ----------
let started = false, running = Promise.resolve();
export async function start() {
  if (started || !native.available) return;
  started = true;
  native.on('kakao.file', f => enqueue(f));
  const c = await cfgGet();
  if (c.autoFolder) {
    try { await native.call('kakao.watch', { folder: c.autoFolder }); await scan(); }
    catch (e) { await log({ err: '카톡 폴더를 지켜보지 못했습니다: ' + e.message }); }
  }
  setTimeout(() => calendarSweep().catch(() => {}), 20000);
  setTimeout(() => ytScan().catch(() => {}), 90000);
  setInterval(() => { calendarSweep().catch(() => {}); ytScan().catch(() => {}); }, 6 * 3600 * 1000);
}

export async function setFolder(folder) {
  const c = await cfgSave({ autoFolder: folder || '', autoScanned: 0 });
  await native.call('kakao.watch', { folder: c.autoFolder });
  if (folder) await scan();
}

export async function scan() {
  const c = await cfgGet();
  if (!c.autoFolder) return 0;
  const files = await native.call('kakao.list', { folder: c.autoFolder, since: c.autoScanned || 0 });
  for (const f of files || []) enqueue(f);
  return (files || []).length;
}

function enqueue(f) {
  running = running.then(() => processFile(f)).catch(e => log({ file: f && f.name, err: e.message || String(e) }));
  return running;
}

async function processFile(f) {
  events.dispatchEvent(new CustomEvent('busy', { detail: f.name }));
  try {
    const { text } = await native.call('kakao.read', { path: f.path });
    const K = await import('./kakao.js');
    const parsed = K.parseChat(text);
    if (!parsed.msgs.length) { await log({ file: f.name, msg: '카톡 대화 파일이 아니어서 건너뜀' }); return; }
    let c = await cfgGet();
    const rooms = c.rooms || [];
    const fromName = (f.name.match(/Kakaotalk_Chat_(.+?)(_\d{8}.*)?\.txt$/i) || [])[1] || '';
    const cand = parsed.room || fromName || '';
    let room = rooms.find(r => norm(r) && (norm(cand).includes(norm(r)) || norm(r).includes(norm(cand))));
    if (!room) {
      if (rooms.length) { await log({ file: f.name, msg: `농구 대화방이 아니어서 건너뜀 (${cand || '방 이름 모름'})` }); return; }
      room = cand || '농구 대화방';
      c = await cfgSave({ rooms: [room] });
    }
    const all = await db.all(COL);
    let since = (c.kakaoSeen || {})[room] || 0;
    // 처음 자동 정리: 이미 정리된(엑셀·예전 정리) 마지막 대회 2주 전부터만 읽음
    if (!since) { const last = all.filter(r => r.kind === 'tour' && r.start && r.start <= today()).map(r => r.start).sort().pop(); if (last) since = new Date(addDays(last, -14) + 'T00:00:00').getTime(); }
    const newest = Math.max(since, ...parsed.msgs.map(m => m.ts));
    const AI = await import('./hoopsai.js');
    const tr = AI.transcript(parsed.msgs, since);
    if (!tr.count) {
      await cfgSave({ kakaoSeen: { ...(c.kakaoSeen || {}), [room]: newest }, autoScanned: Math.max(c.autoScanned || 0, f.mtime || 0) });
      await log({ file: f.name, msg: '새 농구 글 없음' });
      return;
    }
    const { chat } = await import('./openai.js');
    const ans = await chat([{ role: 'system', content: AI.prompt(c, today()) }, { role: 'user', content: `대화방: ${room}\n${tr.text}` }], null, { kind: 'chat', outHint: 4000, ask: false });
    const res = AI.parseAnswer(ans);
    const n = await applyResult(res, { room });
    const kk = K.extract(parsed.msgs, { since }).notes;
    if (kk.length) {
      const have = new Set((await db.all(COL)).filter(r => r.kind === 'note').map(z => z.ts + '|' + z.who));
      for (const z of kk) if (!have.has(z.ts + '|' + z.who)) await db.put(COL, uid(), { kind: 'note', ts: z.ts, who: z.who, text: z.text.slice(0, 2000), room });
    }
    c = await cfgGet();
    await cfgSave({ kakaoSeen: { ...(c.kakaoSeen || {}), [room]: newest }, autoScanned: Math.max(c.autoScanned || 0, f.mtime || 0), autoUnread: (c.autoUnread || 0) + n.added });
    const msg = n.added || n.updated ? `카톡 글 ${tr.count}개 정리 · 새로 ${n.added}개 (대회 ${n.tours}·경기 ${n.games}·기사 ${n.articles})${n.updated ? ` · 고침 ${n.updated}개` : ''}` : `카톡 글 ${tr.count}개 정리 · 새 일정 없음`;
    await log({ file: f.name, msg, added: n.added });
    if (n.added || n.updated) notify(msg);
    await calendarSweep().catch(() => {});
  } finally { events.dispatchEvent(new CustomEvent('idle')); }
}

// AI 결과 → 저장. 이미 있는 대회·경기(엑셀·직접 입력 포함)는 빈칸만 채움
export async function applyResult(res, { room = '' } = {}) {
  const all = await db.all(COL);
  const tours = all.filter(r => r.kind === 'tour'), games = all.filter(r => r.kind === 'game'), urls = new Set(all.filter(r => r.kind === 'article').map(a => a.url));
  const overlap = (a, b) => a.start && b.start && a.start <= (b.end || b.start) && b.start <= (a.end || a.start);
  const tok = s => new Set(String(s || '').replace(/\d+|제|회|전국|유소년|농구|대회|배|컵/g, ' ').split(/\s+/).filter(w => w.length >= 2));
  const shareTok = (a, b) => { const x = tok(a); return [...tok(b)].some(w => x.has(w) || [...x].some(y => y.includes(w) || w.includes(y))); };
  const sameTour = t => tours.find(x => (norm(x.name) && norm(t.name) && (norm(x.name).includes(norm(t.name)) || norm(t.name).includes(norm(x.name)))) || (overlap(x, t) && (shareTok(x.name, t.name) || (x.region && x.region === t.region))));
  const fill = (ex, rec) => { const o = { ...ex }; let ch = false; for (const [k, v] of Object.entries(rec)) { if (v === '' || v == null) continue; if (o[k] === '' || o[k] == null) { o[k] = v; ch = true; } } return ch ? o : null; };
  const n = { added: 0, updated: 0, tours: 0, games: 0, articles: 0 };
  const tourId = {};
  for (const t of res.tournaments || []) {
    if (!t.name || !t.start) continue;
    const ex = sameTour(t);
    if (ex) { tourId[t.name] = ex.id; const { id, updatedAt, ...k } = ex; const o = fill(k, t); if (o) { await db.put(COL, ex.id, o); n.updated++; } continue; }
    const id = uid(); const rec = { kind: 'tour', ...t, src: 'kakao', room, reviewed: true, auto: true, autoAt: Date.now() };
    await db.put(COL, id, rec); tours.push({ id, ...rec }); tourId[t.name] = id; n.added++; n.tours++;
  }
  for (const g of res.games || []) {
    if (!g.date) continue;
    const tid = g.tournament ? (tourId[g.tournament] || (sameTour({ name: g.tournament, start: g.date }) || {}).id || '') : ((tours.find(t => t.start <= g.date && g.date <= (t.end || t.start)) || {}).id || '');
    const rec = { kind: 'game', type: g.type, date: g.date, time: g.time, title: g.title, opponent: g.opponent, round: g.round, place: g.place, region: g.region,
      us: g.us, them: g.them, status: g.status, memo: g.memo, tourId: tid, tourName: tid ? '' : g.tournament, src: 'kakao', room, reviewed: true };
    const ex = games.find(x => x.date === g.date && ((norm(x.opponent) && norm(x.opponent) === norm(g.opponent)) || (!g.opponent && !x.opponent && (x.time || '') === (g.time || ''))) && (!x.time || !g.time || x.time === g.time));
    if (ex) {
      const { id, updatedAt, ...k } = ex; let o = fill(k, rec);
      if (g.status === '취소' && ex.status !== '취소') o = { ...(o || k), status: '취소' };
      if (o) { await db.put(COL, ex.id, o); n.updated++; }
      continue;
    }
    const id = uid(); const r2 = { ...rec, stats: {}, auto: true, autoAt: Date.now() };
    await db.put(COL, id, r2); games.push({ id, ...r2 }); n.added++; n.games++;
  }
  for (const a of res.articles || []) {
    if (!a.url || urls.has(a.url)) continue;
    const host = (a.url.match(/^https?:\/\/(?:www\.|m\.|n\.)?([^/]+)/) || [])[1] || '';
    const t = a.date ? tours.find(x => addDays(x.start, -1) <= a.date && a.date <= addDays(x.end || x.start, 3)) : null;
    await db.put(COL, uid(), { kind: 'article', type: a.type || (/youtu/.test(host) ? '영상' : '기사'), url: a.url, title: a.title || host, outlet: /youtu/.test(host) ? '유튜브' : host, date: a.date, tourId: t ? t.id : '', src: 'kakao', reviewed: true, auto: true, autoAt: Date.now() });
    urls.add(a.url); n.added++; n.articles++;
  }
  return n;
}

// ---------- 2) 앞으로 열릴 대회 → 달력 ----------
export async function calendarSweep() {
  const c = await cfgGet();
  const on = c.autoCal !== false;
  const all = await db.all(COL);
  const tours = all.filter(r => r.kind === 'tour'), games = all.filter(r => r.kind === 'game');
  const sched = (await db.all('schedule')).filter(s => String(s.id).startsWith('hoopsT-'));
  const want = new Map();
  if (on) for (const t of tours) {
    if (!t.start || (t.end || t.start) < today()) continue;
    const gs = games.filter(g => g.tourId === t.id);
    if (t.joined === 'X' || /취소|불참/.test(t.result || '') || (gs.length && gs.every(g => g.status === '취소'))) continue;
    const days = []; for (let d = t.start, i = 0; d <= (t.end || t.start) && i < 7; d = addDays(d, 1), i++) days.push(d);
    days.forEach((d, i) => want.set(`hoopsT-${t.id}-${i}`, { title: '🏀 ' + t.name + (days.length > 1 ? ` (${i + 1}일차)` : ''), type: 'other', calendar: 'solar', date: d, time: '', yearly: false, remind: '1', leap: false,
      memo: [t.venue, t.region, t.division, t.memo].filter(Boolean).join(' · '), hoops: t.id }));
  }
  let ch = 0;
  for (const s of sched) if (!want.has(s.id)) { await db.remove('schedule', s.id).catch(() => {}); ch++; }
  for (const [id, rec] of want) {
    const ex = sched.find(s => s.id === id);
    if (ex && ex.title === rec.title && ex.date === rec.date && (ex.memo || '') === rec.memo) continue;
    await db.put('schedule', id, rec); ch++;
  }
  return ch;
}

// ---------- 3) 유튜브에서 경기 영상 찾기 ----------
const TEAMKEY = c => [...new Set([...(String(c.team || '').split(/\s+/)), '아산우리', '우리은행', '레드부스터스'].map(norm).filter(w => w.length >= 2))];
const shortTour = s => String(s || '').replace(/\(.*?\)/g, ' ').replace(/20\d{2}|제\s*\d+\s*회|전국|유소년|농구대회|농구|대회|NH농협은행|자연치유도시/g, ' ').replace(/\s+/g, ' ').trim();
export async function ytToken(interactive = false) {
  if (!native.available) throw new Error('유튜브 영상 찾기는 Windows 앱에서 합니다.');
  let r = await native.call('auth.youtube');
  if (!r.granted && interactive) { await native.call('auth.reconsent', { scope: 'youtube' }); r = await native.call('auth.youtube'); }
  if (!r.granted) return null;
  return r.token;
}
export async function ytSearch(q, token, { after, before } = {}) {
  const u = new URL('https://www.googleapis.com/youtube/v3/search');
  Object.entries({ part: 'snippet', type: 'video', maxResults: '15', q, regionCode: 'KR', relevanceLanguage: 'ko', ...(after ? { publishedAfter: after } : {}), ...(before ? { publishedBefore: before } : {}) }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    const reason = j.error?.errors?.[0]?.reason || j.error?.status || r.status;
    const e = new Error(reason === 'accessNotConfigured' || /SERVICE_DISABLED|has not been used/.test(JSON.stringify(j)) ? 'Google Cloud에서 YouTube Data API v3를 ‘사용’으로 바꿔 주세요.'
      : reason === 'insufficientPermissions' || r.status === 401 ? '유튜브 권한이 없습니다. ‘유튜브 권한 추가’를 눌러 주세요.' : reason === 'quotaExceeded' ? '오늘 유튜브 검색 한도를 다 썼습니다. 내일 다시 찾습니다.' : '유튜브 검색 실패: ' + reason);
    e.code = reason; throw e;
  }
  return ((await r.json()).items || []).map(it => ({ id: it.id.videoId, url: 'https://youtu.be/' + it.id.videoId, title: decode(it.snippet.title), channel: it.snippet.channelTitle, at: it.snippet.publishedAt, live: it.snippet.liveBroadcastContent }));
}
const decode = s => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };

// 경기 영상 고르기: 제목에 상대팀과 우리 팀이 같이 있는 것
export function pickGameVideo(items, g, c) {
  const opp = norm(g.opponent).replace(/^(u-?\d+)/, '');
  if (opp.length < 2) return null;
  const keys = TEAMKEY(c);
  const hit = items.filter(v => { const t = norm(v.title); return t.includes(opp) && keys.some(k => t.includes(k)); });
  hit.sort((a, b) => (/u-?1?\d|부\]/i.test(b.title) - /u-?1?\d|부\]/i.test(a.title)));
  return hit[0] || null;
}
// 하루 전체 중계: 대회 이름 + 날짜(11.14 / 1일차 등)가 제목에 있는 것
export function pickStreams(items, t, date) {
  const d = new Date(date + 'T00:00:00'); const day = Math.round((d - new Date(t.start + 'T00:00:00')) / 864e5) + 1;
  const pats = [`${d.getMonth() + 1}.${d.getDate()}`, `${pad(d.getMonth() + 1)}.${pad(d.getDate())}`, `${d.getMonth() + 1}/${d.getDate()}`, `${day}일차`, `day ${day}`, `day${day}`, `${d.getMonth() + 1}월 ${d.getDate()}일`];
  const words = shortTour(t.name).split(' ').filter(w => w.length >= 2);
  return items.filter(v => { const tl = v.title.toLowerCase(); return words.some(w => tl.includes(w.toLowerCase())) && pats.some(p => tl.includes(p.toLowerCase())) && /중계|day|일차|코트|체육관|live|라이브/i.test(v.title); });
}

let ytBusy = false;
export async function ytScan({ interactive = false, force = false } = {}) {
  if (ytBusy) return { found: 0, tried: 0 };
  const c = await cfgGet();
  if (!c.ytAuto && !force) return { found: 0, tried: 0 };
  ytBusy = true;
  try {
    const token = await ytToken(interactive);
    if (!token) { await cfgSave({ ytNeed: true }); return { found: 0, tried: 0, need: true }; }
    if (c.ytNeed) await cfgSave({ ytNeed: false });
    const all = await db.all(COL);
    const tours = all.filter(r => r.kind === 'tour');
    const urls = new Set(all.filter(r => r.kind === 'article').map(a => a.url));
    const t0 = addDays(today(), -21), t1 = addDays(today(), -1);
    const todo = all.filter(g => g.kind === 'game' && g.date >= t0 && g.date <= t1 && !g.video && g.status !== '취소' && (force || g.ytTried !== today())).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
    let found = 0, streams = 0;
    const searched = new Map();
    for (const g of todo) {
      const t = tours.find(x => x.id === g.tourId);
      const after = addDays(g.date, -1) + 'T00:00:00Z', before = addDays(g.date, 14) + 'T00:00:00Z';
      const q = [shortTour(t ? t.name : g.tourName), c.team || '아산 우리은행', g.opponent].filter(Boolean).join(' ');
      let items;
      try { items = searched.get(q) || await ytSearch(q, token, { after, before }); searched.set(q, items); }
      catch (e) { await log({ err: e.message }); if (/권한|API|한도/.test(e.message)) { if (/권한/.test(e.message)) await cfgSave({ ytNeed: true }); break; } continue; }
      const v = pickGameVideo(items, g, c);
      const { id, updatedAt, ...k } = g;
      if (v) { await db.put(COL, g.id, { ...k, video: v.url, videoTitle: v.title, videoAuto: true, ytTried: today() }); found++; continue; }
      // 경기 영상이 없으면 그날 전체 중계라도
      if (t) {
        const sq = shortTour(t.name) + ' 중계';
        let si = searched.get(sq);
        if (!si) { try { si = await ytSearch(sq, token, { after, before }); searched.set(sq, si); } catch { si = []; } }
        for (const s of pickStreams(si, t, g.date)) {
          if (urls.has(s.url)) continue;
          await db.put(COL, uid(), { kind: 'article', type: '영상', url: s.url, title: s.title + ' (전체 중계)', outlet: '유튜브 · ' + s.channel, date: g.date, tourId: t.id, src: 'youtube', auto: true, autoAt: Date.now(), reviewed: true });
          urls.add(s.url); streams++;
        }
      }
      await db.put(COL, g.id, { ...k, ytTried: today() });
    }
    if (found || streams) {
      const msg = `유튜브에서 경기 영상 ${found}개${streams ? `, 전체 중계 ${streams}개` : ''}를 찾아 붙였습니다`;
      await log({ msg }); notify(msg);
      const cc = await cfgGet(); await cfgSave({ autoUnread: (cc.autoUnread || 0) + found + streams });
    }
    return { found, streams, tried: todo.length };
  } finally { ytBusy = false; }
}
