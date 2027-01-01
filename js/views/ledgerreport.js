// 가계부 리포트 (v3.8.0): 지출 · 수입 · 월별 흐름. 가계부 화면 안에서 '리포트 보기' 버튼으로 연다.
import { h, won, today, pad2 } from '../util.js';
import * as db from '../db.js';

const PAL = ['#E63329', '#1F4FD6', '#F2B705', '#F28C38', '#3D8BD9', '#D94F70', '#5A6B7D', '#8B5E3C'];
const OTHER = '#BDBDBD';
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const TABS = [['out', '지출'], ['in', '수입'], ['flow', '월별 흐름']];
const RANGES = [3, 6, 12];

const ym = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
const shiftYm = (s, n) => { const [y, m] = s.split('-').map(Number); return ym(new Date(y, m - 1 + n, 1)); };
const monthNo = s => Number(s.slice(5));
const sumOf = list => list.reduce((s, e) => s + Number(e.amount || 0), 0);
const short = v => (v >= 10000 ? (Math.round(v / 1000) / 10).toLocaleString('ko-KR') + '만' : Math.round(v).toLocaleString('ko-KR'));
const signed = (d, spending) => {
  if (d === 0) return h('span', { class: 'rp-d muted' }, '전월과 같음');
  const cls = spending ? (d > 0 ? 'up' : 'down') : (d > 0 ? 'down' : 'up');
  return h('span', { class: 'rp-d ' + cls }, `전월보다 ${won(Math.abs(d))} ${d > 0 ? '많음' : '적음'}`);
};
const pctOf = (a, b) => (b ? Math.round(a / b * 100) : 0);

function daysIn(month) { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); }
// 이번 달이면 오늘까지의 날수, 지난 달이면 그 달의 전체 날수로 나눈다.
function daysCounted(month) {
  const t = today();
  return t.slice(0, 7) === month ? Number(t.slice(8, 10)) : daysIn(month);
}

function byCat(list) {
  const m = new Map();
  list.forEach(e => { const k = e.cat || '미분류'; m.set(k, (m.get(k) || 0) + Number(e.amount || 0)); });
  return [...m].map(([name, v]) => ({ name, v })).sort((a, b) => b.v - a.v);
}

// 항목 비율 막대: 위 8개 + 나머지는 '기타'
function shares(rows, total) {
  const top = rows.slice(0, 8);
  const rest = rows.slice(8).reduce((s, r) => s + r.v, 0);
  const items = rest ? [...top, { name: '기타', v: rest, other: true }] : top;
  return items.map((r, i) => ({ ...r, color: r.other ? OTHER : PAL[i % PAL.length], share: total ? r.v / total : 0 }));
}

function kpi(label, value, sub, cls = '') {
  return h('div', { class: 'rp-kpi ' + cls }, h('div', { class: 'k' }, label), h('div', { class: 'v' }, value), sub ? h('div', { class: 'd' }, sub) : null);
}

function shareBlock(title, rows, total, prevMap) {
  const items = shares(rows, total);
  if (!items.length) return h('section', { class: 'rp-block' }, h('h2', null, title), h('p', { class: 'muted' }, '이번 달 기록이 없습니다.'));
  return h('section', { class: 'rp-block' }, h('h2', null, title),
    h('div', { class: 'rp-stack', role: 'img', 'aria-label': title },
      items.map(r => h('span', { style: { width: (r.share * 100) + '%', background: r.color }, title: `${r.name} ${Math.round(r.share * 100)}%` }))),
    h('ul', { class: 'rp-legend' }, items.map(r => {
      const p = r.other ? null : (prevMap.get(r.name) || 0);
      const d = p == null ? null : r.v - p;
      return h('li', null,
        h('i', { style: { background: r.color } }),
        h('span', { class: 'rp-name' }, r.name),
        h('span', { class: 'rp-share' }, Math.round(r.share * 100) + '%'),
        h('span', { class: 'rp-amt' }, won(r.v)),
        d == null ? h('span', { class: 'rp-chg muted' }, '') : h('span', { class: 'rp-chg ' + (d > 0 ? 'up' : d < 0 ? 'down' : 'muted') }, d === 0 ? '-' : (d > 0 ? '+' : '−') + short(Math.abs(d))));
    })));
}

// 월별 막대 (vals: [{mm, v}]), selected 달은 강조
function columns(vals, selected, color) {
  const max = Math.max(1, ...vals.map(s => s.v));
  return h('div', { class: 'rp-cols' }, vals.map(s => h('div', { class: 'rp-col' + (s.mm === selected ? ' sel' : ''), title: `${s.mm} ${won(s.v)}` },
    h('span', { class: 'rp-val' }, s.v ? short(s.v) : ''),
    h('i', { style: { height: s.v ? Math.max(4, s.v / max * 100) + '%' : '0', background: color } }),
    h('b', null, monthNo(s.mm) + '월'))));
}

function weekdayBlock(list) {
  const wk = Array(7).fill(0);
  list.forEach(e => { const [y, m, d] = e.date.split('-').map(Number); wk[new Date(y, m - 1, d).getDay()] += Number(e.amount || 0); });
  const max = Math.max(1, ...wk);
  const total = sumOf(list);
  return h('section', { class: 'rp-block' }, h('h2', null, '요일별 지출'),
    h('div', { class: 'rp-week' }, wk.map((v, i) => h('div', { class: 'rp-wd' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') },
      h('i', { style: { height: Math.max(v ? 4 : 0, v / max * 100) + '%' } }), h('b', null, WD[i]),
      h('span', null, total ? Math.round(v / total * 100) + '%' : '-')))));
}

function rankBlock(title, rows, fmt) {
  return h('section', { class: 'rp-block' }, h('h2', null, title),
    rows.length ? h('ol', { class: 'rp-rank' }, rows.map((r, i) => h('li', null,
      h('span', { class: 'rp-no' }, i + 1), h('span', { class: 'rp-name' }, fmt(r).label), h('span', { class: 'rp-amt' }, won(r.v)), h('span', { class: 'rp-sub muted' }, fmt(r).sub)))) : h('p', { class: 'muted' }, '기록이 없습니다.'));
}

function weekTotals(list) {
  const wk = Array(7).fill(0);
  list.forEach(e => { const [y, m, d] = e.date.split('-').map(Number); wk[new Date(y, m - 1, d).getDay()] += Number(e.amount || 0); });
  return wk;
}

// 한눈에 보기: 계산한 숫자로만 문장을 만든다
function insightBlock(lines) {
  return h('section', { class: 'rp-block rp-insight' }, h('h2', null, '한눈에 보기'),
    h('ul', { class: 'rp-insights' }, lines.map(t => h('li', null, t))));
}

function expenseInsights({ cur, prev, total, prevTotal, budget, days, month }) {
  if (!cur.length) return [`${monthNo(month)}월에는 아직 지출 기록이 없습니다.`];
  const out = [];
  if (prevTotal) { const p = pctOf(total - prevTotal, prevTotal); out.push(`지출이 전월보다 ${Math.abs(p)}% ${p > 0 ? '늘었습니다' : '줄었습니다'}`); }
  const cats = byCat(cur);
  out.push(`가장 많이 쓴 항목은 ${cats[0].name}(${pctOf(cats[0].v, total)}%)입니다`);
  const pm = new Map(byCat(prev).map(r => [r.name, r.v]));
  const jump = cats.map(c => ({ name: c.name, d: c.v - (pm.get(c.name) || 0) })).filter(x => x.d >= 10000).sort((a, b) => b.d - a.d)[0];
  if (jump) out.push(`${jump.name}은(는) 전월보다 ${won(jump.d)} 늘었습니다`);
  const wk = weekTotals(cur);
  const top = wk.indexOf(Math.max(...wk));
  out.push(`${WD[top]}요일에 가장 많이 썼습니다(${pctOf(wk[top], total)}%)`);
  const big = cur.filter(e => Number(e.amount) >= 50000);
  if (big.length) out.push(`5만 원 이상 큰 지출이 ${big.length}건, 합계 ${won(sumOf(big))}입니다`);
  if (month === today().slice(0, 7)) {
    const fc = Math.round(total / days * daysIn(month));
    out.push(`지금 속도면 이번 달 지출은 약 ${won(fc)}입니다`);
    if (budget) {
      const left = budget - total, rem = daysIn(month) - days;
      out.push(left >= 0 ? `예산이 ${won(left)} 남았습니다${rem > 0 ? `. 남은 ${rem}일 동안 하루 ${won(Math.floor(left / rem))} 이내면 맞습니다` : ''}` : `예산을 ${won(-left)} 넘었습니다`);
    }
  } else if (budget) out.push(`예산 ${won(budget)} 대비 ${pctOf(total, budget)}%를 썼습니다`);
  return out;
}

function incomeInsights({ cur, prev, total, prevTotal, all, months }) {
  if (!cur.length) return ['이번 달에는 아직 수입 기록이 없습니다.'];
  const out = [];
  if (prevTotal) { const p = pctOf(total - prevTotal, prevTotal); out.push(`수입이 전월보다 ${Math.abs(p)}% ${p > 0 ? '늘었습니다' : '줄었습니다'}`); }
  const cats = byCat(cur);
  out.push(`가장 큰 수입원은 ${cats[0].name}(${pctOf(cats[0].v, total)}%)입니다`);
  const incs = all.filter(e => e.kind === 'in');
  const last3 = months.slice(-3);
  const fixed = [...new Set(incs.map(e => e.cat || '미분류'))]
    .filter(c => last3.filter(mm => incs.some(e => (e.cat || '미분류') === c && e.date.startsWith(mm))).length >= 2);
  if (fixed.length) out.push(`${fixed.join(', ')}은(는) 최근 3개월 중 두 달 이상 들어왔습니다. 고정 수입으로 보입니다`);
  return out;
}

function flowInsights(rows, range) {
  const rated = rows.filter(r => r.rate != null);
  if (!rated.length) return ['수입 기록이 없어 남은 비율을 계산하지 못했습니다.'];
  const out = [];
  const best = [...rated].sort((a, b) => b.rate - a.rate)[0];
  const worst = [...rated].sort((a, b) => a.rate - b.rate)[0];
  out.push(`남은 비율이 가장 높은 달은 ${monthNo(best.mm)}월(${best.rate}%), 가장 낮은 달은 ${monthNo(worst.mm)}월(${worst.rate}%)입니다`);
  out.push(`최근 ${range}개월 동안 남은 돈을 합치면 ${won(rows.reduce((s, r) => s + r.rest, 0))}입니다`);
  const over = rows.filter(r => r.i && r.o > r.i).length;
  if (over) out.push(`${over}개월은 지출이 수입보다 많았습니다`);
  return out;
}

// 날짜별 지출 달력 (진할수록 많이 쓴 날)
function heatmap(out, month) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay(), n = daysIn(month);
  const per = Array(n + 1).fill(0);
  out.forEach(e => { per[Number(e.date.slice(8, 10))] += Number(e.amount || 0); });
  const max = Math.max(1, ...per);
  const cells = [];
  for (let i = 0; i < first; i++) cells.push(h('span', { class: 'rp-hm blank' }));
  for (let d = 1; d <= n; d++) {
    const v = per[d];
    const lv = v ? Math.min(4, Math.ceil(v / max * 4)) : 0;
    cells.push(h('span', { class: 'rp-hm lv' + lv, title: `${m}월 ${d}일 ${won(v)}` }, h('b', null, String(d)), v ? h('i', null, short(v)) : null));
  }
  return h('section', { class: 'rp-block' }, h('h2', null, '날짜별 지출'),
    h('div', { class: 'rp-hmgrid' }, WD.map(w => h('span', { class: 'rp-hmh' }, w)), cells),
    h('p', { class: 'rp-note muted' }, '진할수록 그날 많이 쓴 날입니다.'));
}

// 항목별 최근 흐름: 막대 6칸(마지막 칸이 이번 달)
function catTrend(all, kind, cur, months) {
  const top = byCat(cur).slice(0, 6);
  if (!top.length) return null;
  const series = name => months.map(mm => sumOf(all.filter(e => e.kind === kind && e.date.startsWith(mm) && (e.cat || '미분류') === name)));
  return h('section', { class: 'rp-block' }, h('h2', null, `항목별 최근 ${months.length}개월 흐름`),
    h('table', { class: 'data rp-table' },
      h('thead', null, h('tr', null, h('th', null, '항목'), h('th', null, '흐름'), h('th', { class: 'num' }, '이번 달'), h('th', { class: 'num' }, '전월'))),
      h('tbody', null, top.map(c => {
        const vals = series(c.name), mx = Math.max(1, ...vals), p = vals[vals.length - 2] || 0;
        return h('tr', null, h('td', null, c.name),
          h('td', null, h('div', { class: 'rp-spark' }, vals.map((v, i) => h('i', { class: i === vals.length - 1 ? 'cur' : '', style: { height: v ? Math.max(8, v / mx * 100) + '%' : '2px' }, title: `${months[i]} ${won(v)}` })))),
          h('td', { class: 'num' }, won(c.v)), h('td', { class: 'num muted' }, won(p)));
      }))));
}

function expenseReport({ all, month, budget, months, range }) {
  const prevM = shiftYm(month, -1);
  const cur = all.filter(e => e.date.startsWith(month) && e.kind === 'out');
  const prev = all.filter(e => e.date.startsWith(prevM) && e.kind === 'out');
  const total = sumOf(cur), prevTotal = sumOf(prev);
  const days = daysCounted(month);
  const trend = months.map(mm => ({ mm, v: sumOf(all.filter(e => e.date.startsWith(mm) && e.kind === 'out')) }));
  const avg = Math.round(sumOf(trend.map(t => ({ amount: t.v })) ) / Math.max(1, trend.filter(t => t.v).length));
  const n = cur.length;
  const used = budget ? pctOf(total, budget) : null;

  // 많이 쓴 곳: 메모(가게 이름) 기준
  const mm = new Map();
  cur.forEach(e => { const k = (e.memo || '').trim() || '(메모 없음)'; const o = mm.get(k) || { name: k, v: 0, n: 0 }; o.v += Number(e.amount || 0); o.n += 1; mm.set(k, o); });
  const merchants = [...mm.values()].sort((a, b) => b.v - a.v).slice(0, 5);
  const largest = [...cur].sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 5);
  const prevMap = new Map(byCat(prev).map(r => [r.name, r.v]));

  return [
    h('div', { class: 'rp-kpis' },
      kpi('이번 달 지출', won(total), signed(total - prevTotal, true)),
      kpi('하루 평균', won(Math.round(total / days)), `${days}일 기준`),
      kpi('지출 건수', n + '건', n ? `건당 평균 ${won(Math.round(total / n))}` : '기록 없음'),
      budget
        ? kpi('예산 사용', used + '%', `${won(budget)} 중 ${budget >= total ? won(budget - total) + ' 남음' : won(total - budget) + ' 초과'}`, used > 100 ? 'warn' : '')
        : kpi('예산', '미설정', '가계부 화면의 ‘예산 설정’에서 정할 수 있어요')),
    insightBlock(expenseInsights({ cur, prev, total, prevTotal, budget, days, month })),
    n ? shareBlock('항목별 지출 비율', byCat(cur), total, prevMap) : h('section', { class: 'rp-block' }, h('h2', null, '항목별 지출 비율'), h('p', { class: 'muted' }, '이번 달 지출이 없습니다.')),
    h('section', { class: 'rp-block' }, h('h2', null, `최근 ${range}개월 지출 추이`), columns(trend, month, '#E63329'),
      h('p', { class: 'rp-note muted' }, `최근 ${range}개월 중 기록이 있는 달의 평균 ${won(avg)}`)),
    h('div', { class: 'rp-two' },
      rankBlock('많이 쓴 곳 TOP 5', merchants, r => ({ label: r.name, sub: `${r.n}번` })),
      rankBlock('큰 지출 TOP 5', largest, e => ({ label: (e.memo || '').trim() || e.cat, sub: `${e.date.slice(5)} · ${e.cat}` }))),
    n ? weekdayBlock(cur) : null,
    n ? heatmap(cur, month) : null,
    n ? catTrend(all, 'out', cur, months) : null,
  ];
}

function incomeReport({ all, month, months, range }) {
  const prevM = shiftYm(month, -1);
  const cur = all.filter(e => e.date.startsWith(month) && e.kind === 'in');
  const prev = all.filter(e => e.date.startsWith(prevM) && e.kind === 'in');
  const spend = sumOf(all.filter(e => e.date.startsWith(month) && e.kind === 'out'));
  const total = sumOf(cur), prevTotal = sumOf(prev);
  const trend = months.map(mm => ({ mm, v: sumOf(all.filter(e => e.date.startsWith(mm) && e.kind === 'in')) }));
  const active = trend.filter(t => t.v);
  const avg = active.length ? Math.round(sumOf(active.map(t => ({ amount: t.v }))) / active.length) : 0;
  const prevMap = new Map(byCat(prev).map(r => [r.name, r.v]));
  const rest = total - spend;
  const list = [...cur].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);

  return [
    h('div', { class: 'rp-kpis' },
      kpi('이번 달 수입', won(total), signed(total - prevTotal, false)),
      kpi('수입 건수', cur.length + '건', cur.length ? `건당 평균 ${won(Math.round(total / cur.length))}` : '기록 없음'),
      kpi('남은 비율', total ? pctOf(rest, total) + '%' : '-', total ? `수입 ${won(total)} − 지출 ${won(spend)} = ${won(rest)}` : '수입 기록이 없어요', rest < 0 ? 'warn' : '')),
    insightBlock(incomeInsights({ cur, prev, total, prevTotal, all, months })),
    cur.length ? shareBlock('항목별 수입 비율', byCat(cur), total, prevMap) : h('section', { class: 'rp-block' }, h('h2', null, '항목별 수입 비율'), h('p', { class: 'muted' }, '이번 달 수입이 없습니다.')),
    h('section', { class: 'rp-block' }, h('h2', null, `최근 ${range}개월 수입 추이`), columns(trend, month, '#1F4FD6'),
      h('p', { class: 'rp-note muted' }, `최근 ${range}개월 중 수입이 있는 달의 평균 ${won(avg)}`)),
    h('section', { class: 'rp-block' }, h('h2', null, '이번 달 수입 내역'),
      list.length ? h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, '날짜'), h('th', null, '항목'), h('th', null, '메모'), h('th', { class: 'num' }, '금액'))),
        h('tbody', null, list.map(e => h('tr', null, h('td', null, e.date.slice(5)), h('td', null, e.cat), h('td', { class: 'muted' }, e.memo || ''), h('td', { class: 'num' }, '+' + won(e.amount)))))) : h('p', { class: 'muted' }, '이번 달 수입이 없습니다.')),
    cur.length ? catTrend(all, 'in', cur, months) : null,
  ];
}

function flowReport({ all, month, months, range }) {
  const rows = months.map(mm => {
    const i = sumOf(all.filter(e => e.date.startsWith(mm) && e.kind === 'in'));
    const o = sumOf(all.filter(e => e.date.startsWith(mm) && e.kind === 'out'));
    return { mm, i, o, rest: i - o, rate: i ? pctOf(i - o, i) : null };
  });
  const withSpend = rows.filter(r => r.o);
  const peak = withSpend.length ? withSpend.reduce((a, b) => (b.o > a.o ? b : a)) : null;
  const totalRest = rows.reduce((s, r) => s + r.rest, 0);
  const avgSpend = withSpend.length ? Math.round(withSpend.reduce((s, r) => s + r.o, 0) / withSpend.length) : 0;
  const max = Math.max(1, ...rows.map(r => Math.max(r.i, r.o)));

  return [
    h('div', { class: 'rp-kpis' },
      kpi(`최근 ${range}개월 누적 남은 돈`, won(totalRest), totalRest >= 0 ? '수입이 지출보다 많았어요' : '지출이 수입보다 많았어요', totalRest < 0 ? 'warn' : ''),
      kpi('월 평균 지출', won(avgSpend), withSpend.length ? `기록 있는 ${withSpend.length}개월 기준` : '기록 없음'),
      kpi('지출이 가장 많은 달', peak ? monthNo(peak.mm) + '월' : '-', peak ? won(peak.o) : '')),
    h('section', { class: 'rp-block' }, h('h2', null, '수입과 지출'),
      h('div', { class: 'rp-legend-top' }, h('span', null, h('i', { style: { background: '#1F4FD6' } }), ' 수입'), h('span', null, h('i', { style: { background: '#E63329' } }), ' 지출')),
      h('div', { class: 'rp-cols rp-dual' }, rows.map(r => h('div', { class: 'rp-col' + (r.mm === month ? ' sel' : ''), title: `${r.mm} 수입 ${won(r.i)} · 지출 ${won(r.o)}` },
        h('div', { class: 'rp-pair' },
          h('i', { style: { height: r.i ? Math.max(4, r.i / max * 100) + '%' : '0', background: '#1F4FD6' } }),
          h('i', { style: { height: r.o ? Math.max(4, r.o / max * 100) + '%' : '0', background: '#E63329' } })),
        h('b', null, monthNo(r.mm) + '월'))))),
    insightBlock(flowInsights(rows, range)),
    h('section', { class: 'rp-block' }, h('h2', null, '월별 표'),
      h('table', { class: 'data rp-table' },
        h('thead', null, h('tr', null, h('th', null, '월'), h('th', { class: 'num' }, '수입'), h('th', { class: 'num' }, '지출'), h('th', { class: 'num' }, '남은 돈'), h('th', { class: 'num' }, '남은 비율'))),
        h('tbody', null, [...rows].reverse().map(r => h('tr', { class: r.mm === month ? 'cur' : '' },
          h('td', null, r.mm), h('td', { class: 'num' }, r.i ? won(r.i) : '-'), h('td', { class: 'num' }, r.o ? won(r.o) : '-'),
          h('td', { class: 'num ' + (r.rest < 0 ? 'up' : '') }, r.i || r.o ? won(r.rest) : '-'), h('td', { class: 'num' }, r.rate == null ? '-' : r.rate + '%')))))),
  ];
}

// 리포트 화면 전체. 탭·기간 상태는 가계부 화면(ledger.js)이 들고 있다.
export async function reportPanel({ month, tab, range, setTab, setRange }) {
  const all = await db.all('ledger');
  const budgetRow = await db.get('ledgerBudget', month);
  const budget = budgetRow ? Number(budgetRow.amount) : 0;
  const months = Array.from({ length: range }, (_, i) => shiftYm(month, i - range + 1));
  const ctx = { all, month, budget, months, range };

  const tabs = h('div', { class: 'rp-tabs', role: 'tablist' }, TABS.map(([k, l]) =>
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === k), class: tab === k ? 'on' : '', onclick: () => setTab(k) }, l)));
  const ranges = h('div', { class: 'rp-range', role: 'group', 'aria-label': '기간' }, RANGES.map(n =>
    h('button', { type: 'button', class: range === n ? 'on' : '', 'aria-pressed': String(range === n), onclick: () => setRange(n) }, n + '개월')));
  const content = tab === 'in' ? incomeReport(ctx) : tab === 'flow' ? flowReport(ctx) : expenseReport(ctx);
  const empty = !all.some(e => e.date.startsWith(month));
  return h('div', { class: 'rp' },
    h('div', { class: 'rp-bar' }, tabs, ranges),
    empty ? h('div', { class: 'empty' }, h('b', null, '이번 달 기록이 없습니다'), '지난 달 추이와 흐름은 아래에서 볼 수 있어요. 영수증을 찍거나 ‘+ 지출’로 넣어 보세요.') : null,
    content);
}
