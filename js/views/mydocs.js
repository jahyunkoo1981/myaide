// 개인정보: 신분증·여권·자동차·건강·학교 서류 스캔과 번호를 암호화해 보관. 비밀번호 + 인증 앱 코드로만 열림.
import { h, uid, dialog, confirmBox, copyText, toast, today } from '../util.js';
import * as db from '../db.js';
import * as sync from '../sync.js';
import * as vault from '../vault.js';
import * as M from '../mydocs.js';

const COL = 'mydocs';
export const CATS = ['신분증', '여권', '운전면허', '자동차', '건강·의료', '학교', '보험', '금융', '기타'];
const WHO = ['본인', '배우자', '자녀', '부모', '기타'];
const MAX_FILE = 25 * 1024 * 1024;

export async function mount(root) {
  const head = h('div', { class: 'view-head' }, h('h1', null, '개인정보'));
  const body = h('div', { class: 'pad md-pad' });
  root.append(head, body);
  let items = [], filt = { who: '', cat: '', q: '' }, urls = [];
  const freeUrls = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };

  const draw = async () => {
    freeUrls();
    if (!await vault.exists()) return drawMsg('먼저 MY AIDE 비밀번호를 만들어 주세요. (계정정보 메뉴에서 만들 수 있습니다)');
    if (!M.isOpen()) return (await M.isSetUp()) ? drawUnlock() : drawSetup();
    await load();
    drawList();
  };
  const drawMsg = t => { head.replaceChildren(h('h1', null, '개인정보')); body.replaceChildren(h('p', { class: 'muted' }, t)); };

  // ---------- 처음 설정 ----------
  function drawSetup() {
    head.replaceChildren(h('h1', null, '개인정보'));
    const pw = h('input', { type: 'password', autocomplete: 'current-password' });
    const err = h('p', { class: 'error' });
    body.replaceChildren(h('div', { class: 'gate-card md-gate' },
      h('h2', null, '개인정보 보관함 만들기'),
      h('p', { class: 'muted' }, '주민번호·여권·자동차등록증·건강기록·성적표 같은 스캔 파일과 번호를 암호화해 보관합니다. 열 때마다 MY AIDE 비밀번호와 휴대폰 인증 앱의 6자리 코드가 필요합니다.'),
      h('ol', { class: 'md-steps' },
        h('li', null, '휴대폰에 인증 앱을 설치합니다 (Google Authenticator, Microsoft Authenticator 등 무료).'),
        h('li', null, '아래에 MY AIDE 비밀번호를 넣고 다음을 누릅니다.'),
        h('li', null, '화면의 QR 코드를 인증 앱으로 찍고, 앱에 뜬 6자리 숫자를 넣습니다.')),
      h('label', { class: 'field' }, 'MY AIDE 비밀번호', pw), err,
      h('button', { class: 'btn primary', onclick: async () => {
        try { await sync.syncNow().catch(() => {}); if (await M.isSetUp()) return draw(); showQr(await M.beginSetup(pw.value)); }
        catch (e) { err.textContent = e.message; }
      } }, '다음')));
    pw.focus();
  }

  async function showQr(secret, again = false) {
    const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, placeholder: '000000', class: 'md-code' });
    const err = h('p', { class: 'error' });
    const box = h('div', { class: 'md-qr' });
    const { default: qrcode } = await import('../../vendor/qrcode-generator.mjs');
    const q = qrcode(0, 'M'); q.addData(M.otpauthUrl(secret)); q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
    const done = async () => {
      try {
        const codes = again ? await M.resetAuthenticator(secret, code.value) : await M.finishSetup(secret, code.value);
        await showRecovery(codes);
        draw();
      } catch (e) { err.textContent = e.message; }
    };
    code.addEventListener('keydown', e => { if (e.key === 'Enter') done(); });
    const card = h('div', { class: 'gate-card md-gate' },
      h('h2', null, again ? '인증 앱 다시 등록' : '인증 앱 등록'),
      h('p', { class: 'muted' }, '인증 앱에서 + → QR 코드 스캔으로 아래를 찍으세요. 이 폰에서 보고 있다면 "키 직접 입력"에 아래 글자를 넣으면 됩니다.'),
      box,
      h('div', { class: 'md-secret' }, h('span', { class: 'mono' }, secret.replace(/(.{4})/g, '$1 ').trim()),
        h('button', { class: 'btn small', onclick: () => { copyText(secret); toast('키를 복사했습니다'); } }, '키 복사')),
      h('label', { class: 'field' }, '인증 앱에 뜬 6자리', code), err,
      h('div', { class: 'row' }, again ? h('button', { class: 'btn', onclick: () => drawList() }, '취소') : null, h('button', { class: 'btn primary', onclick: done }, '확인')));
    body.replaceChildren(card);
    code.focus();
  }

  async function showRecovery(codes) {
    await dialog({
      title: '복구 코드 — 꼭 따로 보관하세요',
      body: [h('p', null, '휴대폰을 잃어버리면 인증 앱 코드 대신 아래 코드를 하나씩 쓸 수 있습니다. 각 코드는 한 번만 쓸 수 있고, 지금 이 화면에서만 보입니다. 종이에 적어 두세요.'),
        h('div', { class: 'md-rec' }, codes.map(c => h('span', { class: 'mono' }, c))),
        h('button', { class: 'btn small', onclick: () => { copyText(codes.join('\n')); toast('복사했습니다'); } }, '복사')],
      actions: [{ label: '적어 두었습니다', kind: 'primary', value: true }]
    });
  }

  // ---------- 잠금 화면 ----------
  function drawUnlock() {
    head.replaceChildren(h('h1', null, '개인정보'));
    const pw = h('input', { type: 'password', autocomplete: 'current-password' });
    const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 11, placeholder: '000000', class: 'md-code' });
    const err = h('p', { class: 'error' });
    const go = async () => {
      err.textContent = '';
      btn.disabled = true;
      try { await M.unlock(pw.value, code.value); draw(); }
      catch (e) { err.textContent = e.message; code.value = ''; btn.disabled = false; }
    };
    const btn = h('button', { class: 'btn primary', onclick: go }, '열기');
    pw.addEventListener('keydown', e => { if (e.key === 'Enter') code.focus(); });
    code.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    body.replaceChildren(h('div', { class: 'gate-card md-gate' },
      h('div', { class: 'md-lock' }, '🔒'),
      h('h2', null, '개인정보는 잠겨 있습니다'),
      h('p', { class: 'muted' }, 'MY AIDE 비밀번호와 휴대폰 인증 앱의 6자리 코드를 넣어 주세요.'),
      h('label', { class: 'field' }, '비밀번호', pw),
      h('label', { class: 'field' }, '인증 코드 (6자리)', code), err, btn,
      h('p', { class: 'hint' }, '휴대폰을 잃어버렸으면 인증 코드 칸에 복구 코드(00000-00000)를 넣으세요.')));
    pw.focus();
  }

  // ---------- 목록 ----------
  async function load() {
    const rows = await db.all(COL);
    items = [];
    for (const r of rows) {
      try { items.push({ id: r.id, updatedAt: r.updatedAt, ...(await M.unseal(r.box)) }); }
      catch { items.push({ id: r.id, broken: true, title: '열 수 없는 항목', cat: '기타', files: [] }); }
    }
    items.sort((a, b) => (a.who || '').localeCompare(b.who || '') || CATS.indexOf(a.cat) - CATS.indexOf(b.cat) || (a.title || '').localeCompare(b.title || ''));
  }

  function drawList() {
    freeUrls();
    head.replaceChildren(h('h1', null, '개인정보'), h('div', { class: 'grow' }),
      h('button', { class: 'btn primary small', onclick: () => edit() }, '+ 추가'),
      h('button', { class: 'btn small', onclick: () => manage() }, '보안 설정'),
      h('button', { class: 'btn small', onclick: () => { M.lock(); } }, '🔒 잠그기'));
    const whos = [...new Set(items.map(i => i.who).filter(Boolean))];
    const chips = (label, key, vals) => vals.length > 1 ? h('div', { class: 'md-chips' }, h('span', { class: 'muted' }, label),
      ['', ...vals].map(v => h('button', { class: 'chip' + (filt[key] === v ? ' on' : ''), onclick: () => { filt[key] = v; drawList(); } }, v || '전체'))) : null;
    const q = h('input', { type: 'search', placeholder: '찾기 (제목·메모)', value: filt.q, oninput: e => { filt.q = e.target.value; drawGrid(); } });
    const grid = h('div', { class: 'md-grid' });
    const drawGrid = () => {
      const t = filt.q.trim().toLowerCase();
      const list = items.filter(i => (!filt.who || i.who === filt.who) && (!filt.cat || i.cat === filt.cat) &&
        (!t || [i.title, i.memo, i.cat, i.who].join(' ').toLowerCase().includes(t)));
      grid.replaceChildren(...(list.length ? list.map(card) : [h('p', { class: 'muted' }, items.length ? '맞는 항목이 없습니다.' : '아직 보관한 것이 없습니다. + 추가로 스캔 파일이나 번호를 넣어 보세요.')]));
    };
    body.replaceChildren(...[
      h('div', { class: 'md-tools' }, q),
      chips('누구', 'who', whos), chips('분류', 'cat', CATS.filter(c => items.some(i => i.cat === c))),
      grid,
      h('p', { class: 'hint' }, '5분 동안 손대지 않거나 다른 메뉴로 가면 자동으로 잠깁니다. 모든 내용은 암호화되어 저장됩니다.')].filter(Boolean));
    drawGrid();
  }

  function card(it) {
    const exp = it.expires ? Math.round((new Date(it.expires) - new Date(today())) / 864e5) : null;
    return h('button', { class: 'md-card', onclick: () => detail(it) },
      it.thumb ? h('img', { src: it.thumb, alt: '' }) : h('div', { class: 'md-noimg' }, it.cat || '기타'),
      h('div', { class: 'md-cbody' },
        h('div', { class: 'md-ctitle' }, it.title || '(제목 없음)'),
        h('div', { class: 'md-cmeta' }, [it.who, it.cat, it.files?.length ? `파일 ${it.files.length}` : ''].filter(Boolean).join(' · ')),
        exp != null && exp <= 60 ? h('div', { class: 'md-exp' + (exp < 0 ? ' over' : '') }, exp < 0 ? `만료됨 (${it.expires})` : `만료 ${exp}일 전`) : null));
  }

  // ---------- 상세 ----------
  async function detail(it) {
    M.touch();
    const numBox = h('span', { class: 'mono md-num' }, mask(it.number));
    let shown = false, hideT = null;
    const reveal = h('button', { class: 'btn small', onclick: () => {
      shown = !shown; numBox.textContent = shown ? it.number : mask(it.number); reveal.textContent = shown ? '가리기' : '보기';
      clearTimeout(hideT); if (shown) hideT = setTimeout(() => { shown = false; numBox.textContent = mask(it.number); reveal.textContent = '보기'; }, 15000);
    } }, '보기');
    const files = h('div', { class: 'md-files' }, (it.files || []).map(f => h('div', { class: 'md-file' },
      h('span', { class: 'grow' }, (f.type || '').startsWith('image/') ? '🖼 ' : '📄 ', f.name),
      h('button', { class: 'btn small', onclick: () => viewFile(f) }, '보기'),
      h('button', { class: 'btn small', onclick: () => saveFile(f) }, '내려받기'))));
    const r = await dialog({
      title: it.title || '(제목 없음)', wide: true,
      body: [
        h('div', { class: 'md-info' },
          row('누구', it.who), row('분류', it.cat),
          it.number ? h('div', { class: 'md-irow' }, h('span', { class: 'muted' }, '번호'), h('span', { class: 'md-numrow' }, numBox, reveal,
            h('button', { class: 'btn small', onclick: () => { copyText(it.number); toast('복사했습니다. 붙여 넣은 뒤 클립보드를 비워 두세요.'); } }, '복사'))) : null,
          row('발급일', it.issued), row('만료일', it.expires), it.memo ? h('div', { class: 'md-memo' }, it.memo) : null),
        (it.files || []).length ? files : h('p', { class: 'muted' }, '첨부한 파일이 없습니다.')],
      actions: [{ label: '삭제', kind: 'danger', value: 'del' }, { label: '고치기', value: 'edit' }, { label: '닫기', kind: 'primary', value: null }]
    });
    clearTimeout(hideT);
    if (r === 'edit') edit(it);
    if (r === 'del') {
      if (!await confirmBox(`'${it.title || '이 항목'}'과 첨부 파일을 지울까요?`, '삭제', true)) return;
      for (const f of it.files || []) await db.deleteBlob(f.id).catch(() => {});
      await db.remove(COL, it.id);
      await load(); drawList(); toast('지웠습니다');
    }
  }
  const row = (k, v) => v ? h('div', { class: 'md-irow' }, h('span', { class: 'muted' }, k), h('span', null, v)) : null;

  async function plainFile(f) {
    const enc = await sync.getBlob(f.id);
    return M.openFile(enc, f.type);
  }
  async function viewFile(f) {
    try {
      const blob = await plainFile(f);
      const url = URL.createObjectURL(blob); urls.push(url);
      const isImg = (f.type || '').startsWith('image/');
      await dialog({ title: f.name, wide: true,
        body: [isImg ? h('div', { class: 'md-view', 'data-pinch': '' }, h('img', { src: url, alt: f.name }))
          : h('iframe', { class: 'md-pdf', src: url, title: f.name })],
        actions: [{ label: '닫기', kind: 'primary' }] });
    } catch (e) { toast(e.message, 'err'); }
  }
  async function saveFile(f) {
    try {
      const blob = await plainFile(f);
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: f.name }); document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      toast('내려받았습니다. 내려받은 파일은 암호화되어 있지 않으니 다 쓰면 지워 주세요.');
    } catch (e) { toast(e.message, 'err'); }
  }

  // ---------- 추가·고치기 ----------
  async function edit(it = {}) {
    M.touch();
    const files = [...(it.files || [])];
    const added = [];   // {file, blob, type, name}
    const sel = (opts, v) => h('select', null, opts.map(o => h('option', { value: o, selected: o === v }, o)));
    const f = {
      title: h('input', { type: 'text', value: it.title || '', placeholder: '예: 주민등록증, 여권, 쏘나타 자동차등록증, 2학기 성적표' }),
      who: sel(WHO, it.who || '본인'), cat: sel(CATS, it.cat || '신분증'),
      number: h('input', { type: 'text', value: it.number || '', placeholder: '주민번호·여권번호·차량번호 등 (선택)', autocomplete: 'off' }),
      issued: h('input', { type: 'date', value: it.issued || '' }), expires: h('input', { type: 'date', value: it.expires || '' }),
      memo: h('textarea', { rows: 3, placeholder: '메모 (선택)' }, it.memo || '')
    };
    const list = h('div', { class: 'md-files' });
    const drawFiles = () => list.replaceChildren(
      ...files.map((x, i) => h('div', { class: 'md-file' }, h('span', { class: 'grow' }, '📎 ', x.name), h('button', { class: 'btn small', onclick: () => { files.splice(i, 1); drawFiles(); } }, '빼기'))),
      ...added.map((x, i) => h('div', { class: 'md-file new' }, h('span', { class: 'grow' }, '＋ ', x.name), h('button', { class: 'btn small', onclick: () => { added.splice(i, 1); drawFiles(); } }, '빼기'))));
    const picker = h('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true, style: { display: 'none' }, onchange: async e => {
      for (const file of e.target.files) {
        if (file.size > MAX_FILE) { toast(`${file.name}: 25MB보다 큰 파일은 넣을 수 없습니다.`, 'err'); continue; }
        added.push({ file, name: file.name || '스캔.jpg', type: file.type || 'application/octet-stream' });
      }
      e.target.value = ''; drawFiles();
    } });
    drawFiles();
    const err = h('p', { class: 'error' });
    const ok = await dialog({
      title: it.id ? '고치기' : '개인정보 추가', wide: true,
      body: [h('div', { class: 'md-form' },
        h('label', { class: 'field' }, '제목', f.title),
        h('div', { class: 'row' }, h('label', { class: 'field grow' }, '누구', f.who), h('label', { class: 'field grow' }, '분류', f.cat)),
        h('label', { class: 'field' }, '번호', f.number),
        h('div', { class: 'row' }, h('label', { class: 'field grow' }, '발급일', f.issued), h('label', { class: 'field grow' }, '만료일', f.expires)),
        h('label', { class: 'field' }, '메모', f.memo),
        h('div', { class: 'field' }, '스캔 파일 (사진·PDF)', list, h('button', { class: 'btn small', type: 'button', onclick: () => picker.click() }, '파일 고르기 / 사진 찍기'), picker)), err],
      actions: [{ label: '취소', value: false }, { label: '저장', kind: 'primary', keepOpen: true, run: async close => {
        if (!f.title.value.trim() && !added.length && !files.length) { err.textContent = '제목이나 파일을 넣어 주세요.'; return false; }
        try {
          err.textContent = '저장하는 중…';
          const newFiles = [];
          let thumb = it.thumb || '';
          for (const a of added) {
            let blob = a.file, type = a.type, name = a.name;
            if (type.startsWith('image/') && type !== 'image/gif') {
              const r = await shrink(a.file, 2400, 0.9); blob = r.blob; type = 'image/jpeg'; name = name.replace(/\.(heic|heif|png|webp|jpe?g)$/i, '') + '.jpg';
              if (!thumb) thumb = (await shrink(a.file, 320, 0.7)).url;
            }
            const id = 'md-' + uid();
            await db.putBlob(id, await M.sealFile(blob), { name: id + '.bin' });
            newFiles.push({ id, name, type, size: blob.size });
          }
          for (const x of it.files || []) if (!files.find(y => y.id === x.id)) await db.deleteBlob(x.id).catch(() => {});
          const all = [...files, ...newFiles];
          if (!all.some(x => (x.type || '').startsWith('image/'))) thumb = '';
          const data = { title: f.title.value.trim(), who: f.who.value, cat: f.cat.value, number: f.number.value.trim(),
            issued: f.issued.value, expires: f.expires.value, memo: f.memo.value.trim(), files: all, thumb };
          await db.put(COL, it.id || uid(), { box: await M.seal(data) });
          close(true);
        } catch (e) { err.textContent = e.message; return false; }
      } }]
    });
    if (ok) { await load(); drawList(); toast('암호화해서 저장했습니다'); }
  }

  // ---------- 보안 설정 ----------
  async function manage() {
    const left = await M.recoveryLeft();
    const r = await dialog({
      title: '개인정보 보안 설정',
      body: [h('p', null, `남은 복구 코드: ${left}개`),
        h('p', { class: 'hint' }, '휴대폰을 바꿨거나 복구 코드를 새로 받고 싶으면 인증 앱을 다시 등록하세요. 예전 인증 앱과 복구 코드는 더 이상 쓸 수 없게 됩니다.'),
        h('p', { class: 'hint' }, 'MY AIDE 비밀번호를 잊어버리면 보관한 개인정보도 열 수 없습니다. 비밀번호는 꼭 기억해 두세요.')],
      actions: [{ label: '닫기', value: null }, { label: '인증 앱 다시 등록', kind: 'primary', value: 'reset' }]
    });
    if (r === 'reset') showQr(M.newSecret(), true);
  }

  // ---------- 잠금 연결 ----------
  const onLock = () => draw();
  const onHide = () => { if (document.visibilityState === 'hidden') M.lock(); };
  const onAct = () => M.touch();
  const onChange = e => { if (e.detail.col === COL && M.isOpen() && !document.querySelector('dialog[open]')) load().then(drawList); };
  M.events.addEventListener('lock', onLock);
  document.addEventListener('visibilitychange', onHide);
  root.addEventListener('pointerdown', onAct); root.addEventListener('keydown', onAct);
  db.events.addEventListener('change', onChange);
  await draw();
  return {
    cleanup() {
      M.events.removeEventListener('lock', onLock);
      document.removeEventListener('visibilitychange', onHide);
      db.events.removeEventListener('change', onChange);
      freeUrls();
      M.lock();
    }
  };
}

function mask(n) {
  if (!n) return '';
  const s = String(n);
  if (/^\d{6}-?\d{7}$/.test(s)) return s.slice(0, 6) + '-' + s.replace('-', '').slice(6, 7) + '******';
  if (s.length <= 4) return '••••';
  return s.slice(0, 2) + '•'.repeat(Math.max(3, s.length - 4)) + s.slice(-2);
}

async function shrink(file, max, q) {
  const url0 = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('사진을 읽지 못했습니다.')); i.src = url0; });
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    return { blob, url: max <= 400 ? c.toDataURL('image/jpeg', q) : '' };
  } finally { URL.revokeObjectURL(url0); }
}
