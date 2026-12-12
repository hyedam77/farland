export type Terrain = 'plain' | 'forest' | 'rock';
export type Team = 'ally' | 'enemy';

export interface Pos { x: number; y: number }

export interface UnitDef {
  id: string;
  name: string;
  team: Team;
  x: number;
  y: number;
  hp: number;
  atk: number;
  def: number;
  skl: number; // 기술: 명중에 영향
  agi: number; // 민첩: 회피에 영향
  move: number;
  range: [number, number]; // [최소, 최대] 사거리 (맨해튼 거리)
  /** 적 성향: charge = 가장 가까운 상대에게 돌진(기본), guard = 자리를 지키다 닿는 상대만 공격 */
  ai?: 'charge' | 'guard';
}

export interface Unit extends UnitDef {
  maxHp: number;
  moved: boolean;
  acted: boolean;
}

export interface MapDef {
  name: string;
  victory: string;
  defeat: string;
  leader: string;
  legend: Record<string, Terrain>;
  tiles: string[];
  units: UnitDef[];
}

/** 지형별 규칙. 이동 비용 Infinity = 지나갈 수 없음 */
export const TERRAIN_RULES: Record<Terrain, { cost: number; def: number; label: string }> = {
  plain: { cost: 1, def: 0, label: '평지' },
  forest: { cost: 2, def: 2, label: '숲 (방어 +2, 이동 2칸 소모)' },
  rock: { cost: Infinity, def: 0, label: '바위 (통과 불가)' },
};
