// 내 프로필: 사진과 표시 이름. settings/profile 기록 하나로 모든 기기에 동기화됩니다.
// 사진은 가운데를 정사각형으로 잘라 320px JPEG(약 20~40KB)로 줄여 기록 안에 넣습니다.
import * as db from './db.js';
import { h, dialog } from './util.js';

const COL = 'settings', ID = 'profile';
export const profileEvents = new EventTarget();
let cache = null;

export async function get() {
  if (!cache) cache = (await db.get(COL, ID)) || {};
  return cache;
}
export async function save(patch) {
  cache = { ...(await get()), ...patch, updatedAt: Date.now() };
  await db.put(COL, ID, cache);
  profileEvents.dispatchEvent(new Event('change'));
}
db.events.addEventListener('change', e => {
  if (e.detail.col === COL && e.detail.id === ID) { cache = null; profileEvents.dispatchEvent(new Event('change')); }
});

// 고른 사진 → 정사각형 dataURL. (x, y: 0~1 가운데 위치, zoom: 1 이상)
export async function squarePhoto(file, { size = 320, x = 0.5, y = 0.5, zoom = 1 } = {}) {
  const img = await loadImage(file);
  const w = img.naturalWidth || img.width, hgt = img.naturalHeight || img.height;
  if (!w || !hgt) throw new Error('사진을 읽지 못했습니다.');
  const side = Math.min(w, hgt) / Math.max(1, zoom);
  const sx = Math.max(0, Math.min(w - side, x * w - side / 2));
  const sy = Math.max(0, Math.min(hgt - side, y * hgt - side / 2));
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.86);
}
export function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이 형식의 사진은 읽지 못했습니다. JPG나 PNG로 골라 주세요.')); };
    img.src = url;
  });
}

const initialOf = name => (String(name || '').trim()[0] || '나').toUpperCase();

// 동그란 프로필 그림. 사진이 없으면 이름 첫 글자. 바뀌면 저절로 다시 그립니다.
export function avatar({ size = 32, cls = '' } = {}) {
  const el = h('span', { class: 'avatar ' + cls, style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.42) + 'px' }, 'aria-hidden': 'true' });
  const draw = async () => {
    const p = await get();
    if (p.photo) el.replaceChildren(h('img', { src: p.photo, alt: '' }));
    else el.replaceChildren(initialOf(p.name));
    el.classList.toggle('has-photo', !!p.photo);
  };
  draw();
  profileEvents.addEventListener('change', draw);
  return el;
}

// 사진 고르기 → 위치·크기 맞추기 → 저장. 저장했으면 true.
export async function pickAndCrop() {
  const file = await new Promise(res => {
    const input = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
    input.onchange = () => { res(input.files[0] || null); input.remove(); };
    document.body.append(input);
    input.click();
  });
  if (!file) return false;
  const img = await loadImage(file);
  const w = img.naturalWidth, hh = img.naturalHeight;
  const S = 260;                                   // 미리보기 크기(px)
  const st = { x: 0.5, y: 0.5, zoom: 1 };
  const pic = h('img', { src: img.src, alt: '', draggable: false });
  const box = h('div', { class: 'pf-crop', style: { width: S + 'px', height: S + 'px' } }, pic);
  const place = () => {
    const side = Math.min(w, hh) / st.zoom, k = S / side;    // 원본 1px → 미리보기 k px
    st.x = Math.min(1 - side / 2 / w, Math.max(side / 2 / w, st.x));
    st.y = Math.min(1 - side / 2 / hh, Math.max(side / 2 / hh, st.y));
    Object.assign(pic.style, { width: w * k + 'px', height: hh * k + 'px', left: (S / 2 - st.x * w * k) + 'px', top: (S / 2 - st.y * hh * k) + 'px' });
  };
  // 이미지는 loadImage가 objectURL을 이미 풀었으므로 다시 만든다.
  pic.src = URL.createObjectURL(file);
  let drag = null;
  box.addEventListener('pointerdown', e => { drag = { px: e.clientX, py: e.clientY, x: st.x, y: st.y }; box.setPointerCapture(e.pointerId); });
  box.addEventListener('pointermove', e => {
    if (!drag) return;
    const side = Math.min(w, hh) / st.zoom, k = S / side;
    st.x = drag.x - (e.clientX - drag.px) / (w * k);
    st.y = drag.y - (e.clientY - drag.py) / (hh * k);
    place();
  });
  const end = () => { drag = null; };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  const zoom = h('input', { type: 'range', min: 1, max: 4, step: 0.01, value: 1, 'aria-label': '확대', oninput: e => { st.zoom = Number(e.target.value); place(); } });
  place();
  const ok = await dialog({
    title: '프로필 사진 맞추기',
    body: [h('div', { class: 'pf-crop-wrap', 'data-pinch': '' }, box), h('label', { class: 'pf-zoom' }, '확대', zoom), h('p', { class: 'hint' }, '사진을 끌어서 위치를 맞추세요. 동그라미 안쪽이 보입니다.')],
    actions: [{ label: '취소', value: false }, { label: '저장', kind: 'primary', value: true }]
  });
  URL.revokeObjectURL(pic.src);
  if (ok !== true) return false;
  await save({ photo: await squarePhoto(file, st) });
  return true;
}
