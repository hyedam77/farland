// 최고 기록과 마일스톤만 기기(브라우저)에 저장. 저장소가 막힌 환경에서도 죽지 않게 감싼다.
const KEY = 'paper-plane-storm.v1';

export interface Saved {
  best: number;
  milestones: number[]; // 달성한 적 있는 마일스톤(초)
  runs: RunLog[];
}

export interface RunLog {
  time: number;
  cause: 'bolt' | 'crash' | 'quit';
  dashes: number;
  sun: number; // 햇살로 회복한 젖음 합계 %
  dashMode: string;
  sunMode: string;
  seed: number;
}

const memory: Saved = { best: 0, milestones: [], runs: [] };

export function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw);
      return { best: Number(v.best) || 0, milestones: Array.isArray(v.milestones) ? v.milestones : [], runs: Array.isArray(v.runs) ? v.runs : [] };
    }
  } catch {
    /* 저장소 사용 불가 */
  }
  return { ...memory, runs: [...memory.runs] };
}

export function save(s: Saved) {
  memory.best = s.best;
  memory.milestones = s.milestones;
  memory.runs = s.runs;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 무시 */
  }
}
