import { h, uid, dialog, confirmBox, copyText, toast } from '../util.js';
import * as db from '../db.js';
import * as vault from '../vault.js';
import * as sync from '../sync.js';
import { native } from '../native.js';

export async function mount(root) {
  const head = h('div', { class: 'view-head' }, h('h1', null, '계정정보'));
  const body = h('div', { class: 'pad' });
  root.append(head, body);

  const draw = async () => {
    if (!await vault.exists()) {
      // Make sure another device hasn't already created the vault before starting a new one.
      await sync.syncNow().catch(() => {});
    }
    if (!await vault.exists()) return drawCreate();
    if (!vault.isOpen()) return drawUnlock();
    if (vault.autoUnlocked) return drawUnlock(true);   // auto-login device: password once before showing accounts
    drawTiles();
  };

  function drawCreate() {
    const pw = h('input', { type: 'password', autocomplete: 'new-password' });
    const pw2 = h('input', { type: 'password', autocomplete: 'new-password' });
    const err = h('p', { class: 'error' });
    head.replaceChildren(h('h1', null, '계정정보'));
    body.replaceChildren(h('div', { class: 'gate-card', style: { maxWidth: '460px' } },
      h('h2', { style: { margin: 0 } }, '비밀번호 만들기'),
      h('p', { class: 'muted', style: { margin: 0 } }, '계정정보는 MY AIDE 비밀번호로 암호화된 뒤 저장됩니다.'),
      h('label', { class: 'field' }, '비밀번호 (6자 이상)', pw), h('label', { class: 'field' }, '한 번 더', pw2), err,
      h('button', { class: 'btn primary', onclick: async () => {
        if (pw.value !== pw2.value) { err.textContent = '두 암호가 다릅니다.'; return; }
        try { await vault.create(pw.value); draw(); } catch (e) { err.textContent = e.message; }
      } }, '비밀번호 만들기')));
    pw.focus();
  }

  function drawUnlock(recheck) {
    const pw = h('input', { type: 'password', autocomplete: 'current-password' });
    const err = h('p', { class: 'error' });
    const go = async () => { err.textContent = '확인 중…'; try { if (recheck) await vault.confirmPassword(pw.value); else await vault.unlock(pw.value); draw(); } catch (e) { err.textContent = e.message; pw.select(); } };
    pw.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    head.replaceChildren(h('h1', null, '계정정보'));
    body.replaceChildren(h('div', { class: 'gate-card', style: { maxWidth: '420px' } },
      h('h2', { style: { margin: 0 } }, recheck ? '본인 확인' : '잠겨 있습니다'),
      recheck ? h('p', { class: 'hint', style: { margin: 0 } }, '자동 로그인된 기기라서 계정정보를 열 때는 비밀번호를 한 번 더 확인합니다.') : null,
      h('label', { class: 'field' }, 'MY AIDE 비밀번호', pw), err,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: go }, '열기')),
      h('p', { class: 'hint' }, '비밀번호를 잊었다면 잠금 후 로그인 화면의 ‘비밀번호를 잊었어요’를 누르세요.')));
    pw.focus();
  }

  // 보기 방식: 'tiles'(카드) / 'list'(한 줄씩, 간단히). 바탕화면 위젯은 항상 간단히.
  const inWidget = document.body.classList.contains('widget');
  let viewMode = inWidget ? 'list' : (localStorage.getItem('myaide.accView') || 'tiles');
  let ordering = false;
  // 업무용 / 개인용 구분 (예전 계정은 구분이 없으면 업무용으로 봄)
  const kindOf = a => a.kind === '개인' ? '개인' : '업무';
  let kindFilt = localStorage.getItem('myaide.accKind' + (inWidget ? '.w' : '')) || '전체';
  let shownNow = [];
  let items = [];
  let lastQ = '';

  async function loadItems() {
    const rows = await db.all('accounts');
    const list = [];
    for (const r of rows) { try { list.push({ id: r.id, ...(await vault.open(r.box)) }); } catch { list.push({ id: r.id, name: '(열 수 없는 항목)', broken: true }); } }
    const ord = ((await db.get('settings', 'accountsOrder')) || {}).ids || [];
    const pos = new Map(ord.map((id, i) => [id, i]));
    // 순서를 정한 계정이 먼저, 나머지(새로 추가한 것)는 이름순으로 뒤에
    list.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e6) - (pos.has(b.id) ? pos.get(b.id) : 1e6) || (a.name || '').localeCompare(b.name || '', 'ko'));
    items = list;
  }
  const saveOrder = () => db.put('settings', 'accountsOrder', { ids: items.map(i => i.id) });

  async function drawTiles() {
    await loadItems();
    const search = h('input', { type: 'search', placeholder: '계정 검색', value: lastQ, class: 'acc-search' });
    const modeBtn = inWidget ? null : h('button', { class: 'btn small', title: '보기 방식 바꾸기', onclick: () => {
      viewMode = viewMode === 'list' ? 'tiles' : 'list'; try { localStorage.setItem('myaide.accView', viewMode); } catch { } drawTiles();
    } }, viewMode === 'list' ? '카드로 보기' : '간단히 보기');
    const orderBtn = h('button', { class: 'btn small' + (ordering ? ' primary' : ''), onclick: () => { ordering = !ordering; drawTiles(); } }, ordering ? '순서 완료' : '순서 바꾸기');
    head.replaceChildren(...[h('h1', null, '계정정보'), search, modeBtn, viewMode === 'list' ? null : orderBtn,
      inWidget ? null : h('button', { class: 'btn small', onclick: () => { vault.lock(); } }, '잠그기'),
      h('button', { class: 'btn small primary', onclick: () => edit(null) }, inWidget ? '+ 추가' : '+ 계정 추가')].filter(Boolean));
    head.classList.toggle('acc-head', true);
    if (viewMode === 'list') ordering = false;
    const seg = h('div', { class: 'seg acc-kind' });
    const grid = h('div', { class: viewMode === 'list' || ordering ? 'acc-list' : 'tiles' });
    const render = () => {
      lastQ = search.value;
      const q = search.value.trim().toLowerCase();
      [...seg.children].forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === kindFilt)));
      const shown = items.filter(i => (kindFilt === '전체' || kindOf(i) === kindFilt) && (!q || [i.name, i.user, i.url, i.memo].some(v => (v || '').toLowerCase().includes(q))));
      shownNow = shown;
      const make = ordering ? orderRow : (viewMode === 'list' ? row : tile);
      grid.replaceChildren(...(shown.length ? shown.map((a, i) => make(a, i, !q)) : [h('div', { class: 'empty' }, h('b', null, q ? '찾는 계정이 없습니다' : '저장한 계정이 없습니다'), q ? '' : '‘+ 계정 추가’로 자주 쓰는 사이트와 프로그램 계정을 모아 두세요.')]));
    };
    search.addEventListener('input', render);
    refreshRows = render;
    const cnt = k => k === '전체' ? items.length : items.filter(i => kindOf(i) === k).length;
    seg.replaceChildren(...['전체', '업무', '개인'].map(k => h('button', { type: 'button', 'data-k': k, onclick: () => {
      kindFilt = k; try { localStorage.setItem('myaide.accKind' + (inWidget ? '.w' : ''), k); } catch { } render();
    } }, k === '전체' ? `전체 ${cnt(k)}` : `${k}용 ${cnt(k)}`)));
    body.replaceChildren(...[ordering ? h('p', { class: 'hint', style: { marginBottom: '10px' } }, '▲ ▼ 를 눌러 순서를 바꾸세요. 바꾼 순서는 모든 기기와 위젯에 똑같이 적용됩니다.')
      : (viewMode === 'list' && !inWidget ? h('p', { class: 'hint', style: { marginBottom: '10px' } }, '이름을 누르면 버튼이 나옵니다. 끌어서 순서를 바꿀 수 있습니다' + (native.available ? '.' : '. 프로그램 실행은 Windows 앱에서 쓸 수 있습니다.'))
        : (!native.available && !inWidget ? h('p', { class: 'hint', style: { marginBottom: '14px' } }, '프로그램 실행은 Windows 앱에서 쓸 수 있습니다.') : null)), seg, grid].filter(Boolean));
    render();
  }

  // 보이는 목록(구분·검색 적용) 안에서 from → to로 옮기고, 전체 순서의 같은 자리들에 다시 채움.
  const reorderShown = async (from, to) => {
    const sub = [...shownNow];
    if (from < 0 || to < 0 || from >= sub.length || to >= sub.length || from === to) return;
    const [m] = sub.splice(from, 1); sub.splice(to, 0, m);
    const ids = new Set(sub.map(x => x.id));
    const slots = items.map((x, k) => ids.has(x.id) ? k : -1).filter(k => k >= 0);
    slots.forEach((k, n) => { items[k] = sub[n]; });
    await saveOrder();
  };
  const move = async (a, d) => {
    const i = shownNow.findIndex(x => x.id === a.id);
    await reorderShown(i, i + d);
  };
  const orderRow = a => h('div', { class: 'acc-row ordering' },
    h('span', { class: 'fav' }, (a.name || '?').slice(0, 1).toUpperCase()),
    h('div', { class: 'acc-txt' }, h('b', null, a.name || '이름 없음')),
    h('div', { class: 'acc-acts' },
      h('button', { class: 'ibtn', title: '위로', 'aria-label': (a.name || '') + ' 위로', onclick: () => move(a, -1) }, '▲'),
      h('button', { class: 'ibtn', title: '아래로', 'aria-label': (a.name || '') + ' 아래로', onclick: () => move(a, 1) }, '▼')));

  // 폴더가 연결돼 있으면 Windows 앱이 그 안의 실행 파일 목록을 돌려준다 → 하나 고르면 실행하고, 다음부터 바로 실행되도록 그 파일로 바꿔 저장.
  const runProgram = async a => {
    if (!a.program && !a.exe) return;
    try {
      const r = await native.call('shell.run', { path: a.program || '', name: a.exe || '' });
      if (r && Array.isArray(r.choose)) {
        const pick = await dialog({
          title: '어떤 프로그램을 실행할까요?',
          body: [h('p', { class: 'muted' }, '연결된 경로가 폴더라서 안에 있는 프로그램을 찾았습니다. 고른 프로그램이 이 계정에 저장되어 다음부터는 바로 실행됩니다.')],
          actions: [{ label: '취소', value: null }, ...r.choose.map(c => ({ label: c.name, kind: 'primary', value: c.path }))]
        });
        if (!pick || typeof pick !== 'string') return;
        await native.call('shell.run', { path: pick });
        const exe = pick.split(/[\\/]/).pop().replace(/\.(lnk|exe|url|appref-ms|bat|cmd)$/i, '');
        await db.put('accounts', a.id, { box: await vault.seal({ ...stripId(a), exe }) });
        toast('실행했습니다. 다음부터 이 프로그램이 바로 실행됩니다');
        return;
      }
      toast('‘' + (a.name || '프로그램') + '’을 실행했습니다');
    } catch (e) { toast(e.message, 'err'); }
  };
  const stripId = a => { const { id, broken, ...rest } = a; return rest; };
  const copyPw = a => { copyText(a.password, '비밀번호를 복사했습니다 (30초 뒤 지워짐)'); clearLater(a.password); };
  const del = async a => { if (await confirmBox(`‘${a.name || '이름 없음'}’ 계정을 삭제할까요? 저장한 아이디·비밀번호가 모든 기기에서 지워집니다.`, '삭제', true)) { await db.remove('accounts', a.id); toast('삭제했습니다'); } };
  const SVG = {
    site: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    run: '<path d="M8 5.5v13l10.5-6.5z"/>',
    user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20c.9-3.6 3.6-5.6 7.2-5.6s6.3 2 7.2 5.6"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16.5 6.5l2.5 2.5M14 9l2 2"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    del: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>'
  };
  const ib = (k, label, fn, cls = '') => {
    const b = h('button', { class: 'ibtn ' + cls, title: label, 'aria-label': label, onclick: fn });
    b.innerHTML = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG[k]}</svg>`;
    return b;
  };
  // 간단히 보기: 순번 + 이름 한 줄. 누르면 아이디와 버튼이 펼쳐짐. 끌어서 순서 바꾸기.
  let openId = null;
  const row = (a, i, canDrag) => {
    const open = openId === a.id;
    const el = h('div', { class: 'acc-row' + (open ? ' open' : ''), 'data-id': a.id },
      h('div', { class: 'acc-line', role: 'button', tabindex: 0, 'aria-expanded': String(open), title: canDrag ? '누르면 열림 · 끌어서 순서 바꾸기' : '',
        onclick: () => { if (el.dataset.dragged) { delete el.dataset.dragged; return; } openId = open ? null : a.id; refreshRows(); },
        onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openId = open ? null : a.id; refreshRows(); } } },
        h('span', { class: 'acc-no' }, String(i + 1)),
        h('b', { class: 'acc-name' }, a.name || '이름 없음'),
        kindFilt === '전체' ? h('span', { class: 'acc-tag k' + (kindOf(a) === '개인' ? 'p' : 'w') }, kindOf(a)) : null,
        h('span', { class: 'acc-chev', 'aria-hidden': 'true' }, open ? '▴' : '▾')),
      open ? h('div', { class: 'acc-more' },
        a.user ? h('div', { class: 'acc-user' }, a.user) : null,
        a.memo ? h('div', { class: 'acc-memo' }, a.memo) : null,
        h('div', { class: 'acc-btns' }, ...[
          a.url ? h('button', { class: 'btn small', onclick: () => window.open(a.url, '_blank', 'noopener') }, '사이트 열기') : null,
          (a.program || a.exe) && native.available ? h('button', { class: 'btn small', onclick: () => runProgram(a) }, '프로그램 실행') : null,
          a.user ? h('button', { class: 'btn small', onclick: () => copyText(a.user, '아이디를 복사했습니다') }, '아이디 복사') : null,
          a.password ? h('button', { class: 'btn small', onclick: () => copyPw(a) }, '비밀번호 복사') : null,
          h('button', { class: 'btn small ghost', onclick: () => edit(a) }, '편집'),
          h('button', { class: 'btn small ghost danger', onclick: () => del(a) }, '삭제')].filter(Boolean))) : null);
    if (canDrag) dragify(el, el.firstChild);
    return el;
  };
  let refreshRows = () => drawTiles();

  // 끌어서 순서 바꾸기. 마우스는 6px 이상 움직이면, 터치는 0.35초 누르고 있으면 시작.
  function dragify(el, handle) {
    let st = null;
    const rowsNow = () => [...el.parentElement.querySelectorAll('.acc-row')];
    const begin = y => {
      st.on = true; el.classList.add('dragging');
      st.rows = rowsNow(); st.from = st.rows.indexOf(el); st.mids = st.rows.map(r => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; });
      st.startY = y; st.h = el.getBoundingClientRect().height + 4;
    };
    const moveTo = y => {
      const dy = y - st.startY;
      el.style.transform = `translateY(${dy}px)`;
      const mid = st.mids[st.from] + dy;
      let to = st.from;
      while (to < st.mids.length - 1 && mid > st.mids[to + 1]) to++;
      while (to > 0 && mid < st.mids[to - 1]) to--;
      st.to = to;
      st.rows.forEach((r, k) => { if (r === el) return; let off = 0; if (st.from < to && k > st.from && k <= to) off = -st.h; if (st.from > to && k < st.from && k >= to) off = st.h; r.style.transform = off ? `translateY(${off}px)` : ''; });
    };
    const finish = async () => {
      const s0 = st; st = null;
      window.removeEventListener('touchmove', block, { passive: false });
      clearTimeout(s0 && s0.timer);
      if (!s0 || !s0.on) return;
      el.dataset.dragged = '1'; setTimeout(() => delete el.dataset.dragged, 50);
      el.classList.remove('dragging');
      s0.rows.forEach(r => r.style.transform = '');
      if (s0.to == null || s0.to === s0.from) return;
      await reorderShown(s0.from, s0.to);
      drawTiles();
    };
    const block = e => { if (st && st.on) e.preventDefault(); };
    handle.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      st = { y0: e.clientY, on: false, touch: e.pointerType !== 'mouse' };
      if (st.touch) {
        window.addEventListener('touchmove', block, { passive: false });
        st.timer = setTimeout(() => { if (st) { begin(st.y0); navigator.vibrate?.(15); } }, 350);
      }
    });
    handle.addEventListener('pointermove', e => {
      if (!st) return;
      if (!st.on) {
        if (st.touch) { if (Math.abs(e.clientY - st.y0) > 8) { clearTimeout(st.timer); window.removeEventListener('touchmove', block, { passive: false }); st = null; } return; }
        if (Math.abs(e.clientY - st.y0) < 6) return;
        begin(st.y0); handle.setPointerCapture(e.pointerId);
      }
      moveTo(e.clientY);
    });
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
  }

  const tile = a => h('div', { class: 'tile' },
    h('div', { class: 'name' }, h('span', { class: 'fav' }, (a.name || '?').slice(0, 1).toUpperCase()), a.name || '이름 없음',
      h('span', { class: 'acc-tag k' + (kindOf(a) === '개인' ? 'p' : 'w') }, kindOf(a))),
    a.user ? h('div', { class: 'user' }, a.user) : null,
    a.memo ? h('div', { class: 'muted', style: { fontSize: '13px' } }, a.memo) : null,
    h('div', { class: 'acts' },
      a.url ? h('button', { class: 'btn small', onclick: () => window.open(a.url, '_blank', 'noopener') }, '사이트 열기') : null,
      (a.program || a.exe) && native.available ? h('button', { class: 'btn small', onclick: () => runProgram(a) }, '프로그램 실행') : null,
      a.user ? h('button', { class: 'btn small', onclick: () => copyText(a.user, '아이디를 복사했습니다') }, '아이디 복사') : null,
      a.password ? h('button', { class: 'btn small', onclick: () => copyPw(a) }, '비밀번호 복사') : null,
      h('button', { class: 'btn small ghost', onclick: () => edit(a) }, '편집'),
      h('button', { class: 'btn small ghost danger', onclick: () => del(a) }, '삭제')));

  const clearLater = pw => setTimeout(async () => {
    try { if (await navigator.clipboard.readText() === pw) await navigator.clipboard.writeText(''); } catch {}
  }, 30000);

  async function edit(a) {
    const f = { name: '', user: '', password: '', url: '', program: '', exe: '', memo: '', ...(a || {}) };
    let kind = a ? kindOf(a) : (kindFilt === '개인' ? '개인' : '업무');
    const kindSeg = h('div', { class: 'seg' }, ...['업무', '개인'].map(k => h('button', { type: 'button', 'data-k': k, 'aria-pressed': String(k === kind), onclick: () => {
      kind = k; [...kindSeg.children].forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === k)));
    } }, k + '용')));
    const name = h('input', { type: 'text', value: f.name, placeholder: '예: SAP, 사내 메일, 네이버' });
    const user = h('input', { type: 'text', value: f.user, autocomplete: 'off' });
    const pw = h('input', { type: 'password', value: f.password, autocomplete: 'new-password' });
    const show = h('button', { class: 'btn small', type: 'button', onclick: () => { pw.type = pw.type === 'password' ? 'text' : 'password'; show.textContent = pw.type === 'password' ? '보기' : '숨기기'; } }, '보기');
    const url = h('input', { type: 'url', value: f.url, placeholder: 'https://' });
    const program = h('input', { type: 'text', value: f.program, placeholder: 'C:\\Program Files\\…\\app.exe, 바로가기(.lnk) 또는 폴더' });
    const exe = h('input', { type: 'text', value: f.exe, placeholder: '예: SAP Logon, saplogon.exe' });
    const pick = native.available ? h('button', { class: 'btn small', type: 'button', onclick: async () => { const p = await native.call('shell.pickProgram').catch(() => null); if (p) program.value = p; } }, '찾아보기') : null;
    const memo = h('textarea', { rows: 2 }, f.memo);
    const err = h('p', { class: 'error' });
    const r = await dialog({
      title: a ? '계정 편집' : '계정 추가',
      body: [h('div', { class: 'field' }, '구분', kindSeg), h('label', { class: 'field' }, '이름', name), h('label', { class: 'field' }, '아이디 또는 이메일', user),
        h('label', { class: 'field' }, '비밀번호', h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, pw, show)),
        h('label', { class: 'field' }, '웹사이트 주소 (선택)', url),
        h('label', { class: 'field' }, '프로그램 또는 바로가기 (선택, Windows 앱)', h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, program, pick)),
        h('label', { class: 'field' }, '실행 파일 이름 (선택)', exe,
          h('span', { class: 'hint' }, '이름만 적어도 위 폴더 → 시작 메뉴 → 바탕화면에서 찾아 바로 실행합니다.')),
        h('label', { class: 'field' }, '참고 메모', memo), err],
      onOpen: () => name.focus(),
      actions: [
        a ? { label: '삭제', kind: 'danger', run: async close => { if (await confirmBox(`‘${f.name}’ 계정을 삭제할까요?`, '삭제', true)) { await db.remove('accounts', a.id); close('x'); } return false; } } : null,
        { label: '취소' },
        { label: '저장', kind: 'primary', value: 'ok', run: async () => {
          if (!name.value.trim()) { err.textContent = '이름을 입력해 주세요.'; return false; }
          let u = url.value.trim(); if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
          await db.put('accounts', a ? a.id : uid(), { box: await vault.seal({ name: name.value.trim(), user: user.value.trim(), password: pw.value, url: u, program: program.value.trim(), exe: exe.value.trim(), kind, memo: memo.value.trim() }) });
        } }
      ].filter(Boolean)
    });
    if (r === 'ok') toast('저장했습니다');
    if (r === 'ok' || r === 'x') drawTiles();
  }

  const onChange = e => { if ((['accounts', 'vault'].includes(e.detail.col) || (e.detail.col === 'settings' && e.detail.id === 'accountsOrder')) && vault.isOpen() && !vault.autoUnlocked && !document.querySelector('dialog[open]')) drawTiles(); };
  const onVault = () => draw();
  db.events.addEventListener('change', onChange);
  vault.vaultEvents.addEventListener('change', onVault);
  await draw();
  return { cleanup: () => { db.events.removeEventListener('change', onChange); vault.vaultEvents.removeEventListener('change', onVault); } };
}
