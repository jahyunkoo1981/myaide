// 농구: 엑셀(대회 정리 파일) → 대회·경기·기사·영상 기록, 그리고 카톡 내보내기 사진·동영상을 대회별로 나누기
// 엑셀은 열 순서가 바뀌어도 되도록 머리글 이름으로 찾는다. 같은 파일을 다시 넣으면 같은 기록을 덮어쓴다(중복 없음).

let jszipP = null;
export function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (!jszipP) jszipP = new Promise((res, rej) => {
    const saved = window.define; window.define = undefined;
    const sc = document.createElement('script');
    sc.src = new URL('../vendor/jszip/jszip.min.js', import.meta.url).href;
    sc.onload = () => { window.define = saved; res(window.JSZip); };
    sc.onerror = () => { window.define = saved; jszipP = null; rej(new Error('엑셀 파일을 열 수 없습니다.')); };
    document.head.append(sc);
  });
  return jszipP;
}

// ---------- .xlsx 읽기 (값 + 하이퍼링크) ----------
const col2n = s => { let n = 0; for (const c of s) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };
const parseXml = s => new DOMParser().parseFromString(s, 'application/xml');
const kids = (el, name) => [...el.getElementsByTagName(name)];

export async function readXlsx(file) {
  const JSZip = await loadJSZip();
  const z = await JSZip.loadAsync(file);
  const txt = async p => { const f = z.file(p); return f ? f.async('string') : null; };
  const wb = parseXml(await txt('xl/workbook.xml') || '');
  const rels = parseXml(await txt('xl/_rels/workbook.xml.rels') || '<x/>');
  const relTarget = {}; kids(rels, 'Relationship').forEach(r => relTarget[r.getAttribute('Id')] = r.getAttribute('Target'));
  const ssXml = await txt('xl/sharedStrings.xml');
  const shared = ssXml ? kids(parseXml(ssXml), 'si').map(si => kids(si, 't').map(t => t.textContent).join('')) : [];
  const out = {};
  for (const s of kids(wb, 'sheet')) {
    const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let path = relTarget[rid] || ''; path = path.startsWith('/') ? path.slice(1) : 'xl/' + path.replace(/^\.\//, '');
    const xml = await txt(path); if (!xml) continue;
    const doc = parseXml(xml);
    const rows = [];
    for (const r of kids(doc, 'row')) {
      const ri = +r.getAttribute('r') - 1; const row = rows[ri] = rows[ri] || [];
      for (const c of kids(r, 'c')) {
        const ref = c.getAttribute('r'); const ci = col2n(ref.replace(/\d+/g, ''));
        const t = c.getAttribute('t'); const v = kids(c, 'v')[0]?.textContent;
        let val = null;
        if (t === 's') val = shared[+v] ?? '';
        else if (t === 'inlineStr') val = kids(c, 't').map(x => x.textContent).join('');
        else if (t === 'str' || t === 'e') val = v ?? '';
        else if (t === 'b') val = v === '1';
        else if (v != null && v !== '') val = Number(v);
        row[ci] = { v: val };
      }
    }
    // 하이퍼링크
    const srels = await txt(path.replace(/worksheets\/(.*)$/, 'worksheets/_rels/$1.rels'));
    const sl = {}; if (srels) kids(parseXml(srels), 'Relationship').forEach(r => sl[r.getAttribute('Id')] = r.getAttribute('Target'));
    for (const hl of kids(doc, 'hyperlink')) {
      const id = hl.getAttribute('r:id') || hl.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const ref = (hl.getAttribute('ref') || '').split(':')[0]; if (!ref || !sl[id]) continue;
      const ri = +ref.replace(/[A-Z]+/g, '') - 1, ci = col2n(ref.replace(/\d+/g, ''));
      rows[ri] = rows[ri] || []; rows[ri][ci] = { ...(rows[ri][ci] || { v: null }), link: sl[id] };
    }
    out[s.getAttribute('name')] = rows;
  }
  return out;
}

// ---------- 표 → 기록 ----------
const pad = n => String(n).padStart(2, '0');
export function cellDate(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number') { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v * 864e5)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  const m = String(v).match(/(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})/); return m ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` : '';
}
const str = c => c == null || c.v == null ? '' : String(c.v).trim();
function table(rows, must) {
  // 머리글 줄 찾기 (must 에 든 이름이 모두 있는 첫 줄)
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const r = rows[i] || []; const names = r.map(str);
    if (must.every(m => names.includes(m))) {
      const idx = {}; names.forEach((n, j) => { if (n) idx[n] = j; });
      const data = rows.slice(i + 1).filter(Boolean).map(rr => ({ get: n => rr[idx[n]], s: n => str(rr[idx[n]]), like: part => rr[idx[Object.keys(idx).find(n => n.includes(part))]] }));
      return data;
    }
  }
  return [];
}
const sheetLike = (sheets, ...names) => { for (const n of names) { const k = Object.keys(sheets).find(s => s.replace(/\s/g, '').includes(n)); if (k) return sheets[k]; } return null; };

// 짧고 안정적인 id (같은 엑셀을 다시 넣으면 같은 id)
export function keyId(prefix, s) {
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); }
  return prefix + (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
const num = s => { const m = String(s ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? +m[0] : ''; };
const STATMAP = [['리바', 'reb'], ['어시', 'ast'], ['스틸', 'stl'], ['블록', 'blk'], ['3점', 'three']];
function parseEtc(s) {
  const o = {};
  for (const part of String(s || '').split(/[·,]/)) for (const [k, key] of STATMAP) { const m = part.match(new RegExp(k + '\\S*\\s*(\\d+)')); if (m && o[key] == null) o[key] = +m[1]; }
  return o;
}
const isVideoUrl = u => /youtu\.?be|youtube\.com|tv\.naver|vimeo/.test(u || '');

export function fromWorkbook(sheets) {
  const tours = [], games = [], articles = [];
  // 대회
  const tRows = table(sheetLike(sheets, '대회정리', '대회') || [], ['시작일', '대회명']);
  for (const r of tRows) {
    const name = r.s('대회명'), start = cellDate(r.get('시작일')?.v); if (!name || !start) continue;
    const costCell = r.like('기준 비용');
    tours.push({
      id: keyId('xt', start + '|' + name), kind: 'tour', src: 'excel', name, start, end: cellDate(r.get('종료일')?.v) || start,
      type: r.s('종류'), venue: r.s('장소(경기장)') || r.s('장소'), region: r.s('지역'), division: r.s('부'), team: r.s('출전 팀명'),
      joined: str(r.like('참가')), result: r.s('성적'), summary: r.s('우리 팀 경기 요약'), fee: r.s('공지된 비용'),
      cost: costCell && costCell.v !== '' && costCell.v != null ? num(costCell.v) : '', memo: r.s('메모'), noticeDate: cellDate(r.get('근거 공지일')?.v)
    });
  }
  // 앞으로 일정
  for (const r of table(sheetLike(sheets, '앞으로') || [], ['시작일', '대회명'])) {
    const name = r.s('대회명'), start = cellDate(r.get('시작일')?.v); if (!name || !start) continue;
    if (tours.some(t => t.start === start)) continue;
    tours.push({ id: keyId('xt', start + '|' + name), kind: 'tour', src: 'excel', name, start, end: cellDate(r.get('종료일')?.v) || start, region: r.s('지역'), division: r.s('부'), memo: r.s('메모') });
  }
  const tourOf = date => { const c = tours.filter(t => t.start <= date && date <= (t.end || t.start)); c.sort((a, b) => (a.end > a.start) - (b.end > b.start)); return c[0] || null; };
  // 경기
  for (const r of table(sheetLike(sheets, '경기일정', '경기') || [], ['날짜', '상대팀'])) {
    const date = cellDate(r.get('날짜')?.v); if (!date) continue;
    const time = (() => { const v = r.get('시간')?.v; if (typeof v === 'number') { const m = Math.round(v * 1440); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); } return str(r.get('시간')); })();
    const round = r.s('단계'), opp = r.s('상대팀'), tname = r.s('대회');
    const score = r.s('점수(우리:상대)') || r.s('점수'); const sm = score.match(/(\d+)\s*[:：]\s*(\d+)/);
    const t = tourOf(date);
    const vc = r.get('영상'); const video = vc ? (vc.link || (/^https?:/.test(str(vc)) ? str(vc) : '')) : '';
    const pts = r.like('득점'); const stats = { ...parseEtc(str(r.like('기타 기록'))) };
    if (pts && pts.v !== '' && pts.v != null) stats.pts = num(pts.v);
    const practice = /연습/.test(round) || /연습|교류전/.test(tname) || (t && /연습/.test(t.type || ''));
    games.push({
      id: keyId('xg', [date, time, opp, round, tname].join('|')), kind: 'game', src: 'excel', type: practice ? '연습' : '대회', date, time, round, opponent: opp,
      tourId: t ? t.id : '', tourName: t ? '' : tname, place: r.s('장소'), region: t ? t.region || '' : '',
      us: sm ? +sm[1] : '', them: sm ? +sm[2] : '', result: !sm ? r.s('결과') : '', memo: r.s('비고'), stats, video, reviewed: true
    });
  }
  // 기사·영상
  for (const r of table(sheetLike(sheets, '기사') || [], ['날짜', '링크'])) {
    const date = cellDate(r.get('날짜')?.v); const lc = r.get('링크'); const raw = (lc && lc.link) || r.s('링크'); if (!raw) continue;
    const parts = raw.split(/\s+\/\s+/); const base = parts[0];
    const urls = parts.map((p, i) => i === 0 || /^https?:/.test(p) ? p : (/youtu\.be\//.test(base) ? 'https://youtu.be/' + p.trim() : p));
    const title = r.s('내용'), memo = r.s('메모'); const t = date ? tourOf(date) : null;
    urls.forEach((u, i) => {
      if (!/^https?:/.test(u)) return;
      const host = (u.match(/^https?:\/\/(?:www\.|m\.)?([^/]+)/) || [])[1] || '';
      articles.push({ id: keyId('xa', u), kind: 'article', src: 'excel', type: isVideoUrl(u) ? '영상' : /인터뷰/.test(title) ? '인터뷰' : '기사', url: u,
        title: title + (urls.length > 1 ? ` (${i + 1}/${urls.length})` : ''), outlet: isVideoUrl(u) ? '유튜브' : host, date, summary: memo, tourId: t ? t.id : '', reviewed: true });
    });
  }
  return { tours, games, articles };
}

// ---------- 카톡 내보내기 사진·동영상: 파일 이름 날짜로 대회 찾기 ----------
export function nameDate(name) {
  const m = String(name || '').match(/(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : '';
}
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// 대회 기간(앞뒤 하루 여유: 전날 대진표, 다음 날 시상 사진) 안이면 그 대회
export function tourForDate(tours, date) {
  if (!date) return null;
  const d = date.slice(0, 10);
  const inside = tours.filter(t => t.start && t.start <= d && d <= (t.end || t.start));
  if (inside.length) return inside.sort((a, b) => (a.end || a.start).localeCompare(b.end || b.start))[0];
  const near = tours.filter(t => t.start && addDays(t.start, -1) <= d && d <= addDays(t.end || t.start, 1));
  return near.sort((a, b) => Math.abs(new Date(a.start) - new Date(d)) - Math.abs(new Date(b.start) - new Date(d)))[0] || null;
}
export const safeFolder = s => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
