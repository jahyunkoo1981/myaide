// 농구: 아이 농구 일정·경기 결과·대회·대진표·기록지·사진·영상·기사, 카톡 대화방에서 일정 가져오기
import { h, uid, today, parseYmd, ymd, WEEK, pad2, dialog, confirmBox, toast, shrinkImage } from '../util.js';
import * as db from '../db.js';
import * as HX from '../hoopsimport.js';
import { native } from '../native.js';

const COL = 'hoops';
const KINDS = ['경기', '대회', '연습', '기타'];
const STATS = [['pts', '득점'], ['reb', '리바운드'], ['ast', '어시스트'], ['stl', '스틸'], ['blk', '블록'], ['three', '3점슛']];
const TABS = [['home', '요약'], ['games', '일정·경기'], ['tours', '대회'], ['stats', '기록'], ['docs', '대진표·기록지'], ['media', '사진·영상'], ['news', '기사'], ['kakao', '카톡 가져오기']];
const THEME = '농구';
const dayDiff = s => Math.round((parseYmd(s) - parseYmd(today())) / 864e5);
const dday = s => { const n = dayDiff(s); return n === 0 ? '오늘' : n > 0 ? `D-${n}` : `${-n}일 전`; };
const fmtDate = s => { const d = parseYmd(s); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`; };
const mapUrl = q => 'https://map.naver.com/p/search/' + encodeURIComponent(q);
const hasScore = g => g.us != null && g.them != null && g.us !== '' && g.them !== '';
const resultOf = g => hasScore(g) ? (+g.us > +g.them ? '승' : +g.us < +g.them ? '패' : '무') : (/^(승|패|무)/.test(g.result || '') ? g.result.slice(0, 1) : '');
const scoreTxt = g => hasScore(g) ? `${g.us}:${g.them}` : '';
const won = n => (+n || 0).toLocaleString('ko-KR') + '원';
const man = n => { n = +n || 0; return n >= 10000 ? (Math.round(n / 1000) / 10).toLocaleString('ko-KR') + '만원' : won(n); };
const openUrl = (e, u) => { e.stopPropagation(); e.preventDefault(); window.open(u, '_blank', 'noopener'); };
// 사진·동영상 올리기 진행 상태 (화면을 옮겨도 계속 올림)
const UP = { total: 0, done: 0, skipped: 0, failed: 0, bytes: 0, sent: 0, running: false, el: null, errors: [] };

export async function mount(root, ctx) {
  let tab = (ctx.param && TABS.some(t => t[0] === ctx.param)) ? ctx.param : 'home';
  let all = [], cfg = {};
  const load = async () => {
    all = await db.all(COL);
    cfg = (await db.get('settings', 'hoops')) || {};
  };
  const games = () => all.filter(r => r.kind === 'game').sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const tours = () => all.filter(r => r.kind === 'tour').sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  const docs = () => all.filter(r => r.kind === 'doc').sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const news = () => all.filter(r => r.kind === 'article').sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const notes = () => all.filter(r => r.kind === 'note').sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const tourName = id => (all.find(r => r.id === id) || {}).name || '';
  const saveCfg = async patch => { cfg = { ...cfg, ...patch }; const { id, updatedAt, ...c } = cfg; await db.put('settings', 'hoops', c); };

  const head = h('div', { class: 'hp-head' });
  const tabsBar = h('div', { class: 'hp-tabs', role: 'tablist' });
  const body = h('div', { class: 'hp-body' });
  const fab = h('button', { class: 'hp-fab', 'aria-label': '추가', onclick: () => addForTab() }, '+');
  root.append(h('div', { class: 'hp' }, head, tabsBar, body, fab));

  // ---------- 머리: 팀 카드 ----------
  const drawHead = () => {
    const who = [cfg.child, cfg.number ? `#${cfg.number}` : '', cfg.position].filter(Boolean).join(' ');
    head.replaceChildren(
      h('div', { class: 'hp-ball', 'aria-hidden': 'true' }),
      h('div', { class: 'hp-team' },
        h('div', { class: 'hp-team-name' }, cfg.team || '우리 팀'),
        h('div', { class: 'hp-team-sub' }, [who, cfg.division, cfg.region].filter(Boolean).join(' · ') || '팀·아이 정보를 넣어 주세요')),
      h('button', { class: 'btn small ghost hp-edit', onclick: editTeam }, '팀 정보'));
  };
  async function editTeam() {
    const f = {};
    const fld = (k, label, ph) => (f[k] = h('input', { type: 'text', value: cfg[k] || '', placeholder: ph || '' }), h('label', { class: 'field' }, label, f[k]));
    const ok = await dialog({ title: '팀·아이 정보', body: [
      fld('child', '아이 이름', '예: 구OO'), fld('team', '팀 이름', '예: 아산우리은행 U10'),
      h('div', { class: 'hp-row2' }, fld('number', '등번호', '예: 7'), fld('position', '포지션', '예: 가드')),
      h('div', { class: 'hp-row2' }, fld('division', '부/연령', '예: U10'), fld('region', '지역', '예: 아산')),
      fld('season', '시즌(연도)', String(new Date().getFullYear()))],
      actions: [{ label: '취소', value: false }, { label: '저장', kind: 'primary', value: true }] });
    if (!ok) return;
    await saveCfg(Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()])));
    drawHead(); draw();
  }

  const drawTabs = () => tabsBar.replaceChildren(...TABS.map(([k, label]) => h('button', { role: 'tab', class: 'hp-tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; drawTabs(); draw(); tabsBar.querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); } }, label)));

  // ---------- 공통 카드 ----------
  const gameCard = g => {
    const r = resultOf(g), d = parseYmd(g.date);
    const st = g.stats && g.stats.pts !== undefined && g.stats.pts !== '' ? `${g.stats.pts}점` : '';
    return h('button', { class: 'hp-card hp-game k-' + (g.type || '경기') + (dayDiff(g.date) < 0 ? ' past' : ''), onclick: () => editGame(g) },
      h('span', { class: 'hp-date' }, h('small', null, `${d.getMonth() + 1}월`), h('b', null, d.getDate()), h('small', null, WEEK[d.getDay()])),
      h('span', { class: 'hp-main' },
        h('span', { class: 'hp-title' }, g.title || (g.opponent ? `vs ${g.opponent}` : g.type || '경기')),
        h('span', { class: 'hp-meta' }, [g.time, g.place, g.region, g.tourId ? tourName(g.tourId) : g.tourName, g.round].filter(Boolean).join(' · ') || ' '),
        h('span', { class: 'hp-tags' }, h('i', { class: 'hp-kind' }, g.type || '경기'), g.status === '취소' || g.status === '미정' ? h('i', { class: 'hp-st st-' + g.status }, g.status) : null, st ? h('i', { class: 'hp-stat' }, st) : null, g.src === 'kakao' ? h('i', { class: 'hp-src' }, '카톡') : null,
          g.video ? h('span', { class: 'hp-vid', role: 'link', tabindex: '0', title: '영상 보기', onclick: e => openUrl(e, g.video), onkeydown: e => { if (e.key === 'Enter') openUrl(e, g.video); } }, '▶ 영상') : null)),
      r ? h('span', { class: 'hp-score r-' + r }, h('b', null, scoreTxt(g) || r), h('small', null, scoreTxt(g) ? r : '')) : dayDiff(g.date) >= 0 ? h('span', { class: 'hp-dday' }, dday(g.date)) : null);
  };
  const tourCard = t => {
    const gs = games().filter(g => g.tourId === t.id);
    const w = gs.filter(g => resultOf(g) === '승').length, l = gs.filter(g => resultOf(g) === '패').length;
    return h('button', { class: 'hp-card hp-tour', onclick: () => openTour(t) },
      h('span', { class: 'hp-trophy' }, t.result && /우승/.test(t.result) && !/준/.test(t.result) ? '🏆' : t.result ? '🏅' : '🏀'),
      h('span', { class: 'hp-main' },
        h('span', { class: 'hp-title' }, t.name),
        h('span', { class: 'hp-meta' }, [t.start ? (t.end && t.end !== t.start ? `${t.start.slice(5).replace('-', '/')}~${t.end.slice(5).replace('-', '/')}` : t.start.slice(5).replace('-', '/')) : '', t.region, t.venue, t.division].filter(Boolean).join(' · ')),
        h('span', { class: 'hp-tags' }, gs.length ? h('i', null, `${gs.length}경기 ${w}승 ${l}패`) : null, t.result ? h('i', { class: 'hp-res' }, t.result) : null,
          t.joined && !/^O/.test(t.joined) ? h('i', { class: 'hp-join' }, t.joined === 'X' ? '불참' : t.joined === '팀' ? '팀 참가' : '참가 미확인') : null,
          t.cost !== '' && t.cost != null ? h('i', { class: 'hp-cost' }, won(t.cost)) : null)),
      t.start && dayDiff(t.start) >= 0 ? h('span', { class: 'hp-dday' }, dday(t.start)) : null);
  };
  const empty = (text, btnLabel, fn) => h('div', { class: 'hp-empty' }, h('p', null, text), btnLabel ? h('button', { class: 'btn primary', onclick: fn }, btnLabel) : null);

  // ---------- 탭별 화면 ----------
  const draw = async () => {
    const T = {
      home: drawHome, games: drawGames, tours: drawTours, stats: drawStats, docs: drawDocs, media: drawMedia, news: drawNews, kakao: drawKakao
    };
    body.replaceChildren(...[].concat(await T[tab]()).flat(4).filter(Boolean));
    fab.hidden = !['home', 'games', 'tours', 'docs', 'news'].includes(tab);
  };

  function drawHome() {
    const gs = games(), up = gs.filter(g => dayDiff(g.date) >= 0), done = gs.filter(g => resultOf(g)).reverse();
    const next = up[0];
    const season = cfg.season || String(new Date().getFullYear());
    const sg = gs.filter(g => g.date.startsWith(season) && resultOf(g));
    const w = sg.filter(g => resultOf(g) === '승').length, l = sg.filter(g => resultOf(g) === '패').length;
    const pts = sg.map(g => (g.stats || {}).pts).filter(v => v !== '' && v != null && !isNaN(+v)).map(Number);
    const avg = pts.length ? (pts.reduce((a, b) => a + b, 0) / pts.length).toFixed(1) : '-';
    const upTours = tours().filter(t => (t.end || t.start) && dayDiff(t.end || t.start) >= 0).reverse();
    const autoNew = (cfg.autoUnread || 0) > 0 ? all.filter(r => r.auto && r.autoAt && r.autoAt > (cfg.autoSeenAt || 0)).sort((a, b) => b.autoAt - a.autoAt) : [];
    const vidNew = (cfg.autoUnread || 0) > 0 ? games().filter(g => g.videoAuto && !g.videoSeen) : [];
    return [
      autoNew.length || vidNew.length ? h('section', { class: 'hp-auto' },
        h('div', { class: 'hp-auto-head' }, h('b', null, `자동으로 새로 들어온 것 ${autoNew.length + vidNew.length}개`),
          h('button', { class: 'btn small', onclick: async () => { for (const g of vidNew) { const { id, updatedAt, ...k } = g; await db.put(COL, g.id, { ...k, videoSeen: true }); } await saveCfg({ autoUnread: 0, autoSeenAt: Date.now() }); draw(); } }, '확인')),
        h('ul', null, [...autoNew.slice(0, 8).map(r => h('li', null, h('i', null, { tour: '대회', game: '경기', article: r.type || '링크' }[r.kind] || ''), ' ',
            r.kind === 'tour' ? `${r.name} (${fmtDate(r.start)})` : r.kind === 'game' ? `${fmtDate(r.date)}${r.time ? ' ' + r.time : ''} ${r.opponent ? 'vs ' + r.opponent : r.title || ''}` : (r.title || r.url),
            r.kind === 'tour' ? h('button', { class: 'btn small ghost', onclick: () => openTour(r) }, '보기') : r.kind === 'game' ? h('button', { class: 'btn small ghost', onclick: () => editGame(r) }, '보기') : null)),
          ...vidNew.slice(0, 8).map(g => h('li', null, h('i', null, '영상'), ` ${fmtDate(g.date)} vs ${g.opponent || ''} `, h('span', { class: 'hp-vid', onclick: e => openUrl(e, g.video) }, '▶ ' + (g.videoTitle || '영상'))))]),
        h('p', { class: 'hint' }, '틀린 것은 눌러서 고치거나 삭제하세요.')) : null,
      kakaoJunk().length ? h('section', { class: 'hp-warn' }, h('b', null, `카톡에서 확인 없이 들어간 항목 ${kakaoJunk().length}개`), h('p', null, '틀린 일정이 섞여 있고 달력·네이버 캘린더에도 들어갔을 수 있어요.'), h('button', { class: 'btn danger', onclick: cleanupKakao }, '한 번에 지우기 (달력·네이버 포함)')) : null,
      next ? h('section', { class: 'hp-next', onclick: () => editGame(next) },
        h('div', { class: 'hp-next-top' }, h('span', { class: 'hp-next-label' }, '다음 ' + (next.type || '경기')), h('span', { class: 'hp-next-dday' }, dday(next.date))),
        h('div', { class: 'hp-next-title' }, next.title || (next.opponent ? `vs ${next.opponent}` : '경기')),
        h('div', { class: 'hp-next-when' }, fmtDate(next.date), next.time ? ' ' + next.time : ''),
        next.place ? h('a', { class: 'hp-next-place', href: mapUrl(next.place), target: '_blank', rel: 'noopener', onclick: e => e.stopPropagation() }, '📍 ' + next.place + (next.region ? ` (${next.region})` : '')) : null)
        : empty('다가오는 일정이 없습니다. 카톡 대화방에서 가져오거나 직접 넣어 보세요.', '+ 일정 넣기', () => editGame(null)),
      h('section', { class: 'hp-kpis' },
        h('div', null, h('b', null, sg.length), h('small', null, `${season} 경기`)),
        h('div', null, h('b', null, `${w}-${l}`), h('small', null, '승-패')),
        h('div', null, h('b', null, avg), h('small', null, (cfg.child || '아이') + ' 평균 득점'))),
      up.length > 1 ? h('section', { class: 'hp-sec' }, h('h3', null, '다가오는 일정'), h('div', { class: 'hp-list' }, up.slice(1, 4).map(gameCard))) : null,
      done.length ? h('section', { class: 'hp-sec' }, h('h3', null, '최근 결과'), h('div', { class: 'hp-list' }, done.slice(0, 3).map(gameCard))) : null,
      upTours.length ? h('section', { class: 'hp-sec' }, h('h3', null, '다가오는 대회'), h('div', { class: 'hp-list' }, upTours.slice(0, 3).map(tourCard))) : null,
      news().length ? h('section', { class: 'hp-sec' }, h('h3', null, '최근 기사·영상'), h('div', { class: 'hp-list' }, news().slice(0, 2).map(newsCard))) : null,
      !tours().some(t => t.src === 'excel') ? h('div', { class: 'hp-media-bar' }, excelButton(), h('span', { class: 'muted' }, '대회·경기·비용을 정리한 엑셀이 있으면 한 번에 넣을 수 있어요')) : null,
      h('button', { class: 'hp-kakao-cta', onclick: () => { tab = 'kakao'; drawTabs(); draw(); } }, h('b', null, '카톡 대화방에서 일정 가져오기'), h('small', null, cfg.rooms && cfg.rooms.length ? `지정한 방: ${cfg.rooms.join(', ')}` : '농구 공지가 올라오는 방을 지정해 두면 새 글만 골라 정리합니다'))
    ];
  }

  let gFilter = 'up', gRegion = '';
  function drawGames() {
    const gs = games();
    const regions = [...new Set(gs.map(g => g.region).filter(Boolean))];
    let list = gs.filter(g => gFilter === 'all' || (gFilter === 'up' ? dayDiff(g.date) >= 0 : dayDiff(g.date) < 0)).filter(g => !gRegion || g.region === gRegion);
    if (gFilter === 'past') list = list.reverse();
    const byMonth = new Map(); list.forEach(g => { const k = g.date.slice(0, 7); if (!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(g); });
    return [
      h('div', { class: 'hp-filters' },
        ...[['up', '다가오는'], ['past', '지난'], ['all', '전체']].map(([k, l]) => h('button', { class: 'chip', 'aria-pressed': String(gFilter === k), onclick: () => { gFilter = k; draw(); } }, l)),
        regions.length ? h('select', { class: 'hp-sel', onchange: e => { gRegion = e.target.value; draw(); } }, h('option', { value: '' }, '모든 지역'), ...regions.map(r => h('option', { value: r, selected: r === gRegion }, r))) : null),
      list.length ? [...byMonth].map(([k, gl]) => h('section', { class: 'hp-sec' }, h('h3', null, `${+k.slice(0, 4)}년 ${+k.slice(5)}월`), h('div', { class: 'hp-list' }, gl.map(gameCard))))
        : empty(gFilter === 'up' ? '다가오는 일정이 없습니다.' : '경기 기록이 없습니다.', '+ 일정·경기 넣기', () => editGame(null))
    ];
  }

  function drawTours() {
    const ts = tours();
    const years = [...new Set(ts.map(t => (t.start || '').slice(0, 4)).filter(Boolean))].sort().reverse();
    const costOf = y => ts.filter(t => (t.start || '').startsWith(y) && t.cost !== '' && t.cost != null);
    return [
      h('div', { class: 'hp-media-bar' }, excelButton(), h('span', { class: 'muted' }, `대회 ${ts.length}개`)),
      years.some(y => costOf(y).length) ? h('section', { class: 'hp-kpis' }, years.slice(0, 3).map(y => h('div', null, h('b', null, man(costOf(y).reduce((a, t) => a + (+t.cost || 0), 0))), h('small', null, `${y}년 비용 (${costOf(y).length}개 대회)`)))) : null,
      ts.length ? h('div', { class: 'hp-list' }, ts.map(tourCard)) : empty('대회를 넣으면 대진표·기록지·경기 결과를 대회별로 모아 볼 수 있어요. 엑셀로 정리한 파일이 있으면 ‘엑셀에서 가져오기’로 한 번에 넣을 수 있습니다.', '+ 대회 넣기', () => editTour(null))
    ];
  }

  // ---------- 엑셀(대회 정리 파일) 가져오기 ----------
  function excelButton() {
    const fileIn = h('input', { type: 'file', accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', hidden: true, onchange: () => { const f = fileIn.files[0]; fileIn.value = ''; if (f) importExcel(f); } });
    return h('span', null, h('button', { class: 'btn primary', onclick: () => fileIn.click() }, '엑셀에서 가져오기'), fileIn);
  }
  async function importExcel(file) {
    await load();
    let data;
    try { data = HX.fromWorkbook(await HX.readXlsx(file)); } catch (e) { toast('엑셀을 읽지 못했습니다: ' + e.message, 'err'); return; }
    const { tours: T, games: G, articles: A } = data;
    if (!T.length && !G.length) { toast('대회·경기 표를 찾지 못했습니다. ‘대회 정리’, ‘경기 일정·결과’ 시트가 있는 파일인지 확인해 주세요.', 'err'); return; }
    const ids = new Set(all.map(r => r.id));
    const fresh = [...T, ...G, ...A].filter(r => !ids.has(r.id)).length;
    const oldKakao = all.filter(r => r.src === 'kakao' && (r.kind === 'game' || r.kind === 'tour'));
    const oldOther = all.filter(r => !r.src && (r.kind === 'game' || r.kind === 'tour'));
    const rmKakao = h('input', { type: 'checkbox', checked: oldKakao.length > 0 });
    const rmOther = h('input', { type: 'checkbox' });
    const vids = G.filter(g => g.video).length;
    const ok = await dialog({ title: '엑셀에서 가져오기', body: [
      h('p', null, `‘${file.name}’에서 찾았습니다.`),
      h('ul', { class: 'hp-imp' }, h('li', null, `대회 ${T.length}개`), h('li', null, `경기 ${G.length}개 (점수·${cfg.child || '아이'} 기록 포함, 영상 링크 ${vids}개)`), h('li', null, `기사·영상 링크 ${A.length}개`)),
      h('p', { class: 'hint' }, fresh === T.length + G.length + A.length ? '모두 새로 넣습니다.' : `새 항목 ${fresh}개, 나머지는 예전에 가져온 것을 엑셀 내용으로 바꿉니다.`),
      oldKakao.length ? h('label', { class: 'check' }, rmKakao, ` 카톡 AI로 넣었던 대회·경기 ${oldKakao.length}개는 지우기 (엑셀과 겹침)`) : null,
      oldOther.length ? h('label', { class: 'check' }, rmOther, ` 직접 넣은 대회·경기 ${oldOther.length}개도 지우기`) : null,
      h('p', { class: 'hint' }, '엑셀을 고친 뒤 다시 넣으면 같은 항목은 덮어써서 중복되지 않습니다. 달력에는 넣지 않습니다.')],
      actions: [{ label: '취소', value: false }, { label: '가져오기', kind: 'primary', value: true }] });
    if (ok !== true) return;
    bulk = true;
    try {
      const rm = [...(rmKakao.checked ? oldKakao : []), ...(rmOther.checked ? oldOther : [])];
      for (const r of rm) { if (r.schedId) await db.remove('schedule', r.schedId).catch(() => {}); await db.remove(COL, r.id).catch(() => {}); }
      for (const r of [...T, ...G, ...A]) { const { id, ...rec } = r; const old = all.find(x => x.id === id); await db.put(COL, id, old && old.schedId ? { ...rec, schedId: old.schedId } : rec); }
      toast(`가져왔습니다 · 대회 ${T.length} · 경기 ${G.length} · 링크 ${A.length}` + (rm.length ? ` (예전 항목 ${rm.length}개 지움)` : ''));
    } catch (e) { toast('가져오다 멈췄습니다: ' + e.message, 'err'); }
    finally { bulk = false; await load(); drawHead(); tab = 'tours'; drawTabs(); draw(); }
  }

  function drawStats() {
    const season = cfg.season || String(new Date().getFullYear());
    const years = [...new Set(games().map(g => g.date.slice(0, 4)))].sort().reverse();
    const sel = statYear || years[0] || season;
    const gs = games().filter(g => g.date.startsWith(sel) && (resultOf(g) || (g.stats && Object.values(g.stats).some(v => v !== '' && v != null))));
    const sum = k => gs.reduce((a, g) => a + (+((g.stats || {})[k]) || 0), 0);
    const cnt = k => gs.filter(g => (g.stats || {})[k] !== '' && (g.stats || {})[k] != null).length || 1;
    const maxPts = Math.max(1, ...gs.map(g => +((g.stats || {}).pts) || 0));
    return [
      h('div', { class: 'hp-filters' }, years.length > 1 ? h('select', { class: 'hp-sel', onchange: e => { statYear = e.target.value; draw(); } }, years.map(y => h('option', { value: y, selected: y === sel }, y + '년'))) : h('span', { class: 'muted' }, sel + '년'),
        h('span', { class: 'muted' }, `${gs.length}경기 · 경기 화면에서 아이 기록을 넣으면 여기에 모입니다`)),
      gs.length ? h('section', { class: 'hp-kpis hp-kpis6' }, STATS.map(([k, l]) => h('div', null, h('b', null, (sum(k) / cnt(k)).toFixed(1)), h('small', null, '평균 ' + l)))) : null,
      gs.length ? h('section', { class: 'hp-sec' }, h('h3', null, '경기별 득점'), h('div', { class: 'hp-bars' }, gs.map(g => h('button', { class: 'hp-bar', onclick: () => editGame(g), title: `${g.date} ${g.opponent || ''}` },
        h('i', { style: { height: Math.round(((+((g.stats || {}).pts) || 0) / maxPts) * 100) + '%' } }), h('b', null, (g.stats || {}).pts || 0), h('small', null, g.date.slice(5).replace('-', '/')))))) : null,
      gs.length ? h('div', { class: 'hp-table-wrap' }, h('table', { class: 'data hp-table' },
        h('thead', null, h('tr', null, h('th', null, '날짜'), h('th', null, '상대'), h('th', null, '결과'), ...STATS.map(([, l]) => h('th', { class: 'num' }, l.replace('리바운드', '리바').replace('어시스트', '어시').replace('3점슛', '3점'))))),
        h('tbody', null, gs.map(g => h('tr', { class: 'clickable', onclick: () => editGame(g) }, h('td', null, g.date.slice(5)), h('td', null, g.opponent || g.title || ''), h('td', null, resultOf(g) ? `${resultOf(g)} ${scoreTxt(g)}`.trim() : ''),
          ...STATS.map(([k]) => h('td', { class: 'num' }, (g.stats || {})[k] ?? ''))))),
        h('tfoot', null, h('tr', null, h('td', { colspan: 3 }, '합계'), ...STATS.map(([k]) => h('td', { class: 'num' }, sum(k))))))) : empty(`${sel}년에 기록한 경기가 없습니다.`, null)
    ];
  }
  let statYear = null;

  // 대진표·기록지 (사진·PDF를 이 기록에 저장해 Drive로 동기화)
  const blobUrls = new Map();
  async function thumb(doc, img) {
    try {
      let u = blobUrls.get(doc.blobId);
      if (!u) { const { getBlob } = await import('../sync.js'); const b = await getBlob(doc.blobId); u = URL.createObjectURL(b); blobUrls.set(doc.blobId, u); }
      if (img) img.src = u; return u;
    } catch { if (img) img.closest('.hp-doc')?.classList.add('nothumb'); return null; }
  }
  function docTile(d) {
    const img = h('img', { alt: d.title || d.docType, loading: 'lazy' });
    if (!/pdf/.test(d.mime || '')) thumb(d, img);
    return h('button', { class: 'hp-doc', onclick: () => openDoc(d) },
      /pdf/.test(d.mime || '') ? h('span', { class: 'hp-pdf' }, 'PDF') : img,
      h('span', { class: 'hp-doc-cap' }, h('b', null, d.docType || '자료'), h('small', null, [d.title, d.tourId ? tourName(d.tourId) : ''].filter(Boolean).join(' · ') || d.date || '')));
  }
  function drawDocs() {
    const ds = docs();
    const groups = new Map(); ds.forEach(d => { const k = d.tourId ? tourName(d.tourId) || '대회' : '대회 없음'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); });
    return ds.length ? [...groups].map(([k, l]) => h('section', { class: 'hp-sec' }, h('h3', null, k), h('div', { class: 'hp-docs' }, l.map(docTile))))
      : empty('대진표나 기록지를 찍어 두면 대회별로 모아 볼 수 있어요. (사진·PDF)', '+ 대진표·기록지 올리기', () => addDoc({}));
  }
  async function addDoc(pre) {
    const type = h('select', null, ['대진표', '기록지', '경기 일정표', '상장', '기타'].map(t => h('option', { selected: t === (pre.docType || '대진표') }, t)));
    const tourSel = tourSelect(pre.tourId);
    const title = h('input', { type: 'text', placeholder: '예: 예선 A조, 결승 기록지' });
    const file = h('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true });
    const ok = await dialog({ title: '대진표·기록지 올리기', body: [h('label', { class: 'field' }, '종류', type), h('label', { class: 'field' }, '대회', tourSel), h('label', { class: 'field' }, '설명 (선택)', title), h('label', { class: 'field' }, '사진·PDF', file),
      h('p', { class: 'hint' }, '사진은 보기 좋은 크기로 줄여 Google Drive에 저장합니다.')],
      actions: [{ label: '취소', value: false }, { label: '올리기', kind: 'primary', run: () => { if (!file.files.length) { toast('파일을 골라 주세요', 'err'); return false; } }, value: true }] });
    if (!ok) return;
    for (const f of file.files) {
      let blob = f, mime = f.type;
      if (/^image\//.test(f.type)) { const du = await shrinkImage(f, 2200, 0.85); blob = await (await fetch(du)).blob(); mime = blob.type; }
      else if (f.size > 15 * 1024 * 1024) { toast(`${f.name}: 15MB보다 큰 파일은 올릴 수 없습니다`, 'err'); continue; }
      const blobId = 'hoops-' + uid();
      await db.putBlob(blobId, blob, { name: f.name });
      await db.put(COL, uid(), { kind: 'doc', docType: type.value, tourId: tourSel.value || '', title: title.value.trim(), blobId, mime, name: f.name, date: today() });
    }
    toast('올렸습니다');
  }
  async function openDoc(d) {
    const u = await thumb(d);
    if (!u) { toast('파일을 불러오지 못했습니다', 'err'); return; }
    if (/pdf/.test(d.mime || '')) { window.open(u, '_blank'); return; }
    const r = await dialog({ title: `${d.docType}${d.title ? ' · ' + d.title : ''}`, wide: true, body: [h('div', { class: 'hp-docview' }, h('img', { src: u, alt: d.docType }))],
      actions: [{ label: '삭제', kind: 'danger ghost', value: 'del' }, { label: '새 창에서 크게', run: () => { window.open(u, '_blank'); return false; } }, { label: '닫기', kind: 'primary' }] });
    if (r === 'del' && await confirmBox('이 자료를 삭제할까요?', '삭제', true)) { await db.remove(COL, d.id); toast('삭제했습니다'); }
  }

  // 사진·영상: 사진보관함에 #농구 테마로 올린 것을 대회별로
  let mediaCache = [];
  async function hoopsMedia() { mediaCache = (await db.all('media').catch(() => [])).filter(i => (i.themes || []).includes(THEME)).sort((a, b) => (b.taken || '').localeCompare(a.taken || '')); return mediaCache; }
  const tourOfItem = it => it.hoopsTour && all.find(r => r.id === it.hoopsTour) || HX.tourForDate(tours(), it.taken);
  function mediaTiles(list, folder) {
    const grid = h('div', { class: 'hp-media' });
    import('../mediastore.js').then(ms => list.forEach(it => {
      const img = h('img', { alt: it.name || '', loading: 'lazy' });
      if (it.thumbId) ms.cachedImage(it.thumbId, 'mt:' + it.id).then(b => { if (b) img.src = URL.createObjectURL(b); }).catch(() => {});
      grid.append(h('button', { class: 'hp-ph' + (it.type === 'video' ? ' vid' : ''), title: (it.taken || '').replace('T', ' '), onclick: () => ctx.go('media', ['theme:' + THEME, folder ? 'folder:' + folder : '', 'open:' + it.id].filter(Boolean).join('|')) }, img));
    })).catch(() => {});
    return grid;
  }
  function tourPhotos(t) {
    const list = mediaCache.filter(it => (tourOfItem(it) || {}).id === t.id);
    if (!list.length) return null;
    const folder = list[0].folder || '';
    return [h('h3', null, `사진 ${list.filter(i => i.type !== 'video').length} · 동영상 ${list.filter(i => i.type === 'video').length}`), mediaTiles(list.slice(0, 24), folder),
      list.length > 24 ? h('button', { class: 'btn small', onclick: () => ctx.go('media', 'theme:' + THEME + (folder ? '|folder:' + folder : '')) }, `${list.length}개 모두 보기`) : null];
  }
  async function drawMedia() {
    const items = await hoopsMedia();
    const dirIn = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { const fs = [...dirIn.files]; dirIn.value = ''; if (fs.length) uploadMedia(fs); } });
    dirIn.webkitdirectory = true;
    const filesIn = h('input', { type: 'file', multiple: true, accept: 'image/*,video/*', hidden: true, onchange: () => { const fs = [...filesIn.files]; filesIn.value = ''; if (fs.length) uploadMedia(fs); } });
    const groups = new Map();
    for (const it of items) { const t = tourOfItem(it); const k = t ? t.id : ''; if (!groups.has(k)) groups.set(k, { t, list: [] }); groups.get(k).list.push(it); }
    UP.el = h('div', { class: 'hp-upbox' }); drawUp();
    return [
      h('div', { class: 'hp-media-bar' },
        h('button', { class: 'btn primary', onclick: () => dirIn.click() }, '카톡 사진·동영상 폴더 올리기'), dirIn,
        h('button', { class: 'btn', onclick: () => filesIn.click() }, '파일 골라 올리기'), filesIn,
        h('button', { class: 'btn ghost', onclick: () => ctx.go('media', 'theme:' + THEME) }, '사진보관함에서 보기'),
        h('span', { class: 'muted' }, `#${THEME} 사진 ${items.filter(i => i.type !== 'video').length} · 동영상 ${items.filter(i => i.type === 'video').length}`)),
      UP.el,
      items.length ? [...groups.values()].sort((a, b) => ((b.t && b.t.start) || '0').localeCompare((a.t && a.t.start) || '0')).map(({ t, list }) => h('section', { class: 'hp-sec' },
        h('h3', { class: 'hp-mh' }, h('span', null, t ? `${t.start.slice(2).replace(/-/g, '.')} ${t.name}` : '대회 밖 사진·영상'), h('small', null, `${list.length}개`),
          t ? h('button', { class: 'btn small ghost', onclick: () => openTour(t) }, '대회 보기') : null,
          h('button', { class: 'btn small ghost', onclick: () => ctx.go('media', 'theme:' + THEME + (list[0].folder ? '|folder:' + list[0].folder : '')) }, '모두 보기')),
        mediaTiles(list.slice(0, 18), list[0].folder)))
        : empty('카톡 대화방에서 ‘대화 내용 내보내기 › 모든 메시지(사진·동영상 포함)’로 받은 폴더를 올리면, 파일 이름의 날짜로 대회를 찾아 대회별로 나눠 둡니다. 원본은 Google Drive(MY AIDE/media)에 그대로 저장되고 폰에서도 볼 수 있습니다.', null),
      newsLinks('영상')
    ];
  }
  function drawUp() {
    if (!UP.el) return;
    if (!UP.total) { UP.el.hidden = true; return; }
    UP.el.hidden = false;
    const pct = UP.bytes ? Math.round(UP.sent / UP.bytes * 100) : 0;
    UP.el.replaceChildren(...[h('div', { class: 'hp-uphead' }, h('b', null, UP.running ? `올리는 중 ${UP.done + UP.skipped + UP.failed}/${UP.total} · ${pct}%` : `올리기 끝 · 새로 ${UP.done}개`),
      UP.skipped ? h('span', { class: 'muted' }, ` · 이미 있는 ${UP.skipped}개 건너뜀`) : null, UP.failed ? h('span', { class: 'error' }, ` · 실패 ${UP.failed}개`) : null),
      h('div', { class: 'md-bar' }, h('i', { style: { width: pct + '%' } })),
      UP.running ? h('p', { class: 'hint' }, '이 화면을 나가도 계속 올립니다. MY AIDE를 닫거나 PC를 끄면 멈추고, 다시 올리면 이미 올린 것은 건너뜁니다.') : null,
      UP.errors.length ? h('details', null, h('summary', null, '실패한 파일'), h('ul', null, UP.errors.slice(-20).map(e => h('li', null, e)))) : null].filter(Boolean));
  }
  async function uploadMedia(files) {
    const ms = await import('../mediastore.js');
    try { ms.backend(); } catch (e) { toast(e.message, 'err'); return; }
    if (UP.running) { toast('이미 올리는 중입니다. 끝난 뒤 다시 해 주세요.'); return; }
    const media = files.filter(f => /^(image|video)\//.test(f.type) || /\.(jpe?g|png|gif|webp|heic|heif|mp4|mov|m4v|webm|3gp)$/i.test(f.name));
    if (!media.length) { toast('사진·동영상 파일이 없습니다', 'err'); return; }
    const ts = tours();
    const rows = media.map(f => { const d = HX.nameDate(f.name) || new Date(f.lastModified - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 19); const t = HX.tourForDate(ts, d); return { f, d, t, vid: ms.isVideo(f) }; });
    const sz = l => l.reduce((a, r) => a + r.f.size, 0), gb = n => n > 1e9 ? (n / 1e9).toFixed(1) + 'GB' : Math.round(n / 1e6) + 'MB';
    const ph = rows.filter(r => !r.vid), vd = rows.filter(r => r.vid), inT = rows.filter(r => r.t);
    const cPh = h('input', { type: 'checkbox', checked: true }), cVd = h('input', { type: 'checkbox', checked: true }), cOnly = h('input', { type: 'checkbox' });
    const byTour = new Map(); inT.forEach(r => byTour.set(r.t.name, (byTour.get(r.t.name) || 0) + 1));
    const ok = await dialog({ title: '농구 사진·동영상 올리기', body: [
      h('label', { class: 'check' }, cPh, ` 사진 ${ph.length}개 (${gb(sz(ph))})`),
      h('label', { class: 'check' }, cVd, ` 동영상 ${vd.length}개 (${gb(sz(vd))})`),
      h('label', { class: 'check' }, cOnly, ` 대회 날짜에 해당하는 것만 (${inT.length}개, 나머지 ${rows.length - inT.length}개는 건너뜀)`),
      h('details', null, h('summary', null, `대회별로 나눔 (${byTour.size}개 대회)`), h('ul', { class: 'hp-imp' }, [...byTour].map(([k, n]) => h('li', null, `${k} · ${n}개`)))),
      h('p', { class: 'hint' }, '원본 그대로 Google Drive(MY AIDE/media)에 올리고, 사진보관함에 #농구 테마와 ‘농구/대회 이름’ 폴더로 넣습니다. 이미 올린 파일은 건너뜁니다. 양이 많으면 시간이 오래 걸리니 PC에서, 전원을 연결하고 올려 주세요.')],
      actions: [{ label: '취소', value: false }, { label: '올리기', kind: 'primary', value: true }] });
    if (ok !== true) return;
    const todo = rows.filter(r => (r.vid ? cVd.checked : cPh.checked) && (!cOnly.checked || r.t));
    if (!todo.length) return;
    const known = new Set(mediaCache.map(i => i.hash).filter(Boolean));
    const allMedia = await db.all('media').catch(() => []); allMedia.forEach(i => i.hash && known.add(i.hash));
    Object.assign(UP, { total: todo.length, done: 0, skipped: 0, failed: 0, bytes: sz(todo), sent: 0, running: true, errors: [] });
    drawUp();
    let next = 0, lastDraw = 0;
    const tick = () => { const n = Date.now(); if (n - lastDraw > 700) { lastDraw = n; drawUp(); } };
    const worker = async () => {
      while (next < todo.length) {
        const r = todo[next++]; let counted = 0;
        const folder = r.t ? '농구/' + HX.safeFolder(`${r.t.start.slice(0, 7)} ${r.t.name}`) : '농구/기타';
        try {
          const res = await ms.addToLibrary(r.f, { folder, themes: [THEME], extra: { hoopsTour: r.t ? r.t.id : '' }, knownHashes: known }, d => { UP.sent += d - counted; counted = d; tick(); });
          if (res.skipped) UP.skipped++; else UP.done++;
        } catch (e) { UP.failed++; UP.errors.push(`${r.f.name}: ${e.message}`); if (e.auth) { next = todo.length; toast('Google 연결이 만료되어 멈췄습니다. 다시 연결한 뒤 같은 폴더를 올리면 이어서 올립니다.', 'err'); } }
        UP.sent += Math.max(0, r.f.size - counted); tick();
      }
    };
    bulkMedia = true;
    try { await Promise.all([worker(), worker(), worker()]); }
    finally {
      bulkMedia = false; UP.running = false; drawUp();
      // 폴더 목록에 등록
      try { const meta = (await db.get('mediaMeta', 'lists')) || { folders: [], themes: [] }; const fs = new Set([...(meta.folders || []), ...todo.map(r => r.t ? '농구/' + HX.safeFolder(`${r.t.start.slice(0, 7)} ${r.t.name}`) : '농구/기타')]); const th = new Set([...(meta.themes || []), THEME]); await db.put('mediaMeta', 'lists', { folders: [...fs], themes: [...th] }); } catch {}
      toast(`사진·동영상 올리기 끝 · 새로 ${UP.done}개` + (UP.skipped ? ` · 건너뜀 ${UP.skipped}` : '') + (UP.failed ? ` · 실패 ${UP.failed}` : ''), UP.failed ? 'err' : undefined);
      if (tab === 'media') draw();
    }
  }

  const newsCard = a => h('div', { class: 'hp-card hp-news' },
    h('span', { class: 'hp-news-ico' }, a.type === '영상' ? '▶' : '📰'),
    h('span', { class: 'hp-main' },
      h('a', { class: 'hp-title', href: a.url || '#', target: '_blank', rel: 'noopener' }, a.title || a.url || '제목 없음'),
      h('span', { class: 'hp-meta' }, [a.outlet, a.date, a.tourId ? tourName(a.tourId) : ''].filter(Boolean).join(' · ')),
      a.summary ? h('span', { class: 'hp-sum' }, a.summary) : null),
    h('button', { class: 'btn small ghost', onclick: () => editArticle(a) }, '편집'));
  const newsLinks = type => { const l = news().filter(a => a.type === type); return l.length ? h('section', { class: 'hp-sec' }, h('h3', null, type === '영상' ? '영상 링크' : '기사'), h('div', { class: 'hp-list' }, l.map(newsCard))) : null; };
  function drawNews() {
    const l = news();
    return l.length ? h('div', { class: 'hp-list' }, l.map(newsCard)) : empty('신문 기사·인터뷰·경기 영상 링크를 모아 두세요. 카톡에 올라온 링크도 가져올 수 있어요.', '+ 기사·영상 넣기', () => editArticle(null));
  }

  // ---------- 편집 창 ----------
  function tourSelect(cur) {
    return h('select', null, h('option', { value: '' }, '(대회 없음)'), ...tours().map(t => h('option', { value: t.id, selected: t.id === cur }, t.name)));
  }
  async function editGame(g, pre = {}) {
    const d = g ? { ...g } : { kind: 'game', type: '경기', date: today(), time: '', ...pre };
    const inp = (v, ph, type = 'text', extra = {}) => h('input', { type, value: v ?? '', placeholder: ph || '', ...extra });
    const typeSeg = h('div', { class: 'seg hp-seg' }, KINDS.map(k => h('button', { type: 'button', 'aria-pressed': String((d.type || '경기') === k), onclick: e => { d.type = k; typeSeg.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, k)));
    const f = {
      date: inp(d.date, '', 'date'), time: inp(d.time, '', 'time'), title: inp(d.title, '비우면 “vs 상대팀”'), opponent: inp(d.opponent, '예: 청주스타즈'),
      round: inp(d.round, '예: 예선 1경기, 4강'), place: inp(d.place, '예: 청주 국민체육센터'), region: inp(d.region, '예: 청주'),
      us: inp(d.us, '우리', 'number', { inputmode: 'numeric' }), them: inp(d.them, '상대', 'number', { inputmode: 'numeric' }),
      memo: h('textarea', { rows: 3, placeholder: '집합 시간, 준비물, 경기 소감…' }, d.memo || ''),
      video: inp(d.video, 'https://youtu.be/…', 'url')
    };
    const tourSel = tourSelect(d.tourId);
    const st = Object.fromEntries(STATS.map(([k]) => [k, inp((d.stats || {})[k], '0', 'number', { inputmode: 'numeric', min: 0 })]));
    const toSched = h('input', { type: 'checkbox', checked: g ? !!g.schedId : cfg.toSchedule === true });
    const ok = await dialog({ title: g ? '일정·경기 수정' : '일정·경기 넣기', wide: true, body: h('div', { class: 'hp-form' },
      typeSeg,
      h('div', { class: 'hp-row2' }, h('label', { class: 'field' }, '날짜', f.date), h('label', { class: 'field' }, '시간', f.time)),
      h('label', { class: 'field' }, '대회', tourSel),
      h('div', { class: 'hp-row2' }, h('label', { class: 'field' }, '상대팀', f.opponent), h('label', { class: 'field' }, '라운드', f.round)),
      h('label', { class: 'field' }, '제목', f.title),
      h('div', { class: 'hp-row2' }, h('label', { class: 'field' }, '장소', f.place), h('label', { class: 'field' }, '지역', f.region)),
      h('fieldset', { class: 'hp-fs' }, h('legend', null, '점수'), h('div', { class: 'hp-score-in' }, f.us, h('span', null, ':'), f.them)),
      h('fieldset', { class: 'hp-fs' }, h('legend', null, `${cfg.child || '아이'} 기록`), h('div', { class: 'hp-stats-in' }, STATS.map(([k, l]) => h('label', null, h('small', null, l), st[k])))),
      h('label', { class: 'field' }, '메모', f.memo),
      h('label', { class: 'field' }, '경기 영상 링크', f.video),
      h('label', { class: 'check' }, toSched, ' 일정관리 달력에도 표시'),
      d.text ? h('details', { class: 'hp-src-msg' }, h('summary', null, '카톡 원문'), h('pre', null, d.text)) : null),
      actions: [g ? { label: '삭제', kind: 'danger ghost', value: 'del' } : null, { label: '취소', value: false }, { label: '저장', kind: 'primary', value: true }].filter(Boolean) });
    if (ok === 'del') {
      if (!await confirmBox('이 일정·경기를 삭제할까요?', '삭제', true)) return;
      if (g.schedId) await db.remove('schedule', g.schedId).catch(() => {});
      await db.remove(COL, g.id); toast('삭제했습니다'); return;
    }
    if (ok !== true) return;
    const { id: _i, updatedAt: _u, ...keep } = d;
    const rec = { ...keep, kind: 'game', date: f.date.value || today(), time: f.time.value, title: f.title.value.trim(), opponent: f.opponent.value.trim(), round: f.round.value.trim(),
      place: f.place.value.trim(), region: f.region.value.trim(), us: f.us.value === '' ? '' : +f.us.value, them: f.them.value === '' ? '' : +f.them.value, memo: f.memo.value.trim(), video: f.video.value.trim(), tourId: tourSel.value,
      stats: Object.fromEntries(STATS.map(([k]) => [k, st[k].value === '' ? '' : +st[k].value])) };
    const id = g ? g.id : uid();
    rec.schedId = await syncSchedule(id, rec, toSched.checked, g && g.schedId);
    await db.put(COL, id, rec);
    await saveCfg({ toSchedule: toSched.checked });
    toast('저장했습니다');
  }
  // 일정관리 달력에 같이 표시 (농구 일정은 '기타' 종류로)
  async function syncSchedule(id, rec, on, oldId) {
    const sid = oldId || 'hoops-' + id;
    if (!on) { if (oldId) await db.remove('schedule', oldId).catch(() => {}); return ''; }
    const title = '🏀 ' + (rec.title || (rec.opponent ? `vs ${rec.opponent}` : rec.type || '농구'));
    await db.put('schedule', sid, { title, type: 'other', calendar: 'solar', date: rec.date, time: rec.time || '', yearly: false, remind: '1', leap: false,
      memo: [rec.place, rec.region, rec.memo].filter(Boolean).join(' · '), hoops: id });
    return sid;
  }
  async function editTour(t) {
    const d = t ? { ...t } : { kind: 'tour' };
    const inp = (v, ph, type = 'text') => h('input', { type, value: v ?? '', placeholder: ph || '' });
    const f = { name: inp(d.name, '예: 원주 치악배'), start: inp(d.start, '', 'date'), end: inp(d.end, '', 'date'), region: inp(d.region, '예: 원주'), venue: inp(d.venue, '예: 원주종합체육관'),
      division: inp(d.division, '예: U10'), organizer: inp(d.organizer, '예: 강원농구협회'), result: inp(d.result, '예: 우승, 4강, 예선 탈락'), link: inp(d.link, 'https://…', 'url'),
      memo: h('textarea', { rows: 3 }, d.memo || '') };
    const ok = await dialog({ title: t ? '대회 수정' : '대회 넣기', wide: true, body: h('div', { class: 'hp-form' },
      h('label', { class: 'field' }, '대회 이름', f.name),
      h('div', { class: 'hp-row2' }, h('label', { class: 'field' }, '시작일', f.start), h('label', { class: 'field' }, '종료일', f.end)),
      h('div', { class: 'hp-row2' }, h('label', { class: 'field' }, '지역', f.region), h('label', { class: 'field' }, '경기장', f.venue)),
      h('div', { class: 'hp-row2' }, h('label', { class: 'field' }, '부/연령', f.division), h('label', { class: 'field' }, '주최', f.organizer)),
      h('label', { class: 'field' }, '성적', f.result), h('label', { class: 'field' }, '대회 안내 링크', f.link), h('label', { class: 'field' }, '메모', f.memo)),
      actions: [t ? { label: '삭제', kind: 'danger ghost', value: 'del' } : null, { label: '취소', value: false }, { label: '저장', kind: 'primary', value: true }].filter(Boolean) });
    if (ok === 'del') { if (await confirmBox(`‘${t.name}’ 대회를 삭제할까요? (경기·자료는 남습니다)`, '삭제', true)) { await db.remove(COL, t.id); toast('삭제했습니다'); } return; }
    if (ok !== true) return;
    if (!f.name.value.trim()) { toast('대회 이름을 넣어 주세요', 'err'); return; }
    const { id: _i, updatedAt: _u, ...keep } = d;
    await db.put(COL, t ? t.id : uid(), { ...keep, kind: 'tour', ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()])) });
    toast('저장했습니다');
  }
  async function openTour(t) {
    await hoopsMedia().catch(() => {});
    const gs = games().filter(g => g.tourId === t.id), ds = docs().filter(d => d.tourId === t.id), ns = news().filter(a => a.tourId === t.id);
    const r = await dialog({ title: t.name, wide: true, body: h('div', { class: 'hp-tourview' },
      h('p', { class: 'hp-meta' }, [t.start && t.end && t.end !== t.start ? `${t.start} ~ ${t.end}` : t.start, t.region, t.venue, t.division, t.organizer].filter(Boolean).join(' · ')),
      t.result ? h('p', { class: 'hp-tour-res' }, '성적: ' + t.result) : null,
      t.team || t.joined ? h('p', { class: 'hp-meta' }, [t.team ? '출전 팀: ' + t.team : '', t.joined ? `${cfg.child || '아이'} 참가: ` + ({ O: '참가', X: '불참', '팀': '팀은 참가 (개별 미확인)', '?': '확인 안 됨' }[t.joined] || t.joined) : ''].filter(Boolean).join(' · ')) : null,
      t.summary ? h('p', { class: 'hp-memo' }, t.summary) : null,
      t.fee || (t.cost !== '' && t.cost != null) ? h('p', { class: 'hp-meta' }, '비용: ' + [t.cost !== '' && t.cost != null ? won(t.cost) + ` (${cfg.child || '아이'} 기준)` : '', t.fee ? '공지 ' + t.fee : ''].filter(Boolean).join(' · ')) : null,
      tourPhotos(t),
      t.venue ? h('a', { href: mapUrl(t.venue), target: '_blank', rel: 'noopener' }, '📍 경기장 지도 보기') : null,
      t.link ? h('a', { href: t.link, target: '_blank', rel: 'noopener', style: { marginLeft: '12px' } }, '🔗 대회 안내') : null,
      h('h3', null, `경기 ${gs.length}`), gs.length ? h('div', { class: 'hp-list' }, gs.map(gameCard)) : h('p', { class: 'muted' }, '아직 넣은 경기가 없습니다.'),
      h('h3', null, `대진표·기록지 ${ds.length}`), ds.length ? h('div', { class: 'hp-docs' }, ds.map(docTile)) : h('p', { class: 'muted' }, '대진표·기록지 사진을 올려 보세요.'),
      ns.length ? [h('h3', null, '기사·영상'), h('div', { class: 'hp-list' }, ns.map(newsCard))] : null,
      t.memo ? h('p', { class: 'hp-memo' }, t.memo) : null),
      actions: [{ label: '수정', value: 'edit' }, { label: '+ 경기', value: 'game' }, { label: '+ 대진표·기록지', value: 'doc' }, { label: '닫기', kind: 'primary' }] });
    if (r === 'edit') editTour(t);
    if (r === 'game') editGame(null, { tourId: t.id, type: '대회', region: t.region, place: t.venue, date: t.start && dayDiff(t.start) >= 0 ? t.start : today() });
    if (r === 'doc') addDoc({ tourId: t.id });
  }
  async function editArticle(a, pre = {}) {
    const d = a ? { ...a } : { kind: 'article', type: '기사', date: today(), ...pre };
    const inp = (v, ph, type = 'text') => h('input', { type, value: v ?? '', placeholder: ph || '' });
    const f = { url: inp(d.url, 'https://…', 'url'), title: inp(d.title, '기사·영상 제목'), outlet: inp(d.outlet, '예: 점프볼, 유튜브'), date: inp(d.date, '', 'date'),
      summary: h('textarea', { rows: 4, placeholder: '인터뷰 내용이나 중요한 부분을 붙여 넣어 두면 나중에 찾기 쉬워요' }, d.summary || '') };
    const type = h('select', null, ['기사', '인터뷰', '영상'].map(t => h('option', { selected: t === d.type }, t)));
    const tourSel = tourSelect(d.tourId);
    const ok = await dialog({ title: a ? '기사·영상 수정' : '기사·영상 넣기', wide: true, body: h('div', { class: 'hp-form' },
      h('label', { class: 'field' }, '링크', f.url), h('label', { class: 'field' }, '제목', f.title),
      h('div', { class: 'hp-row2' }, h('label', { class: 'field' }, '종류', type), h('label', { class: 'field' }, '날짜', f.date)),
      h('div', { class: 'hp-row2' }, h('label', { class: 'field' }, '언론사·채널', f.outlet), h('label', { class: 'field' }, '대회', tourSel)),
      h('label', { class: 'field' }, '내용·인터뷰 요약', f.summary)),
      actions: [a ? { label: '삭제', kind: 'danger ghost', value: 'del' } : null, { label: '취소', value: false }, { label: '저장', kind: 'primary', value: true }].filter(Boolean) });
    if (ok === 'del') { if (await confirmBox('삭제할까요?', '삭제', true)) { await db.remove(COL, a.id); toast('삭제했습니다'); } return; }
    if (ok !== true) return;
    if (!f.url.value.trim() && !f.title.value.trim()) { toast('링크나 제목을 넣어 주세요', 'err'); return; }
    const { id: _i, updatedAt: _u, ...keep } = d;
    const host = (f.url.value.match(/^https?:\/\/(?:www\.|m\.)?([^/]+)/) || [])[1] || '';
    await db.put(COL, a ? a.id : uid(), { ...keep, kind: 'article', type: type.value, url: f.url.value.trim(), title: f.title.value.trim() || host, outlet: f.outlet.value.trim() || (/youtu/.test(host) ? '유튜브' : host), date: f.date.value, summary: f.summary.value.trim(), tourId: tourSel.value });
    toast('저장했습니다');
  }
  function addForTab() {
    if (tab === 'tours') return editTour(null);
    if (tab === 'docs') return addDoc({});
    if (tab === 'news') return editArticle(null);
    return editGame(null);
  }

  // ---------- 카톡 가져오기 ----------
  async function drawKakao() {
    const rooms = cfg.rooms || [];
    const fileIn = h('input', { type: 'file', accept: '.txt,.zip,.csv,text/plain', hidden: true, onchange: () => { const f = fileIn.files[0]; fileIn.value = ''; if (f) importKakao(f); } });
    const q = h('input', { type: 'search', placeholder: '카톡 기록 검색 (예: 유니폼, 집합, 치악배)' });
    const listBox = h('div', { class: 'hp-notes' });
    const drawNotes = () => {
      const s = q.value.trim();
      const l = notes().filter(n => !s || n.text.includes(s) || (n.who || '').includes(s)).slice(0, 80);
      listBox.replaceChildren(...(l.length ? l.map(n => h('div', { class: 'hp-note' },
        h('div', { class: 'hp-note-head' }, h('b', null, n.who || ''), h('small', null, [n.room, new Date(n.ts).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ')),
          h('button', { class: 'btn small ghost', onclick: () => editGame(null, { text: n.text, memo: n.text.slice(0, 300), src: 'kakao' }) }, '일정으로')),
        h('div', { class: 'hp-note-text' }, n.text))) : [h('p', { class: 'muted' }, s ? '찾는 내용이 없습니다.' : '아직 가져온 카톡 기록이 없습니다.')]));
    };
    q.addEventListener('input', drawNotes); drawNotes();
    return [
      kakaoJunk().length ? h('section', { class: 'hp-warn' }, h('b', null, `예전 방식으로 카톡에서 바로 들어간 항목 ${kakaoJunk().length}개가 있습니다.`),
        h('p', null, '확인 없이 들어가서 틀린 일정이 많고, 달력·네이버 캘린더에도 들어갔을 수 있어요.'), h('button', { class: 'btn danger', onclick: cleanupKakao }, '한 번에 지우기 (달력·네이버 포함)')) : null,
      autoSection(),
      h('section', { class: 'hp-kk' },
        h('h3', null, '지정한 농구 대화방'),
        rooms.length ? h('div', { class: 'hp-rooms' }, rooms.map(r => h('span', { class: 'chip' }, r, h('button', { class: 'x', 'aria-label': r + ' 지정 해제', onclick: async () => { await saveCfg({ rooms: rooms.filter(x => x !== r) }); draw(); } }, '×'))))
          : h('p', { class: 'muted' }, '아직 없습니다. 아래에서 대화 파일을 처음 넣으면 그 방을 지정할지 물어봅니다.'),
        h('button', { class: 'btn primary hp-kk-btn', onclick: () => fileIn.click() }, '카톡 대화 파일 넣기'), fileIn,
        h('details', { class: 'hp-howto' }, h('summary', null, '카톡 대화 파일 만드는 방법'),
          h('ol', null,
            h('li', null, h('b', null, '아이폰: '), '농구 대화방 › 오른쪽 위 ≡ › 오른쪽 아래 ⚙ › ‘대화 내용 내보내기’ › ‘텍스트만 보내기’ › ‘파일에 저장’ → 여기서 ‘카톡 대화 파일 넣기’로 고릅니다.'),
            h('li', null, h('b', null, '안드로이드: '), '대화방 › ≡ › ⚙ › ‘대화 내용 내보내기’ › ‘텍스트만 보내기’ → 저장된 .txt를 고릅니다.'),
            h('li', null, h('b', null, 'PC 카톡: '), '대화방 › ≡ › ‘대화 내용’ › ‘대화 내보내기’ → 저장한 .txt를 고릅니다.')),
          h('p', { class: 'hint' }, '카카오톡은 다른 앱이 대화를 직접 읽을 수 없게 막아 두었기 때문에, 이렇게 내보낸 파일로 가져옵니다. 파일을 넣으면 농구 관련 글만 골라 AI(설정한 API 키)가 대회·경기 일정을 정리하고, 확인 화면에서 고른 것만 저장합니다. 보내기 전에 예상 금액과 보낼 내용을 보여 주며, 설정 › AI 정보 보호에 넣은 이름은 가려서 보냅니다. 다음에 같은 방 파일을 넣으면 지난번 이후 새 글만 정리합니다.'))),
      h('section', { class: 'hp-sec' }, h('h3', null, `카톡에서 모은 농구 글 ${notes().length}`), q, listBox)
    ];
  }

  // ---------- 자동으로 가져오기 (Windows 앱) ----------
  function autoSection() {
    const box = h('section', { class: 'hp-kk hp-autoset' });
    const A = () => import('../hoopsauto.js');
    if (!native.available) {
      box.append(h('h3', null, '자동으로 가져오기'), h('p', { class: 'muted' }, 'PC의 MY AIDE(Windows 앱)에서 켤 수 있습니다. 켜 두면 PC 카톡에서 대화를 내보내기만 해도 새 일정이 자동으로 정리되고, 끝난 경기는 유튜브 영상을 찾아 붙입니다. 폰에서는 결과만 봅니다.'));
      return box;
    }
    const logs = (cfg.autoLog || []).slice(0, 6);
    box.append(...[
      h('h3', null, '자동으로 가져오기'),
      h('div', { class: 'hp-auto-row' }, h('b', null, '① 카톡 폴더'),
        h('span', { class: 'hp-path' }, cfg.autoFolder || '아직 지정 안 함'),
        h('button', { class: 'btn small' + (cfg.autoFolder ? '' : ' primary'), onclick: async () => {
          const f = await native.call('kakao.pickFolder').catch(e => { toast(e.message, 'err'); return null; });
          if (!f) return;
          try { await (await A()).setFolder(f); toast('이 폴더를 지켜봅니다. 카톡 대화를 여기에 내보내면 자동으로 정리합니다.'); } catch (e) { toast(e.message, 'err'); }
          await load(); draw();
        } }, cfg.autoFolder ? '바꾸기' : '폴더 고르기'),
        cfg.autoFolder ? h('button', { class: 'btn small ghost', onclick: async () => { const n = await (await A()).scan().catch(e => { toast(e.message, 'err'); return -1; }); if (n === 0) toast('새 대화 파일이 없습니다'); else if (n > 0) toast(`대화 파일 ${n}개를 정리합니다`); } }, '지금 확인') : null,
        cfg.autoFolder ? h('button', { class: 'btn small ghost', onclick: async () => { await (await A()).setFolder(''); await load(); draw(); } }, '끄기') : null),
      h('p', { class: 'hint' }, 'PC 카톡: 농구 대화방 › ≡ › ‘대화 내용’ › ‘대화 내보내기’ → 위 폴더에 저장. 그러면 새 글만 AI가 정리해 대회·경기·기사를 바로 넣고 Windows 알림으로 알려 줍니다. (카카오가 대화를 직접 읽는 것을 막아 두어서, 내보내기는 직접 해야 합니다.)'),
      h('div', { class: 'hp-auto-row' }, h('b', null, '② 달력'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.autoCal !== false, onchange: async e => { await saveCfg({ autoCal: e.target.checked }); const n = await (await A()).calendarSweep(); toast(e.target.checked ? `앞으로 열릴 대회를 달력에 넣었습니다 (${n})` : '자동으로 넣은 🏀 대회 일정을 달력에서 뺐습니다'); } }),
          ' 앞으로 열릴 대회(취소·불참 제외)를 일정관리 달력에 🏀로 넣기 · 네이버 연동 중이면 네이버에도')),
      h('div', { class: 'hp-auto-row' }, h('b', null, '③ 유튜브'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!cfg.ytAuto, onchange: async e => { await saveCfg({ ytAuto: e.target.checked }); if (e.target.checked) ytNow(true); } }), ' 끝난 경기(3주 안) 영상을 하루 몇 번 찾아 붙이기'),
        h('button', { class: 'btn small ghost', onclick: () => ytNow(true) }, '지금 찾기')),
      cfg.ytNeed ? h('p', { class: 'error' }, '유튜브 권한이 없습니다. ‘지금 찾기’를 누르면 Google 로그인 창이 열립니다. ‘YouTube 계정 보기’ 권한을 허용해 주세요.') : null,
      logs.length ? h('details', { class: 'hp-howto' }, h('summary', null, '최근 자동 정리 기록'), h('ul', null, logs.map(l => h('li', { class: l.err ? 'error' : '' }, `${new Date(l.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${l.file ? l.file + ' · ' : ''}${l.err || l.msg || ''}`)))) : null].filter(Boolean));
    return box;
  }
  async function ytNow(interactive) {
    const A = await import('../hoopsauto.js');
    toast('유튜브에서 경기 영상을 찾고 있어요…');
    try {
      const r = await A.ytScan({ interactive, force: true });
      if (r.need) toast('유튜브 권한이 없어 찾지 못했습니다', 'err');
      else toast(r.tried ? `최근 경기 ${r.tried}개 중 영상 ${r.found}개${r.streams ? `, 전체 중계 ${r.streams}개` : ''}를 찾았습니다` : '영상을 찾을 최근 경기(3주 안, 영상 없는 것)가 없습니다');
    } catch (e) { toast(e.message, 'err'); }
    await load(); draw();
  }

  async function readFileText(f) {
    if (/\.zip$/i.test(f.name) || f.type === 'application/zip') {
      const JSZip = window.JSZip || await new Promise((res, rej) => { const saved = window.define; window.define = undefined; const sc = document.createElement('script'); sc.src = new URL('../../vendor/jszip/jszip.min.js', import.meta.url).href; sc.onload = () => { window.define = saved; res(window.JSZip); }; sc.onerror = () => { window.define = saved; rej(new Error('압축 파일을 풀 수 없습니다.')); }; document.head.append(sc); });
      if (!JSZip) throw new Error('압축 파일을 풀 수 없습니다. .txt 파일로 내보내 주세요.');
      const z = await JSZip.loadAsync(f);
      const txt = Object.values(z.files).filter(x => !x.dir && /\.txt$/i.test(x.name)).sort((a, b) => b._data.uncompressedSize - a._data.uncompressedSize)[0];
      if (!txt) throw new Error('압축 파일 안에 대화 내용(.txt)이 없습니다.');
      return await txt.async('string');
    }
    const buf = await f.arrayBuffer();
    let t = new TextDecoder('utf-8').decode(buf);
    if (/�/.test(t.slice(0, 2000))) { try { t = new TextDecoder('euc-kr').decode(buf); } catch { } }   // 오래된 PC 카톡
    return t;
  }

  // 예전 방식(규칙으로 바로 넣기)으로 들어간 카톡 항목과 그 달력 일정 지우기 → 다음 네이버 동기화 때 네이버에서도 지워짐
  const kakaoJunk = () => all.filter(r => r.src === 'kakao' && (r.kind === 'game' || r.kind === 'article') && !r.reviewed);
  async function cleanupKakao() {
    const junk = kakaoJunk();
    const sched = (await db.all('schedule')).filter(e => e.hoops && (junk.some(g => g.id === e.hoops) || !all.some(g => g.id === e.hoops)));
    if (!junk.length && !sched.length) { toast('지울 항목이 없습니다'); return; }
    if (!await confirmBox(`카톡에서 자동으로 넣었던 농구 항목 ${junk.length}개와 일정관리(달력)의 🏀 일정 ${sched.length}개를 지울까요?\n네이버 캘린더에 들어간 것도 다음 동기화 때 같이 지워집니다. (직접 넣거나 확인하고 저장한 것은 그대로 둡니다)`, '지우기', true)) return;
    for (const e of sched) await db.remove('schedule', e.id).catch(() => {});
    for (const g of junk) await db.remove(COL, g.id).catch(() => {});
    try {
      const nv = await import('../naver.js');
      const st = await nv.getState();
      if (st.enabled) {
        const { id, updatedAt, ...rest } = st;
        await db.put('settings', 'naver', { ...rest, allowMassDelete: true });   // 이번 한 번만 '많이 지움' 허용
        nv.syncNaver({ quiet: true });
      }
    } catch { }
    await saveCfg({ kakaoSeen: {} });   // 처음부터 다시 정리할 수 있게
    toast(`지웠습니다 (농구 ${junk.length}개, 달력 ${sched.length}개)`);
  }

  async function importKakao(file) {
    await load();
    const K = await import('../kakao.js');
    let parsed;
    try { parsed = K.parseChat(await readFileText(file)); } catch (e) { toast(e.message, 'err'); return; }
    if (!parsed.msgs.length) { toast('카톡 대화 형식을 알아보지 못했습니다. ‘텍스트만 보내기’로 내보낸 파일인지 확인해 주세요.', 'err'); return; }
    let room = parsed.room || (file.name.match(/Kakaotalk_Chat_(.+?)(\.zip|\.txt)?$/i) || [])[1] || file.name.replace(/\.(txt|zip|csv)$/i, '');
    const rooms = cfg.rooms || [];
    if (!rooms.includes(room)) {
      const nameIn = h('input', { type: 'text', value: room });
      const r = await dialog({ title: '이 대화방을 농구 대화방으로 지정할까요?', body: [h('p', null, `대화 ${parsed.msgs.length.toLocaleString()}개를 찾았습니다.`), h('label', { class: 'field' }, '대화방 이름', nameIn),
        h('p', { class: 'hint' }, '지정해 두면 다음부터 이 방 파일을 넣을 때 새 글만 골라 정리합니다.')],
        actions: [{ label: '취소', value: false }, { label: '지정하고 계속', kind: 'primary', value: true }] });
      if (!r) return;
      room = nameIn.value.trim() || room;
      await saveCfg({ rooms: [...rooms, room] });
    }
    // '어디까지 읽었는지'는 AI로 정리해 저장한 적이 있을 때만 씀 (예전 방식으로 넣고 지운 경우는 처음부터)
    let seen = all.some(r => r.room === room && r.reviewed) ? ((cfg.kakaoSeen || {})[room] || 0) : 0;
    const newest = Math.max(seen, ...parsed.msgs.map(m => m.ts));
    const AI = await import('../hoopsai.js');
    let tr = AI.transcript(parsed.msgs, seen);
    if (!tr.count && seen) {
      const again = await dialog({ title: '새 농구 글이 없습니다', body: [h('p', null, `이 대화방은 ${new Date(seen).toLocaleString('ko-KR')}까지 정리했습니다. 이 파일에는 그 뒤 새 글이 없어요.`)],
        actions: [{ label: '닫기', value: false }, { label: '처음부터 다시 정리', kind: 'primary', value: true }] });
      if (!again) return;
      seen = 0; tr = AI.transcript(parsed.msgs, 0);
    }
    if (!tr.count) { toast('농구 관련 글을 찾지 못했습니다', 'err'); return; }
    // 1) AI가 정리 (금액·보낼 내용은 다음 확인 창에서 보여 줌)
    const busy = h('div', { class: 'hp-busy' }, h('div', { class: 'spinner' }), h('p', null, `AI가 카톡 글 ${tr.count}개를 읽고 대회·경기 일정을 정리하고 있어요…`), h('small', { class: 'muted' }, '보통 20초~1분 걸립니다.'));
    let result;
    try {
      const { chat } = await import('../openai.js');
      const sys = AI.prompt(cfg, today());
      const q = `대화방: ${room}\n${tr.dropped ? `(앞부분 ${tr.dropped}개 글은 너무 길어서 뺐습니다)\n` : ''}${tr.text}`;
      body.replaceChildren(busy);
      const ans = await chat([{ role: 'system', content: sys }, { role: 'user', content: q }], null, { kind: 'chat', outHint: 6000 });
      result = AI.parseAnswer(ans);
    } catch (e) {
      draw();
      if (e && e.cancelled) { toast('취소했습니다'); return; }
      toast((e && e.message) || 'AI 정리에 실패했습니다', 'err');
      return;
    }
    draw();
    const links = K.extract(parsed.msgs, { since: seen }).links;
    await reviewAi(room, result, links, K.extract(parsed.msgs, { since: seen }).notes, newest, seen, tr);
  }

  // 2) 정리 결과 확인 → 고른 것만 저장
  async function reviewAi(room, res, links, kkNotes, newest, seen, tr) {
    const gs = games(), ts = tours();
    const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
    const sameTour = name => ts.find(t => norm(t.name) && (norm(t.name).includes(norm(name)) || norm(name).includes(norm(t.name))));
    const sameGame = g => gs.find(x => x.date === g.date && (x.time || '') === (g.time || '') && (norm(x.opponent) === norm(g.opponent) || !g.opponent || !x.opponent));
    const tRows = res.tournaments.map(t => ({ t, ex: sameTour(t.name), on: h('input', { type: 'checkbox', checked: true }) }));
    const gRows = res.games.map(g => ({ g, ex: sameGame(g), on: h('input', { type: 'checkbox', checked: g.status !== '취소' && g.status !== '미정' }) }));
    const aUrls = new Set(res.articles.map(a => a.url));
    const aRows = [...res.articles.map(a => ({ ...a, ai: true })), ...links.filter(l => !aUrls.has(l.url)).map(l => ({ url: l.url, title: l.note, type: l.kind, date: ymd(new Date(l.ts)) }))]
      .filter(a => !news().some(x => x.url === a.url)).map(a => ({ a, on: h('input', { type: 'checkbox', checked: !!a.ai }) }));
    const toSched = h('input', { type: 'checkbox', checked: false });
    const keepNotes = h('input', { type: 'checkbox', checked: true });
    const gLine = ({ g, ex, on }) => h('label', { class: 'hp-rv' + (g.status === '취소' ? ' cancel' : '') }, on,
      h('span', null, h('b', null, `${fmtDate(g.date)}${g.time ? ' ' + g.time : ''}`), ' ', h('i', { class: 'hp-st st-' + g.status }, g.status), ex ? h('i', { class: 'hp-dup' }, '이미 있음 → 내용 맞춤') : null, h('br'),
        h('span', null, [g.title || (g.opponent ? 'vs ' + g.opponent : g.type), g.round, g.place, g.us !== '' && g.them !== '' ? `${g.us}:${g.them}` : ''].filter(Boolean).join(' · ')),
        g.memo ? h('small', null, g.memo) : null));
    const byTour = new Map(); gRows.forEach(r => { const k = r.g.tournament || ''; if (!byTour.has(k)) byTour.set(k, []); byTour.get(k).push(r); });
    const body = h('div', { class: 'hp-review' },
      h('p', { class: 'muted' }, `${room} · 글 ${tr.count}개를 AI가 정리했습니다${seen ? ` (지난번 ${new Date(seen).toLocaleDateString('ko-KR')} 이후)` : ''}. 맞는 것만 체크해 저장하세요. 틀린 건 저장한 뒤 눌러서 고칠 수 있어요.`),
      tRows.length ? [h('h3', null, `대회 ${tRows.length}`), ...tRows.map(({ t, ex, on }) => h('div', { class: 'hp-rv-group' },
        h('label', { class: 'hp-rv hp-rv-tour' }, on, h('span', null, h('b', null, '🏆 ' + t.name), ex ? h('i', { class: 'hp-dup' }, '이미 있음 → 내용 맞춤') : null, h('br'),
          h('span', null, [t.start && t.end && t.end !== t.start ? `${t.start} ~ ${t.end}` : t.start, t.region, t.venue, t.division, t.result].filter(Boolean).join(' · ')), t.memo ? h('small', null, t.memo) : null)),
        ...(byTour.get(t.name) || []).map(gLine)))] : null,
      (byTour.get('') || []).length ? [h('h3', null, '대회 밖 경기·연습'), ...byTour.get('').map(gLine)] : null,
      ...[...byTour].filter(([k]) => k && !tRows.some(r => r.t.name === k)).map(([k, l]) => [h('h3', null, k), ...l.map(gLine)]),
      aRows.length ? [h('h3', null, `기사·영상 ${aRows.length}`), ...aRows.map(({ a, on }) => h('label', { class: 'hp-rv' }, on, h('span', null, h('b', null, a.type), ' ', a.title || '', h('br'), h('span', { class: 'hp-url' }, a.url))))] : null,
      !tRows.length && !gRows.length && !aRows.length ? h('p', null, '새로 정리할 대회·경기가 없습니다.') : null,
      h('label', { class: 'check' }, keepNotes, ` 농구 글 ${kkNotes.length}개를 ‘카톡에서 모은 글’에 보관 (검색용)`),
      gRows.length ? h('label', { class: 'check' }, toSched, ' 고른 경기를 일정관리 달력에도 넣기 (네이버 캘린더와 연동 중이면 네이버에도 들어갑니다)') : null);
    const ok = await dialog({ title: 'AI가 정리한 농구 일정', wide: true, body, actions: [{ label: '취소', value: false }, { label: '고른 것 저장', kind: 'primary', value: true }] });
    if (!ok) return;
    let n = 0;
    const tourId = {};
    for (const { t, ex, on } of tRows) {
      if (!on.checked) continue;
      if (ex) { const { id, updatedAt, ...k } = ex; await db.put(COL, ex.id, { ...k, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v)), name: ex.name }); tourId[t.name] = ex.id; }
      else { const id = uid(); await db.put(COL, id, { kind: 'tour', ...t, src: 'kakao', reviewed: true }); tourId[t.name] = id; }
      n++;
    }
    for (const { g, ex, on } of gRows) {
      if (!on.checked) continue;
      const tid = g.tournament ? (tourId[g.tournament] || (sameTour(g.tournament) || {}).id || '') : '';
      const rec = { kind: 'game', type: g.type, date: g.date, time: g.time, title: g.title, opponent: g.opponent, round: g.round, place: g.place, region: g.region,
        us: g.us, them: g.them, status: g.status, memo: g.memo, tourId: tid, tourName: tid ? '' : g.tournament, src: 'kakao', room, reviewed: true };
      if (ex) {
        const { id, updatedAt, ...k } = ex;
        const merged = { ...k, ...Object.fromEntries(Object.entries(rec).filter(([, v]) => v !== '' && v != null)) };
        merged.schedId = toSched.checked ? await syncSchedule(ex.id, merged, true, ex.schedId) : ex.schedId || '';
        await db.put(COL, ex.id, merged);
      } else {
        const id = uid();
        rec.stats = {};
        rec.schedId = toSched.checked ? await syncSchedule(id, rec, true) : '';
        await db.put(COL, id, rec);
      }
      n++;
    }
    for (const { a, on } of aRows) {
      if (!on.checked) continue;
      const host = (a.url.match(/^https?:\/\/(?:www\.|m\.|n\.)?([^/]+)/) || [])[1] || '';
      await db.put(COL, uid(), { kind: 'article', type: a.type, url: a.url, title: a.title || host, outlet: /youtu/.test(host) ? '유튜브' : host, date: a.date, src: 'kakao', reviewed: true });
      n++;
    }
    if (keepNotes.checked) {
      const have = new Set(notes().map(z => z.ts + '|' + z.who));
      for (const z of kkNotes) { if (have.has(z.ts + '|' + z.who)) continue; await db.put(COL, uid(), { kind: 'note', ts: z.ts, who: z.who, text: z.text.slice(0, 2000), room }); }
    }
    await saveCfg({ kakaoSeen: { ...(cfg.kakaoSeen || {}), [room]: newest } });
    toast(n ? `${n}개를 저장했습니다` : '정리했습니다');
    tab = 'home'; drawTabs(); draw();
  }

  // ---------- 시작 ----------
  let bulk = false, bulkMedia = false, chT = 0;
  const onChange = ev => {
    if (ev.detail.col !== COL && !(ev.detail.col === 'settings' && ev.detail.id === 'hoops') && ev.detail.col !== 'media') return;
    if (bulk || (bulkMedia && ev.detail.col === 'media')) return;
    clearTimeout(chT); chT = setTimeout(async () => { await load(); if (tab !== 'media') await hoopsMedia(); drawHead(); draw(); }, 250);
  };
  db.events.addEventListener('change', onChange);
  await load(); await hoopsMedia(); drawHead(); drawTabs(); await draw();
  return {
    open: p => { if (p && TABS.some(t => t[0] === p)) { tab = p; drawTabs(); draw(); } },
    cleanup: () => { db.events.removeEventListener('change', onChange); blobUrls.forEach(u => URL.revokeObjectURL(u)); }
  };
}
