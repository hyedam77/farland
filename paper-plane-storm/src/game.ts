// 게임 상태 전이 (기획서 9-1): 타이틀 → 플레이 → 일시정지/카운트다운 → 사망 연출 → 게임 오버.
import { Config, STEP } from './config';
import { World, FxEvent } from './world';
import { Swipe } from './plane';
import { randomSeed } from './rng';
import { load, save, Saved } from './storage';
import { sfx } from './audio';

export type State = 'title' | 'play' | 'paused' | 'countdown' | 'dying' | 'over';
export const MILESTONES = [30, 60, 180];

export interface Notice {
  text: string;
  age: number;
  size: number;
  color: string;
}

export class Game {
  cfg: Config;
  state: State = 'title';
  world: World;
  saved: Saved;
  stateT = 0; // 현재 상태에 머문 시간
  acc = 0;
  notices: Notice[] = [];
  /** 이번 판 시작 시점의 최고 기록 */
  prevBest = 0;
  newBest = false;
  runMilestones: number[] = [];
  firstMilestones: number[] = [];
  fx: FxEvent[] = [];
  lastSeed = 0;
  muted = false;

  constructor(cfg: Config) {
    this.cfg = cfg;
    this.saved = load();
    this.world = new World(cfg, 1);
  }

  newRun(seed?: number) {
    const s = seed ?? (this.cfg.debug.seed || randomSeed());
    this.lastSeed = s;
    this.world = new World(this.cfg, s);
    this.prevBest = this.saved.best;
    this.newBest = false;
    this.runMilestones = [];
    this.firstMilestones = [];
    this.notices = [];
    this.acc = 0;
    this.setState('play');
  }

  setState(s: State) {
    this.state = s;
    this.stateT = 0;
  }

  onSwipe(s: Swipe) {
    if (this.state === 'title') {
      this.newRun();
      this.world.swipe(s);
    } else if (this.state === 'play') {
      this.world.swipe(s);
    }
  }

  pause() {
    if (this.state === 'play' || this.state === 'countdown') {
      this.world.buffer = null;
      this.setState('paused');
    }
  }

  resume() {
    if (this.state === 'paused') this.setState('countdown');
  }

  quitToTitle() {
    this.setState('title');
  }

  retry() {
    if (this.state === 'over' && this.stateT >= 0.5) this.newRun();
  }

  sameSeedRetry() {
    this.newRun(this.lastSeed);
  }

  update(dt: number) {
    this.stateT += dt;
    for (const n of this.notices) n.age += dt;
    this.notices = this.notices.filter((n) => n.age < 1.2);

    if (this.state === 'countdown' && this.stateT >= 1) this.setState('play');
    if (this.state === 'play') {
      // 한 화면 갱신에서 처리하는 시간은 최대 0.1초(12스텝)
      this.acc = Math.min(this.acc + dt, 0.1);
      while (this.acc >= STEP && this.state === 'play') {
        this.acc -= STEP;
        const before = this.world.time;
        this.world.step();
        this.checkProgress(before, this.world.time);
        if (this.world.dead) this.setState('dying');
      }
    }
    if (this.state === 'dying' && this.stateT >= 0.8) this.finish();

    this.fx.push(...this.world.events);
    this.world.events.length = 0;
  }

  private checkProgress(before: number, now: number) {
    for (const m of MILESTONES) {
      if (before < m && now >= m) {
        this.runMilestones.push(m);
        if (!this.saved.milestones.includes(m)) this.firstMilestones.push(m);
        this.notices.push({ text: `${m}초!`, age: 0, size: m >= 180 ? 64 : m >= 60 ? 48 : 36, color: '#fff6c8' });
        sfx.milestone();
      }
    }
    if (!this.newBest && this.prevBest > 0 && now > this.prevBest) {
      this.newBest = true;
      this.notices.push({ text: 'NEW BEST!', age: 0, size: 40, color: '#ffd34d' });
      sfx.best();
    }
  }

  private finish() {
    const w = this.world;
    if (w.time > this.saved.best) {
      this.saved.best = w.time;
      if (this.prevBest === 0) this.newBest = true;
    }
    for (const m of this.runMilestones) if (!this.saved.milestones.includes(m)) this.saved.milestones.push(m);
    this.saved.runs.unshift({
      time: Math.round(w.time * 10) / 10,
      cause: w.dead ?? 'quit',
      dashes: w.stats.dashes,
      sun: Math.round(w.stats.sunRecovered),
      dashMode: this.cfg.plane.dashMode,
      sunMode: this.cfg.sun.endMode,
      seed: w.seed,
    });
    this.saved.runs = this.saved.runs.slice(0, 40);
    save(this.saved);
    this.setState('over');
  }

  resetRecords() {
    this.saved = { best: 0, milestones: [], runs: [] };
    save(this.saved);
  }
}
