import { Pos, Terrain, TERRAIN_RULES, Unit } from './types';

export class Grid {
  readonly width: number;
  readonly height: number;
  constructor(private readonly cells: Terrain[][]) {
    this.height = cells.length;
    this.width = cells[0]?.length ?? 0;
  }

  static parse(rows: string[], legend: Record<string, Terrain>): Grid {
    return new Grid(rows.map((row) => [...row].map((ch) => {
      const t = legend[ch];
      if (!t) throw new Error(`알 수 없는 지형 문자: "${ch}"`);
      return t;
    })));
  }

  inBounds(p: Pos): boolean {
    return p.x >= 0 && p.y >= 0 && p.x < this.width && p.y < this.height;
  }

  terrain(p: Pos): Terrain {
    return this.cells[p.y][p.x];
  }

  cost(p: Pos): number {
    return TERRAIN_RULES[this.terrain(p)].cost;
  }
}

export const key = (p: Pos) => `${p.x},${p.y}`;
export const manhattan = (a: Pos, b: Pos) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const DIRS: Pos[] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];

export function neighbors(grid: Grid, p: Pos): Pos[] {
  return DIRS.map((d) => ({ x: p.x + d.x, y: p.y + d.y })).filter((n) => grid.inBounds(n));
}

/**
 * 유닛이 이번 턴에 멈출 수 있는 칸들 (현재 칸 포함).
 * 아군은 통과할 수 있지만 적은 막고, 다른 유닛이 서 있는 칸에는 멈출 수 없다.
 * 반환값: 칸 키 → 남은 이동력이 아니라 소모한 비용.
 */
export function reachable(grid: Grid, unit: Unit, units: Unit[]): Map<string, Pos> {
  const alive = units.filter((u) => u.hp > 0 && u !== unit);
  const blocked = new Set(alive.filter((u) => u.team !== unit.team).map(key));
  const occupied = new Set(alive.map(key));

  const best = new Map<string, number>([[key(unit), 0]]);
  const queue: Array<{ p: Pos; c: number }> = [{ p: { x: unit.x, y: unit.y }, c: 0 }];
  while (queue.length) {
    queue.sort((a, b) => a.c - b.c);
    const { p, c } = queue.shift()!;
    if (c > (best.get(key(p)) ?? Infinity)) continue;
    for (const n of neighbors(grid, p)) {
      const nc = c + grid.cost(n);
      if (nc > unit.move || blocked.has(key(n))) continue;
      if (nc < (best.get(key(n)) ?? Infinity)) {
        best.set(key(n), nc);
        queue.push({ p: n, c: nc });
      }
    }
  }

  const result = new Map<string, Pos>();
  for (const k of best.keys()) {
    if (occupied.has(k)) continue;
    const [x, y] = k.split(',').map(Number);
    result.set(k, { x, y });
  }
  return result;
}

/** from 칸에서 공격할 수 있는 상대 유닛들 */
export function targetsFrom(unit: Unit, from: Pos, units: Unit[]): Unit[] {
  const [min, max] = unit.range;
  return units.filter((u) => {
    if (u.hp <= 0 || u.team === unit.team) return false;
    const d = manhattan(from, u);
    return d >= min && d <= max;
  });
}

/**
 * 목표들까지의 걸음 수 지도 (이동력 제한 없이, 지형 비용과 바위만 반영).
 * 적 AI가 "멀리 있는 아군에게 다가갈 때" 쓴다.
 */
export function distanceField(grid: Grid, goals: Pos[]): Map<string, number> {
  const dist = new Map<string, number>();
  const queue: Array<{ p: Pos; c: number }> = [];
  for (const g of goals) { dist.set(key(g), 0); queue.push({ p: g, c: 0 }); }
  while (queue.length) {
    queue.sort((a, b) => a.c - b.c);
    const { p, c } = queue.shift()!;
    if (c > (dist.get(key(p)) ?? Infinity)) continue;
    for (const n of neighbors(grid, p)) {
      const nc = c + grid.cost(n);
      if (!Number.isFinite(nc)) continue;
      if (nc < (dist.get(key(n)) ?? Infinity)) { dist.set(key(n), nc); queue.push({ p: n, c: nc }); }
    }
  }
  return dist;
}
