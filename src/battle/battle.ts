import { Grid } from './grid';
import { MapDef, Team, Unit } from './types';

export type Outcome = 'ongoing' | 'victory' | 'defeat';

/** 한 판의 전투 상태. 그리기와 상관없는 순수한 규칙만 담는다. */
export class Battle {
  readonly grid: Grid;
  readonly units: Unit[];
  turn = 1;
  phase: Team = 'ally';

  constructor(readonly def: MapDef) {
    this.grid = Grid.parse(def.tiles, def.legend);
    this.units = def.units.map((u) => ({ ...u, range: [...u.range] as [number, number], maxHp: u.hp, moved: false, acted: false }));
  }

  alive(team?: Team): Unit[] {
    return this.units.filter((u) => u.hp > 0 && (!team || u.team === team));
  }

  unitAt(x: number, y: number): Unit | undefined {
    return this.alive().find((u) => u.x === x && u.y === y);
  }

  outcome(): Outcome {
    const leader = this.units.find((u) => u.id === this.def.leader);
    if ((leader && leader.hp <= 0) || this.alive('ally').length === 0) return 'defeat';
    if (this.alive('enemy').length === 0) return 'victory';
    return 'ongoing';
  }

  /** 아군이 모두 행동을 마쳤는가 */
  allyPhaseDone(): boolean {
    return this.alive('ally').every((u) => u.acted);
  }

  startPhase(team: Team) {
    if (team === 'ally' && this.phase === 'enemy') this.turn += 1;
    this.phase = team;
    for (const u of this.units) { u.moved = false; u.acted = false; }
  }
}
