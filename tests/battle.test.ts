import { describe, expect, it } from 'vitest';
import mapDef from '../data/maps/prototype.json';
import { planEnemyTurn } from '../src/battle/ai';
import { Battle } from '../src/battle/battle';
import { attack, preview } from '../src/battle/combat';
import { Grid, key, reachable } from '../src/battle/grid';
import { MapDef, Unit } from '../src/battle/types';

const legend = { '.': 'plain', f: 'forest', '#': 'rock' } as const;
const mk = (o: Partial<Unit> & Pick<Unit, 'id' | 'team' | 'x' | 'y'>): Unit => ({
  name: o.id, hp: 10, maxHp: 10, atk: 5, def: 1, skl: 5, agi: 5, move: 3, range: [1, 1], moved: false, acted: false, ...o,
});

describe('이동 범위', () => {
  it('평지에서는 이동력만큼 맨해튼 거리로 퍼진다', () => {
    const g = Grid.parse(['.....', '.....', '.....', '.....', '.....'], legend);
    const u = mk({ id: 'a', team: 'ally', x: 2, y: 2, move: 2 });
    expect(reachable(g, u, [u]).size).toBe(13);
  });

  it('숲은 2칸 몫을 쓰고 바위는 못 지나간다', () => {
    const g = Grid.parse(['.f#..'], legend);
    const u = mk({ id: 'a', team: 'ally', x: 0, y: 0, move: 3 });
    expect([...reachable(g, u, [u]).keys()].sort()).toEqual(['0,0', '1,0']);
  });

  it('아군은 통과하지만 적은 막고, 사람이 있는 칸엔 못 선다', () => {
    const g = Grid.parse(['....'], legend);
    const u = mk({ id: 'a', team: 'ally', x: 0, y: 0, move: 3 });
    const friend = mk({ id: 'b', team: 'ally', x: 1, y: 0 });
    expect([...reachable(g, u, [u, friend]).keys()].sort()).toEqual(['0,0', '2,0', '3,0']);
    const foe = mk({ id: 'c', team: 'enemy', x: 1, y: 0 });
    expect([...reachable(g, u, [u, foe]).keys()]).toEqual(['0,0']);
  });
});

describe('전투 계산', () => {
  const g = Grid.parse(['.f'], legend);
  it('피해 = 공격 − 방어 − 숲 보정, 최소 1', () => {
    const a = mk({ id: 'a', team: 'ally', x: 0, y: 0, atk: 8 });
    const plainFoe = mk({ id: 'b', team: 'enemy', x: 0, y: 0, def: 3 });
    const forestFoe = mk({ id: 'c', team: 'enemy', x: 1, y: 0, def: 3 });
    expect(preview(a, plainFoe, g).damage).toBe(5);
    expect(preview(a, forestFoe, g).damage).toBe(3);
    expect(preview(mk({ id: 'w', team: 'ally', x: 0, y: 0, atk: 1 }), forestFoe, g).damage).toBe(1);
  });

  it('명중 = 90 + (기술 − 민첩) × 2, 10~100 사이', () => {
    const a = mk({ id: 'a', team: 'ally', x: 0, y: 0, skl: 8 });
    expect(preview(a, mk({ id: 'b', team: 'enemy', x: 0, y: 0, agi: 5 }), g).hit).toBe(96);
    expect(preview(a, mk({ id: 'b', team: 'enemy', x: 0, y: 0, agi: 0 }), g).hit).toBe(100);
  });

  it('빗나가면 체력이 그대로다', () => {
    const a = mk({ id: 'a', team: 'ally', x: 0, y: 0, skl: 0 });
    const b = mk({ id: 'b', team: 'enemy', x: 0, y: 0, agi: 0 });
    const r = attack(a, b, g, () => 0.99);
    expect(r.hitRoll).toBe(false);
    expect(b.hp).toBe(10);
  });
});

describe('적 AI', () => {
  it('쓰러뜨릴 수 있는 상대를 먼저 노린다', () => {
    const g = Grid.parse(['.....', '.....', '.....'], legend);
    const e = mk({ id: 'e', team: 'enemy', x: 2, y: 1, atk: 6, move: 2 });
    const tough = mk({ id: 't', team: 'ally', x: 0, y: 1, hp: 20, maxHp: 20, def: 0 });
    const weak = mk({ id: 'w', team: 'ally', x: 4, y: 1, hp: 3, def: 0 });
    const plan = planEnemyTurn(g, e, [e, tough, weak]);
    expect(plan.target?.id).toBe('w');
  });

  it('닿는 상대가 없으면 바위를 돌아서 다가간다', () => {
    const g = Grid.parse(['......', '#####.', '......'], legend);
    const e = mk({ id: 'e', team: 'enemy', x: 0, y: 0, move: 2 });
    const a = mk({ id: 'a', team: 'ally', x: 0, y: 2 });
    const plan = planEnemyTurn(g, e, [e, a]);
    expect(plan.target).toBeNull();
    expect(key(plan.moveTo)).toBe('2,0');
  });
});

describe('적 성향', () => {
  it('guard 성향은 닿는 상대가 없으면 제자리를 지킨다', () => {
    const g = Grid.parse(['......'], legend);
    const e = mk({ id: 'e', team: 'enemy', x: 5, y: 0, move: 2, ai: 'guard' });
    const a = mk({ id: 'a', team: 'ally', x: 0, y: 0 });
    expect(key(planEnemyTurn(g, e, [e, a]).moveTo)).toBe('5,0');
    a.x = 3;
    expect(planEnemyTurn(g, e, [e, a]).target?.id).toBe('a');
  });
});

describe('프로토타입 맵', () => {
  it('맵 데이터가 올바르고, 승패 판정이 동작한다', () => {
    const b = new Battle(mapDef as unknown as MapDef);
    expect(b.grid.width).toBe(9);
    expect(b.grid.height).toBe(12);
    expect(b.outcome()).toBe('ongoing');
    for (const u of b.alive('enemy')) u.hp = 0;
    expect(b.outcome()).toBe('victory');
    const b2 = new Battle(mapDef as unknown as MapDef);
    b2.units.find((u) => u.id === 'tori')!.hp = 0;
    expect(b2.outcome()).toBe('defeat');
  });
});
