import * as Phaser from 'phaser';
import mapData from '../../data/maps/prototype.json';
import { planEnemyTurn } from '../battle/ai';
import { Battle } from '../battle/battle';
import { attack, preview } from '../battle/combat';
import { key, reachable, targetsFrom } from '../battle/grid';
import { MapDef, Pos, TERRAIN_RULES, Unit } from '../battle/types';

/**
 * 세로(휴대폰) 화면 기준 배치. 논리 좌표는 540×960이고,
 * 실제 캔버스는 RES배 크기로 그려서 고해상도 화면에서도 선명하게 보인다.
 */
export const VIEW_W = 540;
export const VIEW_H = 960;
export const RES = 2;

const TILE = 60;
const TOP = 64; // 상단 정보줄 높이
const COLS = 9;
const ROWS = 12;
const MAP_W = COLS * TILE;
const MAP_BOTTOM = TOP + ROWS * TILE; // 784
const BTN_Y = VIEW_H - 40;
const FONT = 'system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

const COLORS = {
  plain: 0x8c8c8c,
  forest: 0x67736a,
  rock: 0x3e3e42,
  gridLine: 0x2a2a2e,
  move: 0x5b9bd5,
  danger: 0xd9534f,
  ally: 0x6fa8dc,
  enemy: 0xe06666,
  unitFill: 0xd8d8d8,
  text: '#f0f0f0',
  dim: '#a0a0a8',
  gold: '#ffd966',
};

type Mode = 'idle' | 'moving' | 'menu' | 'busy' | 'over';

interface UnitView { body: Phaser.GameObjects.Container; hpBar: Phaser.GameObjects.Rectangle }
interface Button { c: Phaser.GameObjects.Container; label: Phaser.GameObjects.Text }

export class BattleScene extends Phaser.Scene {
  battle!: Battle;
  mode: Mode = 'idle';
  selected: Unit | null = null;
  moveTiles = new Map<string, Pos>();
  targets: Unit[] = [];
  pendingTarget: Unit | null = null;

  private views = new Map<string, UnitView>();
  private overlay!: Phaser.GameObjects.Graphics;
  private tapBox!: Phaser.GameObjects.Graphics;
  private topText!: Phaser.GameObjects.Text;
  private infoText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private origin: Pos | null = null;
  /** 적을 탭했을 때 그 적이 닿을 수 있는 범위를 보여준다 */
  private inspected: Unit | null = null;
  private endTurnArmed = false;
  btns!: { attack: Button; wait: Button; cancel: Button; endTurn: Button };

  constructor() { super('battle'); }

  create() {
    this.cameras.main.setOrigin(0, 0).setZoom(RES);
    this.battle = new Battle(mapData as unknown as MapDef);
    // 자동 플레이 테스트용 (주소 끝에 ?debug 를 붙였을 때만)
    if (location.search.includes('debug')) Object.assign(window, { __scene: this });
    this.views.clear();
    this.mode = 'idle';
    this.selected = null;
    this.inspected = null;
    this.pendingTarget = null;
    this.endTurnArmed = false;

    this.drawMap();
    this.overlay = this.add.graphics().setDepth(1);
    this.tapBox = this.add.graphics().setDepth(2);
    for (const u of this.battle.units) this.createUnitView(u);
    this.createHud();

    this.input.mouse?.disableContextMenu();
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onTap(p));
    this.input.keyboard?.on('keydown-ESC', () => this.cancel());

    this.refreshHud();
    this.showInfo(null);
    void this.banner('아군 턴');
  }

  // ───────── 그리기 ─────────

  private text(x: number, y: number, s: string, style: Phaser.Types.GameObjects.Text.TextStyle = {}) {
    return this.add.text(x, y, s, { fontFamily: FONT, color: COLORS.text, resolution: RES, ...style });
  }

  private tileXY(p: Pos) { return { x: p.x * TILE + TILE / 2, y: TOP + p.y * TILE + TILE / 2 }; }

  private drawMap() {
    const g = this.add.graphics().setDepth(0);
    const { grid } = this.battle;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const t = grid.terrain({ x, y });
        const px = x * TILE, py = TOP + y * TILE;
        g.fillStyle(COLORS[t], 1).fillRect(px, py, TILE, TILE);
        g.lineStyle(1, COLORS.gridLine, 1).strokeRect(px, py, TILE, TILE);
        if (t === 'forest') {
          g.fillStyle(0x56615a, 1);
          g.fillTriangle(px + 14, py + 42, px + 23, py + 18, px + 32, py + 42);
          g.fillTriangle(px + 30, py + 46, px + 39, py + 22, px + 48, py + 46);
        } else if (t === 'rock') {
          g.lineStyle(3, 0x2a2a2e, 1);
          g.lineBetween(px + 15, py + 15, px + TILE - 15, py + TILE - 15);
          g.lineBetween(px + TILE - 15, py + 15, px + 15, py + TILE - 15);
        }
      }
    }
  }

  private createUnitView(u: Unit) {
    const { x, y } = this.tileXY(u);
    const outline = u.team === 'ally' ? COLORS.ally : COLORS.enemy;
    const shape = u.team === 'ally'
      ? this.add.circle(0, -2, 22, COLORS.unitFill)
      : this.add.polygon(0, -2, [24, 0, 48, 24, 24, 48, 0, 24], COLORS.unitFill);
    shape.setStrokeStyle(4, outline);
    const label = this.text(0, -3, u.name[0], { fontSize: '20px', color: '#222', fontStyle: 'bold' }).setOrigin(0.5);
    const hpBg = this.add.rectangle(-22, 24, 44, 6, 0x222222).setOrigin(0, 0.5);
    const hpBar = this.add.rectangle(-22, 24, 44, 6, outline).setOrigin(0, 0.5);
    const parts: Phaser.GameObjects.GameObject[] = [shape, label, hpBg, hpBar];
    if (u.id === this.battle.def.leader) {
      parts.push(this.add.star(18, -20, 5, 5, 9, 0xffd966).setStrokeStyle(1, 0x333333));
    }
    const body = this.add.container(x, y, parts).setDepth(3);
    this.views.set(u.id, { body, hpBar });
  }

  private refreshUnit(u: Unit) {
    const v = this.views.get(u.id);
    if (!v) return;
    v.hpBar.width = 44 * (u.hp / u.maxHp);
    v.body.setAlpha(u.team === this.battle.phase && u.acted ? 0.45 : 1);
  }

  private createHud() {
    this.add.rectangle(0, 0, VIEW_W, TOP, 0x111114).setOrigin(0).setDepth(5);
    this.topText = this.text(16, 18, '', { fontSize: '20px', fontStyle: 'bold' }).setOrigin(0, 0.5).setDepth(6);
    this.hintText = this.text(16, 46, '', { fontSize: '16px', color: COLORS.gold }).setOrigin(0, 0.5).setDepth(6);

    this.add.rectangle(0, MAP_BOTTOM, VIEW_W, VIEW_H - MAP_BOTTOM, 0x232328).setOrigin(0).setDepth(5);
    this.infoText = this.text(16, MAP_BOTTOM + 8, '', { fontSize: '19px', lineSpacing: 4, wordWrap: { width: VIEW_W - 32 } }).setDepth(6);

    const w = 160, gap = 10, x0 = 16 + w / 2;
    this.btns = {
      attack: this.button(x0, BTN_Y, w, '공격', () => { if (this.pendingTarget && this.selected) void this.doAttack(this.selected, this.pendingTarget); }, 0x7a3434),
      wait: this.button(x0 + w + gap, BTN_Y, w, '대기', () => this.finishAction()),
      cancel: this.button(x0 + 2 * (w + gap), BTN_Y, w, '취소', () => this.cancel()),
      endTurn: this.button(VIEW_W - 16 - w / 2, BTN_Y, w, '턴 종료', () => this.onEndTurn()),
    };
  }

  private button(x: number, y: number, w: number, label: string, onClick: () => void, fill = 0x3a3a42): Button {
    const h = 56;
    const bg = this.add.rectangle(0, 0, w, h, fill).setStrokeStyle(2, 0x6a6a74);
    const txt = this.text(0, 0, label, { fontSize: '20px', fontStyle: 'bold' }).setOrigin(0.5);
    const c = this.add.container(x, y, [bg, txt]).setDepth(8).setSize(w, h);
    c.setInteractive({ useHandCursor: true });
    c.on('pointerdown', (_p: Phaser.Input.Pointer, _x: number, _y: number, e: Phaser.Types.Input.EventData) => {
      e.stopPropagation();
      bg.setFillStyle(0x60606a);
      this.time.delayedCall(90, () => bg.setFillStyle(fill));
      onClick();
    });
    return { c, label: txt };
  }

  /** 상황에 맞는 버튼만 보여준다 */
  private refreshButtons() {
    const { attack, wait, cancel, endTurn } = this.btns;
    const menu = this.mode === 'menu';
    const allyIdle = this.battle.phase === 'ally' && (this.mode === 'idle' || this.mode === 'moving');
    attack.c.setVisible(menu && !!this.pendingTarget);
    wait.c.setVisible(menu);
    cancel.c.setVisible(menu || this.mode === 'moving');
    endTurn.c.setVisible(allyIdle && this.mode === 'idle');
    endTurn.label.setText(this.endTurnArmed ? '정말 종료?' : '턴 종료');

    let hint = '';
    if (this.mode === 'idle' && this.battle.phase === 'ally') hint = '아군을 탭해서 고르세요 · 적을 탭하면 닿는 범위';
    if (this.mode === 'moving') hint = '파란 칸을 탭해서 이동 (제자리는 자기 칸)';
    if (menu) hint = this.targets.length ? (this.pendingTarget ? '[공격]을 누르거나 같은 적을 한 번 더 탭' : '빨간 칸의 적을 탭해서 공격 대상 고르기') : '공격할 수 있는 적이 없어요';
    this.hintText.setText(hint);
  }

  private refreshHud() {
    const phase = this.battle.phase === 'ally' ? '아군 턴' : '적 턴';
    const left = this.battle.alive('ally').filter((u) => !u.acted).length;
    this.topText.setText(`${this.battle.turn}턴 · ${phase}` + (this.battle.phase === 'ally' ? `   행동 가능 ${left}명` : ''));
    for (const u of this.battle.units) this.refreshUnit(u);
    this.refreshButtons();
  }

  private showInfo(u: Unit | null, at?: Pos) {
    const lines: string[] = [];
    if (u) {
      const side = u.team === 'ally' ? '아군' : '적';
      const [min, max] = u.range;
      lines.push(`${u.name} (${side})   체력 ${u.hp}/${u.maxHp}`);
      lines.push(`공격 ${u.atk} · 방어 ${u.def} · 기술 ${u.skl} · 민첩 ${u.agi}`);
      lines.push(`이동 ${u.move} · 사거리 ${min === max ? max : `${min}~${max}`}`);
    }
    const p = at ?? u;
    if (!u && !p) lines.push(`승리 조건: ${this.battle.def.victory}`, `패배 조건: ${this.battle.def.defeat}`);
    if (p) lines.push(`지형: ${TERRAIN_RULES[this.battle.grid.terrain(p)].label}`);
    if (this.pendingTarget && this.selected) {
      const t = this.pendingTarget;
      const pr = preview(this.selected, t, this.battle.grid);
      const after = Math.max(0, t.hp - pr.damage);
      lines.length = 0;
      lines.push(`${this.selected.name} → ${t.name}`);
      lines.push(`피해 ${pr.damage} · 명중 ${pr.hit}%`);
      lines.push(`적 체력 ${t.hp} → ${after}${after === 0 ? '  (격파!)' : ''}`);
      this.infoText.setColor(COLORS.gold);
    } else {
      this.infoText.setColor(COLORS.text);
    }
    this.infoText.setText(lines.join('\n'));
  }

  private fillTile(g: Phaser.GameObjects.Graphics, p: Pos, color: number, alpha: number) {
    g.fillStyle(color, alpha).fillRect(p.x * TILE + 1, TOP + p.y * TILE + 1, TILE - 2, TILE - 2);
  }

  /** 유닛이 이동 후 공격할 수 있는 칸들 (이동 칸 제외) */
  private threatTiles(u: Unit, moves: Map<string, Pos>) {
    const out = new Map<string, Pos>();
    const [min, max] = u.range;
    for (const t of moves.values()) {
      for (let dx = -max; dx <= max; dx++) for (let dy = -max; dy <= max; dy++) {
        const d = Math.abs(dx) + Math.abs(dy);
        const p = { x: t.x + dx, y: t.y + dy };
        if (d >= min && d <= max && this.battle.grid.inBounds(p) && !moves.has(key(p))) out.set(key(p), p);
      }
    }
    return out;
  }

  private drawOverlay() {
    const g = this.overlay.clear();
    if (this.mode === 'idle' && this.inspected) {
      const moves = reachable(this.battle.grid, this.inspected, this.battle.units);
      for (const p of this.threatTiles(this.inspected, moves).values()) this.fillTile(g, p, COLORS.danger, 0.3);
      for (const p of moves.values()) this.fillTile(g, p, COLORS.danger, 0.3);
    }
    if (this.mode === 'moving' && this.selected) {
      for (const p of this.threatTiles(this.selected, this.moveTiles).values()) this.fillTile(g, p, COLORS.danger, 0.18);
      for (const p of this.moveTiles.values()) this.fillTile(g, p, COLORS.move, 0.45);
    }
    if (this.mode === 'menu') {
      for (const t of this.targets) this.fillTile(g, t, COLORS.danger, t === this.pendingTarget ? 0.75 : 0.45);
    }
    if (this.selected) {
      g.lineStyle(3, 0xffffff, 1).strokeRect(this.selected.x * TILE + 2, TOP + this.selected.y * TILE + 2, TILE - 4, TILE - 4);
    }
    this.refreshButtons();
  }

  // ───────── 입력 ─────────

  private pointerTile(p: Phaser.Input.Pointer): Pos | null {
    const pos = { x: Math.floor(p.worldX / TILE), y: Math.floor((p.worldY - TOP) / TILE) };
    return p.worldY >= TOP && p.worldY < MAP_BOTTOM && this.battle.grid.inBounds(pos) ? pos : null;
  }

  private onTap(p: Phaser.Input.Pointer) {
    if (p.rightButtonDown()) { this.cancel(); return; }
    const t = this.pointerTile(p);
    if (!t || this.mode === 'busy' || this.mode === 'over') return;
    this.disarmEndTurn();
    this.tapBox.clear().lineStyle(3, 0xffffff, 0.7).strokeRect(t.x * TILE + 1, TOP + t.y * TILE + 1, TILE - 2, TILE - 2);
    const unit = this.battle.unitAt(t.x, t.y);

    if (this.mode === 'idle') {
      if (unit && unit.team === 'ally' && !unit.acted) { this.select(unit); return; }
      this.inspected = unit && unit.team === 'enemy' ? unit : null;
      this.showInfo(unit ?? null, t);
      this.drawOverlay();
      return;
    }
    if (this.mode === 'moving' && this.selected) {
      if (this.moveTiles.has(key(t))) { void this.moveSelected(t); return; }
      if (unit && unit.team === 'ally' && !unit.acted) { this.select(unit); return; }
      if (unit) { this.showInfo(unit, t); return; }
      this.cancel();
      this.showInfo(null, t);
      return;
    }
    if (this.mode === 'menu' && this.selected) {
      const target = this.targets.find((u) => u.x === t.x && u.y === t.y);
      if (target && target === this.pendingTarget) { void this.doAttack(this.selected, target); return; }
      if (target) { this.pendingTarget = target; this.showInfo(target); this.drawOverlay(); return; }
      this.pendingTarget = null;
      this.showInfo(unit ?? this.selected, unit ? undefined : t);
      this.drawOverlay();
    }
  }

  private onEndTurn() {
    if (!(this.battle.phase === 'ally' && this.mode === 'idle')) return;
    // 실수로 누르는 일을 막기 위해, 행동 안 한 아군이 있으면 한 번 더 눌러야 종료
    const left = this.battle.alive('ally').some((u) => !u.acted);
    if (left && !this.endTurnArmed) {
      this.endTurnArmed = true;
      this.refreshButtons();
      this.time.delayedCall(2500, () => this.disarmEndTurn());
      return;
    }
    this.disarmEndTurn();
    this.clearSelection();
    void this.enemyPhase();
  }

  private disarmEndTurn() {
    if (!this.endTurnArmed) return;
    this.endTurnArmed = false;
    this.refreshButtons();
  }

  // ───────── 아군 행동 ─────────

  private select(u: Unit) {
    this.selected = u;
    this.inspected = null;
    this.pendingTarget = null;
    this.origin = { x: u.x, y: u.y };
    this.moveTiles = reachable(this.battle.grid, u, this.battle.units);
    this.mode = 'moving';
    this.showInfo(u);
    this.drawOverlay();
  }

  private async moveSelected(t: Pos) {
    const u = this.selected!;
    this.mode = 'busy';
    this.overlay.clear();
    this.tapBox.clear();
    this.refreshButtons();
    await this.tweenTo(u, t);
    this.targets = targetsFrom(u, u, this.battle.units);
    this.pendingTarget = null;
    this.mode = 'menu';
    this.showInfo(u);
    this.drawOverlay();
  }

  private async doAttack(a: Unit, d: Unit) {
    this.mode = 'busy';
    this.pendingTarget = null;
    this.overlay.clear();
    this.tapBox.clear();
    this.refreshButtons();
    await this.performAttack(a, d);
    this.finishAction();
  }

  private finishAction() {
    if (!this.selected) return;
    this.selected.acted = true;
    this.mode = 'idle';
    this.clearSelection();
    this.refreshHud();
    if (this.checkOutcome()) return;
    if (this.battle.allyPhaseDone()) void this.enemyPhase();
  }

  private cancel() {
    if (this.mode === 'menu' && this.selected && this.origin) {
      // 아직 행동 전이면 이동을 되돌린다
      const u = this.selected;
      u.x = this.origin.x; u.y = this.origin.y;
      const { x, y } = this.tileXY(u);
      this.views.get(u.id)!.body.setPosition(x, y);
      this.select(u);
      return;
    }
    if (this.mode === 'moving') this.clearSelection();
  }

  private clearSelection() {
    this.selected = null;
    this.origin = null;
    this.inspected = null;
    this.pendingTarget = null;
    this.moveTiles.clear();
    this.targets = [];
    this.tapBox.clear();
    if (this.mode === 'moving' || this.mode === 'menu') this.mode = 'idle';
    this.showInfo(null);
    this.drawOverlay();
  }

  // ───────── 적 턴 ─────────

  private async enemyPhase() {
    this.mode = 'busy';
    this.battle.startPhase('enemy');
    this.refreshHud();
    await this.banner('적 턴');
    for (const e of this.battle.alive('enemy')) {
      if (this.battle.outcome() !== 'ongoing') break;
      const plan = planEnemyTurn(this.battle.grid, e, this.battle.units);
      if (plan.moveTo.x !== e.x || plan.moveTo.y !== e.y) await this.tweenTo(e, plan.moveTo);
      if (plan.target) await this.performAttack(e, plan.target);
      e.acted = true;
      this.refreshUnit(e);
      await this.wait(150);
    }
    if (this.checkOutcome()) return;
    this.battle.startPhase('ally');
    this.refreshHud();
    await this.banner('아군 턴');
    this.mode = 'idle';
    this.refreshButtons();
  }

  // ───────── 공용 연출 ─────────

  private async performAttack(a: Unit, d: Unit) {
    const av = this.views.get(a.id)!.body, dv = this.views.get(d.id)!.body;
    const dx = (dv.x - av.x) * 0.25, dy = (dv.y - av.y) * 0.25;
    await this.tween({ targets: av, x: av.x + dx, y: av.y + dy, duration: 110, yoyo: true });
    const r = attack(a, d, this.battle.grid);
    const { x, y } = this.tileXY(d);
    const pop = this.text(x, y - 22, r.hitRoll ? `-${r.damage}` : '빗나감!', {
      fontSize: r.hitRoll ? '30px' : '22px', fontStyle: 'bold',
      color: r.hitRoll ? '#ff6b6b' : '#e0e0e0', stroke: '#000', strokeThickness: 5,
    }).setOrigin(0.5).setDepth(9);
    if (r.hitRoll) {
      void this.tween({ targets: dv, alpha: 0.3, duration: 70, yoyo: true, repeat: 1 });
      if (navigator.vibrate && d.team === 'ally') navigator.vibrate(40);
    }
    this.refreshUnit(d);
    await this.tween({ targets: pop, y: y - 58, alpha: 0, duration: 750, ease: 'Cubic.easeOut' });
    pop.destroy();
    if (r.defeated) {
      await this.tween({ targets: dv, alpha: 0, scale: 0.4, duration: 300 });
      dv.setVisible(false);
    }
  }

  private async tweenTo(u: Unit, t: Pos) {
    u.x = t.x; u.y = t.y;
    const { x, y } = this.tileXY(t);
    await this.tween({ targets: this.views.get(u.id)!.body, x, y, duration: 220, ease: 'Sine.easeInOut' });
  }

  checkOutcome(): boolean {
    const o = this.battle.outcome();
    if (o === 'ongoing') return false;
    this.mode = 'over';
    this.overlay.clear();
    this.tapBox.clear();
    this.refreshHud();
    this.hintText.setText('');
    const cx = MAP_W / 2, cy = TOP + (ROWS * TILE) / 2;
    this.add.rectangle(0, 0, VIEW_W, VIEW_H, 0x000000, 0.6).setOrigin(0).setDepth(20);
    this.text(cx, cy - 60, o === 'victory' ? '승리!' : '패배...', {
      fontSize: '64px', fontStyle: 'bold', color: o === 'victory' ? COLORS.gold : '#e06666', stroke: '#000', strokeThickness: 6,
    }).setOrigin(0.5).setDepth(21);
    this.text(cx, cy + 4, `${this.battle.turn}턴 만에 ${o === 'victory' ? '해적단을 쫓아냈다' : '토리가 쓰러졌다'}`, { fontSize: '22px' })
      .setOrigin(0.5).setDepth(21);
    this.button(cx, cy + 80, 220, '다시 하기', () => this.scene.restart()).c.setDepth(22);
    return true;
  }

  private banner(text: string) {
    const t = this.text(MAP_W / 2, TOP + (ROWS * TILE) / 2, text, {
      fontSize: '44px', fontStyle: 'bold', stroke: '#000', strokeThickness: 6,
    }).setOrigin(0.5).setDepth(15).setAlpha(0);
    return this.tween({ targets: t, alpha: 1, duration: 200, yoyo: true, hold: 450 }).then(() => t.destroy());
  }

  private tween(cfg: Phaser.Types.Tweens.TweenBuilderConfig): Promise<void> {
    return new Promise((resolve) => this.tweens.add({ ...cfg, onComplete: () => resolve() }));
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => this.time.delayedCall(ms, resolve));
  }
}
