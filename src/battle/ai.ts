import { preview } from './combat';
import { distanceField, Grid, key, reachable, targetsFrom } from './grid';
import { Pos, Unit } from './types';

export interface AiPlan { moveTo: Pos; target: Unit | null }

/**
 * 프로토타입 적 AI:
 * 1) 이번 턴에 때릴 수 있는 상대가 있으면, 쓰러뜨릴 수 있는 상대 > 기대 피해가 큰 상대 순으로 고른다.
 *    같은 조건이면 방어 지형(숲)에 서는 칸, 덜 움직이는 칸을 고른다.
 * 2) 없으면 가장 가까운 상대 쪽으로 최대한 다가간다. (guard 성향은 제자리를 지킨다)
 */
export function planEnemyTurn(grid: Grid, unit: Unit, units: Unit[]): AiPlan {
  const tiles = [...reachable(grid, unit, units).values()];
  const foes = units.filter((u) => u.hp > 0 && u.team !== unit.team);

  let best: { score: number; plan: AiPlan } | null = null;
  for (const t of tiles) {
    for (const foe of targetsFrom(unit, t, units)) {
      const { damage, hit } = preview(unit, foe, grid);
      const kill = damage >= foe.hp ? 1000 : 0;
      const expected = (Math.min(damage, foe.hp) * hit) / 100;
      const cover = grid.terrain(t) === 'forest' ? 0.5 : 0;
      const stay = t.x === unit.x && t.y === unit.y ? 0.1 : 0;
      const score = kill + expected * 10 + cover + stay;
      if (!best || score > best.score) best = { score, plan: { moveTo: t, target: foe } };
    }
  }
  if (best) return best.plan;
  if (unit.ai === 'guard') return { moveTo: { x: unit.x, y: unit.y }, target: null };

  const dist = distanceField(grid, foes);
  let moveTo: Pos = { x: unit.x, y: unit.y };
  let bestD = dist.get(key(moveTo)) ?? Infinity;
  for (const t of tiles) {
    const d = dist.get(key(t)) ?? Infinity;
    if (d < bestD) { bestD = d; moveTo = t; }
  }
  return { moveTo, target: null };
}
