// 튜닝 패널 (?debug=1 또는 타이틀·일시정지의 [튜닝] 버튼).
// 3장 수치를 실시간으로 바꾸고, 미결정 사항을 전환하고, 같은 시드로 반복 플레이한다.
import { Config, defaultConfig } from './config';
import { Game } from './game';

const STORE = 'paper-plane-storm.tuning.v2';

type Field =
  | { label: string; path: string; min: number; max: number; step: number }
  | { label: string; path: string; options: [string, string][] }
  | { label: string; path: string; check: true };

interface Section { title: string; note?: string; fields: Field[] }

const SECTIONS: Section[] = [
  {
    title: '미결정 사항 (해보고 고르기)',
    fields: [
      { label: '나는 방식', path: 'flight.mode', options: [['hybrid', '섞기: 바람 + 상승기류'], ['wind', '바람만 (내가 부는 바람이 주력)'], ['thermal', '상승기류 위주 (바람은 약하게)']] },
      { label: '햇살 구멍 축소 후', path: 'sun.endMode', options: [['A', 'A: 최소 반지름에서 멈춤'], ['B', 'B: 더 오래 열림'], ['C', 'C: 회복 속도↑']] },
      { label: '바람 세기', path: 'plane.dashMode', options: [['A', 'A: 항상 같음'], ['B', 'B: 길게 밀수록 셈']] },
      { label: '햇살 안 빗방울', path: 'sun.rainInside', options: [['evaporate', '증발 (안전)'], ['collide', '그대로 맞음']] },
    ],
  },
  {
    title: '테스트 시작 조건',
    note: '바꾼 뒤 [새 판] 또는 [같은 시드로]를 눌러야 적용돼요.',
    fields: [
      { label: '시작 젖음 %', path: 'debug.startWet', min: 0, max: 95, step: 5 },
      { label: '시작 시각(초)', path: 'debug.startTime', options: [['0', '0 (처음부터)'], ['30', '30 번개'], ['60', '60 빗줄기'], ['75', '75 돌풍'], ['120', '120 두 기둥'], ['135', '135 소나기'], ['180', '180 연쇄']] },
      { label: '시드 고정 (0=무작위)', path: 'debug.seed', min: 0, max: 99999, step: 1 },
      { label: '무적 (테스트용)', path: 'debug.invincible', check: true },
      { label: '판정 범위 보기', path: 'debug.showHitboxes', check: true },
      { label: '번개 회피 경로 보기', path: 'debug.showSafePath', check: true },
    ],
  },
  {
    title: '바람과 공기 흐름',
    note: '바람 세기는 한 번 밀 때 거리 배율, 중력은 가만히 있을 때 가라앉는 속도예요.',
    fields: [
      { label: '섞기: 바람 세기', path: 'flight.pushHybrid', min: 0.2, max: 1.5, step: 0.05 },
      { label: '섞기: 중력 px/s', path: 'flight.gravHybrid', min: 0, max: 80, step: 1 },
      { label: '바람만: 바람 세기', path: 'flight.pushWind', min: 0.2, max: 1.5, step: 0.05 },
      { label: '바람만: 중력 px/s', path: 'flight.gravWind', min: 0, max: 80, step: 1 },
      { label: '상승기류 위주: 바람 세기', path: 'flight.pushThermal', min: 0.2, max: 1.5, step: 0.05 },
      { label: '상승기류 위주: 중력 px/s', path: 'flight.gravThermal', min: 0, max: 80, step: 1 },
      { label: '공기 기둥 간격(초)', path: 'flight.thermalEvery', min: 1.5, max: 12, step: 0.5 },
      { label: '상승기류 세기 px/s', path: 'flight.thermalLift', min: 20, max: 200, step: 5 },
      { label: '하강기류 세기 px/s', path: 'flight.thermalSink', min: 0, max: 150, step: 5 },
      { label: '바다에서 젖는 속도 %/s', path: 'flight.seaWet', min: 0, max: 200, step: 5 },
    ],
  },
  {
    title: '비행기',
    fields: [
      { label: '바람에 밀리는 거리 (A)', path: 'plane.dashDist', min: 60, max: 260, step: 5 },
      { label: '감속 계수', path: 'plane.decay', min: 4, max: 24, step: 1 },
      { label: 'B 최소 거리', path: 'plane.bMin', min: 30, max: 200, step: 5 },
      { label: 'B 최대 거리', path: 'plane.bMax', min: 80, max: 320, step: 5 },
      { label: 'B 최대 스와이프', path: 'plane.bSwipeCap', min: 60, max: 400, step: 10 },
      { label: '최소 스와이프', path: 'plane.minSwipe', min: 5, max: 60, step: 1 },
      { label: '입력 버퍼(초)', path: 'plane.bufferTime', min: 0, max: 0.5, step: 0.01 },
      { label: '판정 반지름', path: 'plane.radius', min: 4, max: 18, step: 1 },
    ],
  },
  {
    title: '젖음',
    fields: [
      { label: '빗방울 1회 젖음 %', path: 'wet.perHit', min: 1, max: 25, step: 1 },
      { label: '피격 후 무적(초)', path: 'wet.invuln', min: 0, max: 1.5, step: 0.05 },
      { label: '쿨다운 보송', path: 'wet.cooldown.0', min: 0.05, max: 0.6, step: 0.01 },
      { label: '쿨다운 축축', path: 'wet.cooldown.1', min: 0.05, max: 0.6, step: 0.01 },
      { label: '쿨다운 흠뻑', path: 'wet.cooldown.2', min: 0.05, max: 0.6, step: 0.01 },
      { label: '쿨다운 한계', path: 'wet.cooldown.3', min: 0.05, max: 0.6, step: 0.01 },
      { label: '거리 배율 축축', path: 'wet.distMul.1', min: 0.3, max: 1, step: 0.05 },
      { label: '거리 배율 흠뻑', path: 'wet.distMul.2', min: 0.3, max: 1, step: 0.05 },
      { label: '거리 배율 한계', path: 'wet.distMul.3', min: 0.3, max: 1, step: 0.05 },
      { label: '처짐 축축 px/s', path: 'wet.sag.1', min: 0, max: 80, step: 1 },
      { label: '처짐 흠뻑 px/s', path: 'wet.sag.2', min: 0, max: 80, step: 1 },
      { label: '처짐 한계 px/s', path: 'wet.sag.3', min: 0, max: 80, step: 1 },
    ],
  },
  {
    title: '번개',
    fields: [
      { label: '기둥 폭', path: 'bolt.width', min: 30, max: 140, step: 5 },
      { label: '낙뢰 판정(초)', path: 'bolt.strikeTime', min: 0.05, max: 0.5, step: 0.01 },
      { label: '반응 시간 가정', path: 'bolt.reaction', min: 0.1, max: 0.6, step: 0.01 },
      { label: '입력 지연 가정', path: 'bolt.inputLag', min: 0, max: 0.2, step: 0.01 },
      { label: '안전 여유 px', path: 'bolt.margin', min: 0, max: 30, step: 1 },
      { label: '연쇄 시간차', path: 'bolt.chainGap', min: 0.2, max: 1, step: 0.05 },
    ],
  },
  {
    title: '햇살 구멍',
    fields: [
      { label: '처음 반지름', path: 'sun.r0', min: 20, max: 100, step: 1 },
      { label: '축소 시간 (A·C)', path: 'sun.shrinkTime', min: 2, max: 12, step: 0.5 },
      { label: 'A 최소 반지름', path: 'sun.minR', min: 5, max: 50, step: 1 },
      { label: 'A 최소에서 유지(초)', path: 'sun.holdA', min: 0, max: 6, step: 0.5 },
      { label: 'B 축소 시간', path: 'sun.shrinkTimeB', min: 4, max: 16, step: 0.5 },
      { label: '건조 속도 %/s', path: 'sun.dryRate', min: 5, max: 60, step: 1 },
      { label: 'C 건조 속도 %/s', path: 'sun.dryRateC', min: 5, max: 80, step: 1 },
      { label: '테두리 띠 폭', path: 'sun.ring', min: 0, max: 60, step: 2 },
      { label: '테두리 비 배율', path: 'sun.ringMul', min: 1, max: 4, step: 0.25 },
      { label: '처짐 전환(초)', path: 'sun.sagBlend', min: 0, max: 1, step: 0.05 },
    ],
  },
  {
    title: '돌풍과 비',
    fields: [
      { label: '돌풍 힘 px/s', path: 'gust.force', min: 0, max: 200, step: 5 },
      { label: '돌풍 예고(초)', path: 'gust.warn', min: 0.3, max: 2, step: 0.1 },
      { label: '빗방울 양 배율', path: 'curve.rainScale', min: 0, max: 3, step: 0.1 },
      { label: '빗방울 최소 속도', path: 'rain.speedMin', min: 100, max: 600, step: 10 },
      { label: '빗방울 최대 속도', path: 'rain.speedMax', min: 100, max: 700, step: 10 },
      { label: '빗방울 판정 반지름', path: 'rain.radius', min: 1, max: 10, step: 0.5 },
    ],
  },
];

function getPath(o: unknown, path: string): unknown {
  return path.split('.').reduce((a: any, k) => a?.[k], o);
}
function setPath(o: unknown, path: string, v: unknown) {
  const ks = path.split('.');
  const last = ks.pop()!;
  const t = ks.reduce((a: any, k) => a[k], o) as any;
  t[last] = v;
}

function allPaths(): string[] {
  return SECTIONS.flatMap((s) => s.fields.map((f) => f.path));
}

export function loadTuning(cfg: Config) {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return;
    const o = JSON.parse(raw) as Record<string, unknown>;
    for (const p of allPaths()) if (p in o) setPath(cfg, p, o[p]);
  } catch {
    /* 무시 */
  }
}

function saveTuning(cfg: Config) {
  const o: Record<string, unknown> = {};
  for (const p of allPaths()) o[p] = getPath(cfg, p);
  try {
    localStorage.setItem(STORE, JSON.stringify(o));
  } catch {
    /* 무시 */
  }
}

export class DebugPanel {
  el: HTMLDivElement;
  body: HTMLDivElement;
  open = false;
  onClose: () => void = () => {};
  constructor(private cfg: Config, private game: Game) {
    this.el = document.createElement('div');
    this.el.id = 'debug';
    this.el.innerHTML = `
      <div class="dbg-head">
        <b>튜닝 패널</b>
        <button data-act="close">닫기 ✕</button>
      </div>
      <div class="dbg-actions">
        <button data-act="new">새 판</button>
        <button data-act="same">같은 시드로</button>
        <button data-act="reset">기본값으로</button>
        <button data-act="clear">기록 초기화</button>
      </div>
      <div class="dbg-body"></div>`;
    this.body = this.el.querySelector('.dbg-body')!;
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).dataset?.act;
      if (!act) return;
      if (act === 'close') this.hide();
      if (act === 'new') { this.hide(true); this.game.newRun(); }
      if (act === 'same') { this.hide(true); if (this.game.lastSeed) this.game.sameSeedRetry(); else this.game.newRun(); }
      if (act === 'reset') { Object.assign(this.cfg, structuredCloneCfg(defaultConfig())); saveTuning(this.cfg); this.build(); }
      if (act === 'clear') {
        const b = e.target as HTMLButtonElement;
        if (b.dataset.armed) { this.game.resetRecords(); this.build(); b.textContent = '기록 초기화'; delete b.dataset.armed; }
        else { b.dataset.armed = '1'; b.textContent = '한 번 더 누르면 삭제'; }
      }
    });
    // 패널 안 터치가 게임으로 새지 않게
    for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchmove']) this.el.addEventListener(ev, (e) => e.stopPropagation());
  }

  show() {
    this.build();
    this.el.classList.add('open');
    this.open = true;
  }

  hide(silent = false) {
    this.el.classList.remove('open');
    this.open = false;
    if (!silent) this.onClose();
  }

  private build() {
    const cfg = this.cfg;
    let html = '';
    for (const s of SECTIONS) {
      html += `<h3>${s.title}</h3>`;
      if (s.note) html += `<p class="note">${s.note}</p>`;
      for (const f of s.fields) {
        const v = getPath(cfg, f.path);
        if ('options' in f) {
          html += `<label>${f.label}<select data-path="${f.path}">${f.options
            .map(([val, lab]) => `<option value="${val}" ${String(v) === val ? 'selected' : ''}>${lab}</option>`)
            .join('')}</select></label>`;
        } else if ('check' in f) {
          html += `<label class="chk"><input type="checkbox" data-path="${f.path}" ${v ? 'checked' : ''}/> ${f.label}</label>`;
        } else {
          html += `<label>${f.label} <span class="val">${fmt(v as number)}</span>
            <input type="range" data-path="${f.path}" min="${f.min}" max="${f.max}" step="${f.step}" value="${v}"/></label>`;
        }
      }
    }
    const runs = this.game.saved.runs.slice(0, 12);
    html += `<h3>최근 판 기록</h3>`;
    html += runs.length
      ? `<table><tr><th>시간</th><th>원인</th><th>대시</th><th>햇살</th><th>방식</th><th>시드</th></tr>${runs
          .map((r) => `<tr><td>${r.time}</td><td>${r.cause === 'bolt' ? '번개' : r.cause === 'crash' ? '추락' : '-'}</td><td>${r.dashes}</td><td>${r.sun}%</td><td>대시${r.dashMode}/햇살${r.sunMode}</td><td>${r.seed}</td></tr>`)
          .join('')}</table>`
      : `<p class="note">아직 없어요.</p>`;
    this.body.innerHTML = html;
    this.body.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-path]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const path = inp.dataset.path!;
        let v: unknown;
        if (inp instanceof HTMLInputElement && inp.type === 'checkbox') v = inp.checked;
        else if (inp instanceof HTMLInputElement) {
          v = Number(inp.value);
          const span = inp.parentElement?.querySelector('.val');
          if (span) span.textContent = fmt(v as number);
        } else {
          const cur = getPath(cfg, path);
          v = typeof cur === 'number' ? Number(inp.value) : inp.value;
        }
        setPath(cfg, path, v);
        saveTuning(cfg);
      });
    });
  }
}

function fmt(v: number) {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

function structuredCloneCfg(c: Config): Config {
  return JSON.parse(JSON.stringify(c));
}
