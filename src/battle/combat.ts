import { Grid } from './grid';
import { TERRAIN_RULES, Unit } from './types';

export interface AttackPreview { damage: number; hit: number }
export interface AttackResult extends AttackPreview { hitRoll: boolean; defeated: boolean }

/** 피해 = 공격력 − (방어력 + 지형 방어), 최소 1 / 명중 = 90% + (기술 − 상대 민첩) × 2%, 10~100% */
export function preview(attacker: Unit, defender: Unit, grid: Grid): AttackPreview {
  const terrainDef = TERRAIN_RULES[grid.terrain(defender)].def;
  const damage = Math.max(1, attacker.atk - (defender.def + terrainDef));
  const hit = Math.min(100, Math.max(10, 90 + (attacker.skl - defender.agi) * 2));
  return { damage, hit };
}

export function attack(attacker: Unit, defender: Unit, grid: Grid, rng: () => number = Math.random): AttackResult {
  const p = preview(attacker, defender, grid);
  const hitRoll = rng() * 100 < p.hit;
  if (hitRoll) defender.hp = Math.max(0, defender.hp - p.damage);
  return { ...p, hitRoll, defeated: defender.hp <= 0 };
}
