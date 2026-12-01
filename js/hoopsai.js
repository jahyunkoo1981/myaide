// 농구 카톡 대화 → AI가 대회·경기·연습 일정과 결과를 정리 (저장 전에 반드시 사람이 확인)
import { HOOPS } from './kakao.js';

const pad = n => String(n).padStart(2, '0');
const WK = '일월화수목금토';
const stamp = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}(${WK[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const MAX_CHARS = 60000;

// AI에 보낼 대화: 농구 관련 + 내용 있는 글만, 오래된 것부터. 너무 길면 최근 것 위주로.
export function transcript(msgs, since = 0) {
  const rel = msgs.filter(m => m.ts > since && m.text && m.text.trim().length >= 12 && (HOOPS.test(m.text) || /\d{1,2}\s*[월/.]\s*\d{1,2}|\d{1,2}:\d{2}|출발|장소|일정|공지/.test(m.text)))
    .filter(m => !/^(사진|동영상|이모티콘|삭제된 메시지)/.test(m.text.trim()));
  let lines = rel.map(m => `[${stamp(m.ts)}] ${m.who}: ${m.text.trim().slice(0, 1500)}`);
  let dropped = 0;
  while (lines.join('\n').length > MAX_CHARS && lines.length > 20) { lines.shift(); dropped++; }
  return { text: lines.join('\n'), count: lines.length, dropped, from: rel.length ? rel[dropped]?.ts : null, to: rel.length ? rel[rel.length - 1].ts : null };
}

export function prompt(cfg, todayStr) {
  const team = [cfg.team, '아산우리', '우리은행'].filter(Boolean).join(', ');
  return `너는 유소년 농구팀 학부모 카카오톡 대화방의 공지를 정리하는 비서다. 오늘은 ${todayStr}이다.
우리 팀 이름: ${team}${cfg.division ? ` (주 출전 부: ${cfg.division})` : ''}${cfg.child ? `, 우리 아이 이름: ${cfg.child}` : ''}.
대화에서 '실제로 일어나는/일어난' 대회, 경기, 연습경기, 특별 훈련·일정을 찾아 아래 JSON 하나만 출력한다. 설명·마크다운 없이 JSON만.

{"tournaments":[{"name":"대회 이름","start":"YYYY-MM-DD","end":"YYYY-MM-DD","venue":"경기장","region":"지역(시·군)","division":"출전 부(U10 등)","organizer":"","result":"우리 팀 성적(우승, 준우승, 8강 등, 모르면 빈칸)","memo":"출발 시각·준비물 등 꼭 필요한 한두 줄"}],
 "games":[{"date":"YYYY-MM-DD","time":"HH:MM 또는 빈칸","type":"대회|경기|연습|기타","title":"짧은 제목","tournament":"위 tournaments의 name과 똑같이, 없으면 빈칸","opponent":"상대팀","round":"예선/본선/8강/4강/결승 등","place":"경기장","region":"지역","us":우리점수 또는 null,"them":상대점수 또는 null,"status":"예정|완료|취소|미정","memo":"집합·출발 시각 등 한 줄","src":"근거 메시지의 [날짜 시간]"}],
 "articles":[{"url":"","title":"","type":"기사|영상|인터뷰","date":"YYYY-MM-DD"}]}

규칙
- 날짜는 메시지를 보낸 날짜를 기준으로 실제 날짜로 계산한다. (예: 2026-11-17(화)에 쓴 '이번주 토요일' → 2026-11-21, '10월11-12일' → 대회 start/end)
- 같은 대회·경기가 여러 번 공지되면 가장 나중 공지 기준으로 하나만 쓴다. 변경·취소 공지를 반영한다(취소면 status "취소").
- 우리 팀이 나가는 경기만 games에 쓴다. 대진표에서 우리 팀이 아닌 팀끼리의 경기는 빼다. 부가 여러 개면 우리 아이 부를 우선하고, 다른 부 경기는 title에 부를 적는다.
- '승리 시 다음 경기'처럼 조건부 경기는 status "미정".
- 점수(us, them)는 경기 결과가 분명히 적힌 경우에만 넣고 us는 우리 팀 점수다. 참가비, 금액, 계좌번호, 쿼터 점수, 시간(09:40) 같은 숫자를 점수로 착각하지 마라.
- 참가비·계좌번호·숙박비·인원 체크·출석 확인·체육관 개방 안내·잡담·축하 인사는 일정이 아니다. 단, 대회 출발 시각·집합 장소는 해당 경기/대회 memo에 넣는다.
- 학부모·아이 개인 이름과 연락처는 memo에 쓰지 마라.
- 기사·유튜브 경기 영상 링크는 articles에 넣는다.
- 확실하지 않으면 status "미정". 지어내지 마라.`;
}

// AI 답에서 JSON 꺼내기 + 모양 맞추기
export function parseAnswer(text) {
  const s = String(text || '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('AI 답에서 정리 결과를 찾지 못했습니다.');
  let j;
  try { j = JSON.parse(s.slice(a, b + 1)); } catch { throw new Error('AI 답의 형식이 맞지 않습니다. 다시 시도해 주세요.'); }
  const D = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : '';
  const T = v => /^\d{1,2}:\d{2}$/.test(String(v || '')) ? String(v).padStart(5, '0') : '';
  const S = v => String(v ?? '').trim();
  const N = v => v === null || v === undefined || v === '' || isNaN(+v) ? '' : +v;
  const tournaments = (j.tournaments || []).filter(t => S(t.name)).map(t => ({ name: S(t.name), start: D(t.start), end: D(t.end) || D(t.start), venue: S(t.venue), region: S(t.region), division: S(t.division), organizer: S(t.organizer), result: S(t.result), memo: S(t.memo) }));
  const games = (j.games || []).filter(g => D(g.date)).map(g => ({ date: D(g.date), time: T(g.time), type: ['대회', '경기', '연습', '기타'].includes(S(g.type)) ? S(g.type) : '경기', title: S(g.title), tournament: S(g.tournament), opponent: S(g.opponent), round: S(g.round),
    place: S(g.place), region: S(g.region), us: N(g.us), them: N(g.them), status: ['예정', '완료', '취소', '미정'].includes(S(g.status)) ? S(g.status) : '예정', memo: S(g.memo), src: S(g.src) }));
  const articles = (j.articles || []).filter(x => /^https?:\/\//.test(S(x.url))).map(x => ({ url: S(x.url), title: S(x.title), type: ['기사', '영상', '인터뷰'].includes(S(x.type)) ? S(x.type) : '기사', date: D(x.date) }));
  return { tournaments, games, articles };
}
