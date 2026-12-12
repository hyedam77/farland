import * as Phaser from 'phaser';
import mapData from '../../data/maps/prototype.json';
import { planEnemyTurn } from '../battle/ai';
import { Battle } from '../battle/battle';
import { attack, preview } from '../battle/combat';
import { key, reachable, targetsFrom } from '../battle/grid';
import { MapDef, Pos, TERRAIN_RULES, Unit } from '../battle/types';

const TILE = 56;
const TOP = 36;
const PANEL_X = 12 * TILE + 12;
const FONT = 'system-ui, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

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
};

type Mode = 'idle' | 'moving' | 'menu' | 'busy' | 'over';

interface UnitView { body: Phaser.GameObjects.Container; hpBar: Phaser.GameObjects.Rectangle }

export class BattleScene extends Phaser.Scene {
  battle!: Battle;
  private views = new Map<string, UnitView>();
  private overlay!: Phaser.GameObjects.Graphics;
  private hoverBox!: Phaser.GameObjects.Graphics;
  private topText!: Phaser.GameObjects.Text;
  private infoText!: Phaser.GameObjects.Text;
  private previewText!: Phaser.GameObjects.Text;
  private menu: Phaser.GameObjects.GameObject[] = [];
  private endTurnBtn!: Phaser.GameObjects.Container;

  mode: Mode = 'idle';
  private selected: Unit | null = null;
  private origin: Pos | null = null;
  private moveTiles = new Map<string, Pos>();
  private targets: Unit[] = [];

  constructor() { super('battle'); }

  create() {
    this.battle = new Battle(mapData as unknown as MapDef);
    // 자동 플레이 테스트용 (주소 끝에 ?debug 를 붙였을 때만)
    if (location.search.includes('debug')) Object.assign(window, { __scene: this });
    this.views.clear();
    this.menu = [];
    this.mode = 'idle';
    this.selected = null;

    this.drawMap();
    this.overlay = this.add.graphics().setDepth(1);
    this.hoverBox = this.add.graphics().setDepth(2);
    for (const u of this.battle.units) this.createUnitView(u);
    this.createHud();

    this.input.mouse?.disableContextMenu();
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.onHover(p));
    this.input.keyboard?.on('keydown-ESC', () => this.cancel());

    this.refreshHud();
    this.banner('아군 턴');
  }

  // ───────── 그리기 ─────────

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
          g.fillTriangle(px + 14, py + 40, px + 22, py + 18, px + 30, py + 40);
          g.fillTriangle(px + 28, py + 44, px + 36, py + 22, px + 44, py + 44);
        } else if (t === 'rock') {
          g.lineStyle(3, 0x2a2a2e, 1);
          g.lineBetween(px + 14, py + 14, px + TILE - 14, py + TILE - 14);
          g.lineBetween(px + TILE - 14, py + 14, px + 14, py + TILE - 14);
        }
      }
    }
  }

  private createUnitView(u: Unit) {
    const { x, y } = this.tileXY(u);
    const outline = u.team === 'ally' ? COLORS.ally : COLORS.enemy;
    const shape = u.team === 'ally'
      ? this.add.circle(0, 0, 20, COLORS.unitFill)
      : this.add.polygon(0, 0, [22, 0, 44, 22, 22, 44, 0, 22], COLORS.unitFill);
    shape.setStrokeStyle(4, outline);
    const label = this.add.text(0, -1, u.name[0], { fontFamily: FONT, fontSize: '18px', color: '#222', fontStyle: 'bold' }).setOrigin(0.5);
    const hpBg = this.add.rectangle(-20, 22, 40, 5, 0x222222).setOrigin(0, 0.5);
    const hpBar = this.add.rectangle(-20, 22, 40, 5, outline).setOrigin(0, 0.5);
    const parts: Phaser.GameObjects.GameObject[] = [shape, label, hpBg, hpBar];
    if (u.id === this.battle.def.leader) {
      parts.push(this.add.star(16, -16, 5, 4, 8, 0xffd966).setStrokeStyle(1, 0x333333));
    }
    const body = this.add.container(x, y, parts).setDepth(3);
    this.views.set(u.id, { body, hpBar });
  }

  private refreshUnit(u: Unit) {
    const v = this.views.get(u.id);
    if (!v) return;
    v.hpBar.width = 40 * (u.hp / u.maxHp);
    v.body.setAlpha(u.team === this.battle.phase && u.acted ? 0.45 : 1);
  }

  private createHud() {
    this.add.rectangle(0, 0, 960, TOP, 0x111114).setOrigin(0).setDepth(5);
    this.topText = this.add.text(12, TOP / 2, '', { fontFamily: FONT, fontSize: '16px', color: COLORS.text }).setOrigin(0, 0.5).setDepth(6);

    this.add.rectangle(PANEL_X - 12, TOP, 960 - PANEL_X + 12, 540 - TOP, 0x232328).setOrigin(0).setDepth(5);
    this.add.text(PANEL_X, TOP + 12, `승리: ${this.battle.def.victory}\n패배: ${this.battle.def.defeat}`, {
      fontFamily: FONT, fontSize: '14px', color: COLORS.dim, lineSpacing: 4,
    }).setDepth(6);
    this.infoText = this.add.text(PANEL_X, TOP + 70, '', { fontFamily: FONT, fontSize: '15px', color: COLORS.text, lineSpacing: 5, wordWrap: { width: 260 } }).setDepth(6);
    this.previewText = this.add.text(PANEL_X, TOP + 250, '', { fontFamily: FONT, fontSize: '15px', color: '#ffd966', lineSpacing: 5, wordWrap: { width: 260 } }).setDepth(6);
    this.add.text(PANEL_X, 540 - 118, '조작: 아군 클릭 → 파란 칸 클릭(이동)\n→ 빨간 적 클릭(공격) 또는 [대기]\n우클릭/ESC: 취소', {
      fontFamily: FONT, fontSize: '12px', color: COLORS.dim, lineSpacing: 3,
    }).setDepth(6);
    this.endTurnBtn = this.button(PANEL_X + 130, 540 - 30, 240, '턴 종료', () => {
      if (this.mode === 'idle' || this.mode === 'moving') { this.clearSelection(); void this.enemyPhase(); }
    });
  }

  private button(x: number, y: number, w: number, label: string, onClick: () => void) {
    const bg = this.add.rectangle(0, 0, w, 34, 0x3a3a42).setStrokeStyle(2, 0x6a6a74);
    const txt = this.add.text(0, 0, label, { fontFamily: FONT, fontSize: '15px', color: COLORS.text }).setOrigin(0.5);
    const c = this.add.container(x, y, [bg, txt]).setDepth(8).setSize(w, 34);
    c.setInteractive({ useHandCursor: true });
    c.on('pointerover', () => bg.setFillStyle(0x50505a));
    c.on('pointerout', () => bg.setFillStyle(0x3a3a42));
    c.on('pointerdown', (_p: Phaser.Input.Pointer, _x: number, _y: number, e: Phaser.Types.Input.EventData) => { e.stopPropagation(); onClick(); });
    return c;
  }

  private refreshHud() {
    const phase = this.battle.phase === 'ally' ? '아군 턴' : '적 턴';
    const left = this.battle.alive('ally').filter((u) => !u.acted).length;
    this.topText.setText(`${this.battle.def.name}   |   ${this.battle.turn}턴 · ${phase}` + (this.battle.phase === 'ally' ? `   |   행동 가능 ${left}명` : ''));
    this.endTurnBtn.setVisible(this.battle.phase === 'ally' && this.mode !== 'over');
    for (const u of this.battle.units) this.refreshUnit(u);
  }

  private drawOverlay() {
    const g = this.overlay.clear();
    if (this.mode === 'moving' && this.selected) {
      // 이동 후 공격할 수 있는 범위를 옅은 빨강으로 미리 보여준다
      const danger = new Set<string>();
      const [min, max] = this.selected.range;
      for (const t of this.moveTiles.values()) {
        for (let dx = -max; dx <= max; dx++) for (let dy = -max; dy <= max; dy++) {
          const d = Math.abs(dx) + Math.abs(dy);
          const p = { x: t.x + dx, y: t.y + dy };
          if (d >= min && d <= max && this.battle.grid.inBounds(p) && !this.moveTiles.has(key(p))) danger.add(key(p));
        }
      }
      for (const k of danger) {
        const [x, y] = k.split(',').map(Number);
        g.fillStyle(COLORS.danger, 0.18).fillRect(x * TILE + 1, TOP + y * TILE + 1, TILE - 2, TILE - 2);
      }
      for (const t of this.moveTiles.values()) {
        g.fillStyle(COLORS.move, 0.45).fillRect(t.x * TILE + 1, TOP + t.y * TILE + 1, TILE - 2, TILE - 2);
      }
    }
    if (this.mode === 'menu') {
      for (const t of this.targets) {
        g.fillStyle(COLORS.danger, 0.5).fillRect(t.x * TILE + 1, TOP + t.y * TILE + 1, TILE - 2, TILE - 2);
      }
    }
    if (this.selected) {
      g.lineStyle(3, 0xffffff, 1).strokeRect(this.selected.x * TILE + 2, TOP + this.selected.y * TILE + 2, TILE - 4, TILE - 4);
    }
  }

  // ───────── 입력 ─────────

  private pointerTile(p: Phaser.Input.Pointer): Pos | null {
    const pos = { x: Math.floor(p.worldX / TILE), y: Math.floor((p.worldY - TOP) / TILE) };
    return p.worldY >= TOP && this.battle.grid.inBounds(pos) ? pos : null;
  }

  private onPointerDown(p: Phaser.Input.Pointer) {
    if (p.rightButtonDown()) { this.cancel(); return; }
    const t = this.pointerTile(p);
    if (!t || this.mode === 'busy' || this.mode === 'over') return;
    const unit = this.battle.unitAt(t.x, t.y);

    if (this.mode === 'idle') {
      if (unit && unit.team === 'ally' && !unit.acted) this.select(unit);
      return;
    }
    if (this.mode === 'moving' && this.selected) {
      if (this.moveTiles.has(key(t))) { void this.moveSelected(t); return; }
      if (unit && unit.team === 'ally' && !unit.acted && unit !== this.selected) { this.select(unit); return; }
      this.cancel();
      return;
    }
    if (this.mode === 'menu' && this.selected) {
      const target = this.targets.find((u) => u.x === t.x && u.y === t.y);
      if (target) void this.doAttack(this.selected, target);
    }
  }

  private onHover(p: Phaser.Input.Pointer) {
    const t = this.pointerTile(p);
    this.hoverBox.clear();
    if (!t) return;
    this.hoverBox.lineStyle(2, 0xffffff, 0.6).strokeRect(t.x * TILE + 1, TOP + t.y * TILE + 1, TILE - 2, TILE - 2);

    const u = this.battle.unitAt(t.x, t.y);
    const terrain = TERRAIN_RULES[this.battle.grid.terrain(t)].label;
    const shown = u ?? this.selected;
    this.infoText.setText(shown ? this.describe(shown) + `\n\n지형: ${terrain}` : `지형: ${terrain}`);

    if (this.mode === 'menu' && this.selected && u && this.targets.includes(u)) {
      const pr = preview(this.selected, u, this.battle.grid);
      const after = Math.max(0, u.hp - pr.damage);
      this.previewText.setText(`▶ ${this.selected.name} → ${u.name}\n피해 ${pr.damage} · 명중 ${pr.hit}%\n적 체력 ${u.hp} → ${after}${after === 0 ? ' (격파!)' : ''}`);
    } else {
      this.previewText.setText('');
    }
  }

  private describe(u: Unit) {
    const side = u.team === 'ally' ? '아군' : '적';
    const [min, max] = u.range;
    const range = min === max ? `${max}` : `${min}~${max}`;
    return `${u.name} (${side})\n체력 ${u.hp}/${u.maxHp}\n공격 ${u.atk}  방어 ${u.def}\n기술 ${u.skl}  민첩 ${u.agi}\n이동 ${u.move}  사거리 ${range}`;
  }

  // ───────── 아군 행동 ─────────

  private select(u: Unit) {
    this.clearMenu();
    this.selected = u;
    this.origin = { x: u.x, y: u.y };
    this.moveTiles = reachable(this.battle.grid, u, this.battle.units);
    this.mode = 'moving';
    this.drawOverlay();
  }

  private async moveSelected(t: Pos) {
    const u = this.selected!;
    this.mode = 'busy';
    this.overlay.clear();
    await this.tweenTo(u, t);
    this.openMenu();
  }

  private openMenu() {
    const u = this.selected!;
    this.targets = targetsFrom(u, u, this.battle.units);
    this.mode = 'menu';
    this.drawOverlay();
    // 행동 메뉴는 오른쪽 패널에 고정해서 맵(특히 적)을 가리지 않게 한다
    const hint = this.add.text(PANEL_X, 540 - 190, this.targets.length ? '빨간 칸의 적을 클릭해 공격' : '공격할 수 있는 적이 없어요', {
      fontFamily: FONT, fontSize: '14px', color: this.targets.length ? '#ffd966' : COLORS.dim,
    }).setDepth(8);
    this.menu = [
      hint,
      this.button(PANEL_X + 62, 540 - 150, 116, '대기', () => this.finishAction()),
      this.button(PANEL_X + 198, 540 - 150, 116, '취소', () => this.cancel()),
    ];
  }

  private async doAttack(a: Unit, d: Unit) {
    this.clearMenu();
    this.mode = 'busy';
    this.overlay.clear();
    this.previewText.setText('');
    await this.performAttack(a, d);
    this.finishAction();
  }

  private finishAction() {
    if (!this.selected) return;
    this.selected.acted = true;
    this.clearSelection();
    this.refreshHud();
    if (this.checkOutcome()) return;
    if (this.battle.allyPhaseDone()) void this.enemyPhase();
    else this.mode = 'idle';
  }

  private cancel() {
    if (this.mode === 'menu' && this.selected && this.origin) {
      // 아직 행동 전이면 이동을 되돌린다
      const u = this.selected;
      u.x = this.origin.x; u.y = this.origin.y;
      const { x, y } = this.tileXY(u);
      this.views.get(u.id)!.body.setPosition(x, y);
      this.clearMenu();
      this.select(u);
      return;
    }
    if (this.mode === 'moving') this.clearSelection();
  }

  private clearMenu() {
    for (const m of this.menu) m.destroy();
    this.menu = [];
  }

  private clearSelection() {
    this.clearMenu();
    this.selected = null;
    this.origin = null;
    this.moveTiles.clear();
    this.targets = [];
    if (this.mode !== 'busy' && this.mode !== 'over') this.mode = 'idle';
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
  }

  // ───────── 공용 연출 ─────────

  private async performAttack(a: Unit, d: Unit) {
    const av = this.views.get(a.id)!.body, dv = this.views.get(d.id)!.body;
    const dx = (dv.x - av.x) * 0.25, dy = (dv.y - av.y) * 0.25;
    await this.tween({ targets: av, x: av.x + dx, y: av.y + dy, duration: 110, yoyo: true });
    const r = attack(a, d, this.battle.grid);
    const { x, y } = this.tileXY(d);
    const label = r.hitRoll ? `-${r.damage}` : '빗나감!';
    const pop = this.add.text(x, y - 20, label, {
      fontFamily: FONT, fontSize: r.hitRoll ? '24px' : '18px', fontStyle: 'bold',
      color: r.hitRoll ? '#ff6b6b' : '#e0e0e0', stroke: '#000', strokeThickness: 4,
    }).setOrigin(0.5).setDepth(9);
    if (r.hitRoll) this.tween({ targets: dv, alpha: 0.3, duration: 70, yoyo: true, repeat: 1 });
    this.refreshUnit(d);
    await this.tween({ targets: pop, y: y - 52, alpha: 0, duration: 750, ease: 'Cubic.easeOut' });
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

  private checkOutcome(): boolean {
    const o = this.battle.outcome();
    if (o === 'ongoing') return false;
    this.mode = 'over';
    this.clearMenu();
    this.overlay.clear();
    this.refreshHud();
    const cx = (12 * TILE) / 2, cy = TOP + (9 * TILE) / 2;
    this.add.rectangle(cx, cy, 12 * TILE, 9 * TILE, 0x000000, 0.6).setDepth(20);
    this.add.text(cx, cy - 40, o === 'victory' ? '승리!' : '패배...', {
      fontFamily: FONT, fontSize: '56px', fontStyle: 'bold', color: o === 'victory' ? '#ffd966' : '#e06666', stroke: '#000', strokeThickness: 6,
    }).setOrigin(0.5).setDepth(21);
    this.add.text(cx, cy + 14, `${this.battle.turn}턴 만에 ${o === 'victory' ? '해적단을 쫓아냈다' : '토리가 쓰러졌다'}`, {
      fontFamily: FONT, fontSize: '18px', color: COLORS.text,
    }).setOrigin(0.5).setDepth(21);
    this.button(cx, cy + 70, 160, '다시 하기', () => this.scene.restart()).setDepth(22);
    return true;
  }

  private banner(text: string) {
    const t = this.add.text((12 * TILE) / 2, TOP + (9 * TILE) / 2, text, {
      fontFamily: FONT, fontSize: '40px', fontStyle: 'bold', color: '#ffffff', stroke: '#000', strokeThickness: 6,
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
