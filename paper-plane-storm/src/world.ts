// 한 판의 게임 세계: 비행기, 위험 요소, 난이도 감독, 충돌 판정 (기획서 9장).
// 화면과 분리된 순수 로직이라 테스트와 안전 검사에서 그대로 돌릴 수 있다.
import { Config, W, H, STEP, sample, wetStage } from './config';
import { PlaneState, Swipe, newPlane, startDash, stepPlane, segDist, segXDist, clonePlane } from './plane';
import { Rng } from './rng';

export type IntroKey = 'bolt1' | 'lines' | 'gust' | 'bolt2' | 'curtain' | 'chain';
export const INTRO_KEYS: IntroKey[] = ['bolt1', 'lines', 'gust', 'bolt2', 'curtain', 'chain'];
type BoltKind = 'bolt1' | 'bolt2' | 'chain';

export interface Drop {
  x: number;
  y: number;
  vy: number;
  r: number;
  pattern: 'scatter' | 'line' | 'curtain';
  passed: boolean;
}

export interface Bolt {
  x: number;
  age: number;
  strikeAt: number; // 이 나이에 낙뢰 시작
  kind: BoltKind;
  struck: boolean;
  fallback: boolean;
}

export interface Gust {
  dir: 1 | -1;
  age: number;
  dur: number;
  received: boolean;
}

export interface Sun {
  x: number;
  y: number;
  age: number; // 예고 포함 나이
  first: boolean;
  closed: boolean;
}

export type FxEvent =
  | { type: 'dash'; x: number; y: number; angle: number }
  | { type: 'hit'; x: number; y: number }
  | { type: 'stage'; up: boolean; stage: number }
  | { type: 'telegraph' }
  | { type: 'strike'; x: number }
  | { type: 'gustWarn'; dir: number }
  | { type: 'sunWarn' }
  | { type: 'sunEnter' }
  | { type: 'dry' }
  | { type: 'death'; cause: 'bolt' | 'crash' };

export interface SafetyStats {
  checks: number;
  fails: number;
  fallbacks: number;
  skips: number;
  lastMs: number;
}

export class World {
  cfg: Config;
  rng: Rng;
  seed: number;
  plane: PlaneState;
  wet = 0;
  invuln = 0;
  time = 0; // 생존 시간 (실제 시간)
  iclock = 0; // 강도 시계
  iclockFrozen = false;
  drops: Drop[] = [];
  bolts: Bolt[] = [];
  gust: Gust | null = null;
  sun: Sun | null = null;
  dead: null | 'bolt' | 'crash' = null;
  events: FxEvent[] = [];

  introTime: Partial<Record<IntroKey, number>> = {};
  experienced: Partial<Record<IntroKey, boolean>> = {};
  nextBolt = Infinity;
  nextGust = Infinity;
  nextSun: number;
  nextLines = Infinity;
  nextCurtain = Infinity;
  rainAcc = 0;
  rimAcc = 0;
  wasInSun = false;
  buffer: { s: Swipe; age: number } | null = null;

  stats = { dashes: 0, sunRecovered: 0, sunVisits: 0 };
  safety: SafetyStats = { checks: 0, fails: 0, fallbacks: 0, skips: 0, lastMs: 0 };
  safePath: { x: number; y: number }[] = [];

  constructor(cfg: Config, seed: number) {
    this.cfg = cfg;
    this.seed = seed;
    this.rng = new Rng(seed);
    this.plane = newPlane(cfg);
    this.nextSun = cfg.sun.firstAt;
    this.wet = Math.min(99, Math.max(0, cfg.debug.startWet));
    if (cfg.debug.startTime > 0) this.skipTo(cfg.debug.startTime);
  }

  /** 디버그: 해당 시각까지 등장 요소를 모두 겪은 상태로 시작 */
  private skipTo(t: number) {
    this.time = t;
    this.iclock = t;
    for (const k of INTRO_KEYS) {
      if (this.cfg.intro[k] <= t) {
        this.introTime[k] = this.cfg.intro[k] - 1000;
        this.experienced[k] = true;
      }
    }
    if (this.introTime.bolt1 !== undefined) this.nextBolt = t + 3;
    if (this.introTime.gust !== undefined) this.nextGust = t + 8;
    if (this.introTime.lines !== undefined) this.nextLines = t + 2;
    if (this.introTime.curtain !== undefined) this.nextCurtain = t + 6;
    this.nextSun = t + 5;
  }

  get stage(): number {
    return wetStage(this.cfg, this.wet);
  }

  swipe(s: Swipe) {
    if (this.dead) return;
    if (this.plane.cooldown > 0) {
      this.buffer = { s, age: 0 }; // 마지막 입력 우선
    } else {
      this.dash(s);
    }
  }

  private dash(s: Swipe) {
    startDash(this.cfg, this.plane, this.wet, s);
    this.stats.dashes++;
    this.events.push({ type: 'dash', x: this.plane.x, y: this.plane.y, angle: this.plane.heading });
  }

  // ---------- 시간에 따른 값 ----------

  sunRadius(s: Sun, age = s.age): number {
    const c = this.cfg.sun;
    const t = age - c.warn;
    if (t < 0) return 0;
    if (c.endMode === 'A') {
      if (t < c.shrinkTime) return c.r0 + ((c.minR - c.r0) * t) / c.shrinkTime;
      if (t < c.shrinkTime + c.holdA) return c.minR;
      return 0;
    }
    const dur = c.endMode === 'B' ? c.shrinkTimeB : c.shrinkTime;
    return t < dur ? c.r0 * (1 - t / dur) : 0;
  }

  sunLifetime(): number {
    const c = this.cfg.sun;
    if (c.endMode === 'A') return c.warn + c.shrinkTime + c.holdA;
    return c.warn + (c.endMode === 'B' ? c.shrinkTimeB : c.shrinkTime);
  }

  sunOpen(s: Sun | null, age?: number): boolean {
    return !!s && this.sunRadius(s, age ?? s.age) > 0;
  }

  inSun(x: number, y: number, s: Sun | null = this.sun, age?: number): boolean {
    if (!s) return false;
    const r = this.sunRadius(s, age ?? s.age);
    return r > 0 && Math.hypot(x - s.x, y - s.y) < r;
  }

  gustVx(g: Gust | null = this.gust, age?: number): number {
    if (!g) return 0;
    const a = (age ?? g.age) - this.cfg.gust.warn;
    if (a < 0 || a > g.dur) return 0;
    const ramp = Math.min(1, a / 0.2);
    const fade = Math.min(1, (g.dur - a) / this.cfg.gust.fade);
    return g.dir * this.cfg.gust.force * Math.min(ramp, fade);
  }

  boltPhase(b: Bolt): 'tele' | 'strike' | 'scorch' | 'done' {
    if (b.age < b.strikeAt) return 'tele';
    if (b.age < b.strikeAt + this.cfg.bolt.strikeTime) return 'strike';
    if (b.age < b.strikeAt + this.cfg.bolt.strikeTime + this.cfg.bolt.scorchTime) return 'scorch';
    return 'done';
  }

  private inGrace(k: IntroKey): boolean {
    const t0 = this.introTime[k];
    return t0 !== undefined && this.time - t0 < this.cfg.intro.grace;
  }

  // ---------- 한 스텝 ----------

  step(dt = STEP) {
    if (this.dead) return;
    const cfg = this.cfg;
    this.time += dt;

    // 1. 입력 버퍼
    if (this.buffer) {
      if (this.plane.cooldown <= 0) {
        const s = this.buffer.s;
        this.buffer = null;
        this.dash(s);
      } else {
        this.buffer.age += dt;
        if (this.buffer.age > cfg.plane.bufferTime + 1e-6) this.buffer = null;
      }
    }

    // 2~3. 비행기 이동 + 벽
    const inSunNow = this.inSun(this.plane.x, this.plane.y);
    const gv = this.gustVx();
    const { px, py } = stepPlane(cfg, this.plane, dt, { wet: this.wet, gustVx: gv, inSun: inSunNow });
    if (this.invuln > 0) this.invuln -= dt;

    // 4. 위험 요소 갱신
    this.direct(dt);
    this.updateHazards(dt, gv);

    // 5. 판정: 번개 → 빗방울 → 햇살 건조 → 젖음 100%
    const p = this.plane;
    const r = cfg.plane.radius;
    let boltHit = false;
    for (const b of this.bolts) {
      if (this.boltPhase(b) !== 'strike') continue;
      if (segXDist(px, p.x, b.x) < cfg.bolt.width / 2 + r) boltHit = true;
    }
    const sunOpen = this.sunOpen(this.sun);
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      if (segDist(px, py, p.x, p.y, d.x, d.y) < r + d.r) {
        this.drops.splice(i, 1);
        if (this.invuln <= 0) {
          const before = this.stage;
          this.wet = Math.min(100, this.wet + cfg.wet.perHit);
          this.invuln = cfg.wet.invuln;
          this.events.push({ type: 'hit', x: d.x, y: d.y });
          if (this.stage !== before && this.stage < 4) this.events.push({ type: 'stage', up: true, stage: this.stage });
        }
      }
    }
    const inSunAfter = this.inSun(p.x, p.y);
    if (inSunAfter && sunOpen && this.wet < 100) {
      if (!this.wasInSun) {
        this.events.push({ type: 'sunEnter' });
        this.stats.sunVisits++;
      }
      const rate = cfg.sun.endMode === 'C' ? cfg.sun.dryRateC : cfg.sun.dryRate;
      const before = this.stage;
      const dec = Math.min(this.wet, rate * dt);
      this.wet -= dec;
      this.stats.sunRecovered += dec;
      if (this.stage !== before) this.events.push({ type: 'stage', up: false, stage: this.stage });
      if (dec > 0 && this.wet <= 0) this.events.push({ type: 'dry' });
    }
    this.wasInSun = inSunAfter && sunOpen;

    if (cfg.debug.invincible) {
      if (this.wet >= 100) this.wet = 99;
      return;
    }
    if (boltHit) this.die('bolt');
    else if (this.wet >= 100) this.die('crash');
  }

  private die(cause: 'bolt' | 'crash') {
    this.dead = cause;
    this.events.push({ type: 'death', cause });
  }

  private updateHazards(dt: number, gv: number) {
    const cfg = this.cfg;
    const p = this.plane;
    // 빗방울
    const tilt = gv * cfg.gust.rainTilt;
    const sunR = this.sun ? this.sunRadius(this.sun) : 0;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      const oy = d.y;
      d.y += d.vy * dt;
      d.x += tilt * dt;
      if (!d.passed && oy < p.y && d.y >= p.y && d.pattern !== 'scatter' && Math.abs(d.x - p.x) < 60) {
        d.passed = true;
        this.experienced[d.pattern === 'line' ? 'lines' : 'curtain'] = true;
      }
      if (d.y > H + 20 || d.x < -40 || d.x > W + 40) {
        this.drops.splice(i, 1);
        continue;
      }
      if (sunR > 0 && cfg.sun.rainInside === 'evaporate' && this.sun &&
          Math.hypot(d.x - this.sun.x, d.y - this.sun.y) < sunR) {
        this.drops.splice(i, 1);
      }
    }
    // 번개
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      const before = this.boltPhase(b);
      b.age += dt;
      const ph = this.boltPhase(b);
      if (before === 'tele' && ph !== 'tele') {
        this.events.push({ type: 'strike', x: b.x });
        if (Math.abs(p.x - b.x) < cfg.bolt.nearExperience && !this.inSun(p.x, p.y)) this.experienced[b.kind] = true;
      }
      if (ph === 'done') this.bolts.splice(i, 1);
    }
    // 돌풍
    if (this.gust) {
      const g = this.gust;
      g.age += dt;
      if (g.age > cfg.gust.warn + g.dur) {
        this.experienced.gust = true;
        this.gust = null;
      }
    }
    // 햇살
    if (this.sun) {
      this.sun.age += dt;
      if (this.sun.age > this.sunLifetime() + 0.4) this.sun = null;
    }
  }

  // ---------- 난이도 감독 (9-3) ----------

  private direct(dt: number) {
    const cfg = this.cfg;
    const t = this.time;

    // 새 요소 등장 (실제 시간 기준)
    for (const k of INTRO_KEYS) {
      if (this.introTime[k] === undefined && t >= cfg.intro[k]) {
        this.introTime[k] = t;
        this.introduce(k);
      }
    }

    // 강도 시계: 유예·첫 경험·겹침이면 멈춤
    let frozen = false;
    for (const k of INTRO_KEYS) {
      const t0 = this.introTime[k];
      if (t0 === undefined) continue;
      if (t - t0 < cfg.intro.grace) frozen = true;
      if (!this.experienced[k] && t - t0 < cfg.intro.experienceWait) frozen = true;
    }
    const overlap =
      (this.bolts.some((b) => this.boltPhase(b) === 'tele') ? 1 : 0) + (this.gust ? 1 : 0) + (this.sun ? 1 : 0);
    if (overlap >= 2) frozen = true;
    this.iclockFrozen = frozen;
    if (!frozen) this.iclock += dt;
    const ic = this.iclock;

    // 빗방울 (산발)
    const rate = sample(cfg.curve.rainRate, ic, cfg.curve.rainRateExtra, cfg.curve.rainRateMax) * cfg.curve.rainScale;
    this.rainAcc += rate * dt;
    while (this.rainAcc >= 1) {
      this.rainAcc -= 1;
      this.spawnDrop(this.rng.range(6, W - 6), 'scatter');
    }
    // 햇살 테두리 띠: 띠 위쪽 열에 밀도 추가
    if (this.sun && this.sunOpen(this.sun) && !this.sun.first) {
      const span = this.sunRadius(this.sun) + cfg.sun.ring;
      this.rimAcc += rate * (cfg.sun.ringMul - 1) * ((2 * span) / W) * dt;
      while (this.rimAcc >= 1) {
        this.rimAcc -= 1;
        this.spawnDrop(this.sun.x + this.rng.range(-span, span), 'scatter');
      }
    }

    if (t >= this.nextLines) {
      this.spawnLines(this.inGrace('lines'));
      this.nextLines = t + cfg.rain.lineEvery * this.rng.range(0.8, 1.2);
    }
    if (t >= this.nextCurtain) {
      this.spawnCurtain(this.inGrace('curtain'));
      this.nextCurtain = t + cfg.rain.curtainEvery * this.rng.range(0.8, 1.2);
    }

    // 번개
    if (t >= this.nextBolt) {
      if (this.bolts.some((b) => this.boltPhase(b) === 'tele' || this.boltPhase(b) === 'strike')) {
        this.nextBolt = t + 0.5;
      } else {
        const kinds: BoltKind[] = ['bolt1'];
        if (this.introTime.bolt2 !== undefined) kinds.push('bolt2');
        if (this.introTime.chain !== undefined) kinds.push('chain');
        this.spawnBolt(this.rng.pick(kinds), false);
        this.nextBolt = t + sample(cfg.curve.boltInterval, ic);
      }
    }

    // 돌풍
    if (!this.gust && t >= this.nextGust) {
      const tele = this.bolts.some((b) => this.boltPhase(b) === 'tele');
      if (t < cfg.intro.bolt2 && tele) this.nextGust = t + 0.5;
      else {
        this.spawnGust(this.inGrace('gust'));
        this.nextGust = t + cfg.gust.warn + cfg.gust.durMax + sample(cfg.curve.gustInterval, ic);
      }
    }

    // 햇살 구멍
    if (!this.sun && t >= this.nextSun) {
      this.spawnSun(t < cfg.sun.firstAt + 1);
      const iv = sample(cfg.curve.sunInterval, ic) + this.rng.range(-cfg.sun.jitter, cfg.sun.jitter);
      this.nextSun = t + Math.max(this.sunLifetime() + 2, iv);
    }
  }

  private introduce(k: IntroKey) {
    const cfg = this.cfg;
    const t = this.time;
    switch (k) {
      case 'bolt1':
        this.spawnBolt('bolt1', true);
        this.nextBolt = t + sample(cfg.curve.boltInterval, this.iclock);
        break;
      case 'bolt2':
        this.bolts = this.bolts.filter((b) => this.boltPhase(b) !== 'tele');
        this.spawnBolt('bolt2', true);
        this.nextBolt = t + sample(cfg.curve.boltInterval, this.iclock);
        break;
      case 'chain':
        this.bolts = this.bolts.filter((b) => this.boltPhase(b) !== 'tele');
        this.spawnBolt('chain', true);
        this.nextBolt = t + sample(cfg.curve.boltInterval, this.iclock) + 1;
        break;
      case 'lines':
        this.spawnLines(true);
        this.nextLines = t + cfg.rain.lineEvery;
        break;
      case 'curtain':
        this.spawnCurtain(true);
        this.nextCurtain = t + cfg.rain.curtainEvery;
        break;
      case 'gust':
        this.spawnGust(true);
        this.nextGust = t + cfg.gust.warn + 2 + sample(cfg.curve.gustInterval, this.iclock);
        break;
    }
  }

  private spawnDrop(x: number, pattern: Drop['pattern'], y = -10, vy?: number) {
    const c = this.cfg.rain;
    this.drops.push({ x, y, vy: vy ?? this.rng.range(c.speedMin, c.speedMax), r: c.radius, pattern, passed: false });
  }

  private spawnLines(weak: boolean) {
    const cols = weak ? 1 : this.rng.next() < 0.5 ? 2 : 3;
    let x = this.rng.range(30, W - 30);
    const vy = 330;
    for (let c = 0; c < cols; c++) {
      for (let i = 0; i < 7; i++) this.spawnDrop(x + this.rng.range(-3, 3), 'line', -10 - i * 26, vy);
      x += (this.rng.next() < 0.5 ? -1 : 1) * this.rng.range(90, 140);
      x = ((x - 20 + (W - 40)) % (W - 40)) + 20;
    }
  }

  private spawnCurtain(weak: boolean) {
    const gapW = weak ? this.cfg.rain.curtainGapW * 1.5 : this.cfg.rain.curtainGapW;
    const gx = this.rng.range(gapW / 2 + 10, W - gapW / 2 - 10);
    for (let row = 0; row < 3; row++) {
      for (let x = 8; x < W; x += 24) {
        if (Math.abs(x - gx) < gapW / 2) continue;
        this.spawnDrop(x + (row % 2) * 12, 'curtain', -10 - row * 22, 240);
      }
    }
  }

  private spawnGust(weak: boolean) {
    const g = this.cfg.gust;
    this.gust = {
      dir: this.rng.next() < 0.5 ? -1 : 1,
      age: 0,
      dur: weak ? g.durMin : this.rng.range(g.durMin, g.durMax),
      received: false,
    };
    this.events.push({ type: 'gustWarn', dir: this.gust.dir });
  }

  private spawnSun(first: boolean) {
    const cfg = this.cfg;
    const p = this.plane;
    const stage = Math.min(3, this.stage);
    const d = cfg.plane.dashDist * cfg.wet.distMul[stage];
    const reach = Math.max(80, (2 / Math.max(0.15, cfg.wet.cooldown[stage] + 0.35)) * d + 40);
    let best = { x: W / 2, y: H / 2, w: -1 };
    for (let i = 0; i < 24; i++) {
      const x = this.rng.range(60, W - 60);
      const y = this.rng.range(100, H - 120);
      const dist = Math.hypot(x - p.x, y - p.y);
      if (dist > reach) continue;
      // 첫 구멍은 안전한 위치(가운데 근처), 이후는 가장자리·위쪽 가중치
      const edge = Math.abs(x - W / 2) / (W / 2) + (1 - y / H);
      const w = first ? -dist + this.rng.range(0, 40) : edge + this.rng.range(0, 0.6);
      if (w > best.w || best.w === -1) best = { x, y, w };
    }
    if (best.w === -1) {
      // 닿는 후보가 없으면 비행기 쪽으로 당김
      best = { x: Math.max(60, Math.min(W - 60, p.x)), y: Math.max(100, Math.min(H - 120, p.y - 60)), w: 0 };
    }
    this.sun = { x: best.x, y: best.y, age: 0, first, closed: false };
    this.events.push({ type: 'sunWarn' });
  }

  // ---------- 번개 생성 + 궤적 안전 검사 ----------

  private spawnBolt(kind: BoltKind, firstOfKind: boolean) {
    const cfg = this.cfg;
    const grace = firstOfKind || this.inGrace(kind);
    const tele = grace ? 1.2 : sample(cfg.curve.telegraph, this.iclock);
    const t0 = performance.now();
    this.safety.checks++;
    for (let i = 0; i < cfg.bolt.retries; i++) {
      const xs = this.candidate(kind, grace);
      if (!xs) continue;
      const bolts = xs.map((x, j) => ({
        x,
        age: 0,
        strikeAt: tele + (kind === 'chain' ? j * cfg.bolt.chainGap : 0),
        kind,
        struck: false,
        fallback: false,
      }));
      const path = this.findEscape(bolts, kind === 'chain' ? 3 : 2, t0);
      if (path) {
        this.commitBolts(bolts, path, t0);
        return;
      }
      this.safety.fails++;
    }
    // 대체: 비행기에서 가장 먼 단일 기둥 (역시 검사 통과해야 함)
    const hw = cfg.bolt.width / 2;
    const fx = this.plane.x < W / 2 ? W - hw : hw;
    const fb: Bolt[] = [{ x: fx, age: 0, strikeAt: Math.max(tele, 1.0), kind, struck: false, fallback: true }];
    const path = this.findEscape(fb, 2, performance.now());
    if (path) {
      this.safety.fallbacks++;
      this.commitBolts(fb, path, t0);
    } else {
      this.safety.skips++;
      this.safety.lastMs = performance.now() - t0;
    }
  }

  private commitBolts(bolts: Bolt[], path: { x: number; y: number }[], t0: number) {
    this.bolts.push(...bolts);
    this.safePath = path;
    this.safety.lastMs = performance.now() - t0;
    this.events.push({ type: 'telegraph' });
  }

  private candidate(kind: BoltKind, grace: boolean): number[] | null {
    const cfg = this.cfg;
    const hw = cfg.bolt.width / 2;
    const px = this.plane.x;
    const clamp = (x: number) => Math.max(hw, Math.min(W - hw, x));
    const near = () => clamp(px + this.rng.range(-60, 60));
    const anywhere = () => this.rng.range(hw, W - hw);
    if (kind === 'bolt1') {
      if (grace) {
        // 첫 번개는 먼 곳에
        const side = px < W / 2 ? 1 : -1;
        return [clamp(px + side * this.rng.range(130, 200))];
      }
      return [this.rng.next() < 0.55 ? near() : anywhere()];
    }
    if (kind === 'bolt2') {
      const minGap = grace ? 120 : cfg.bolt.minGap;
      const a = grace ? anywhere() : near();
      for (let i = 0; i < 12; i++) {
        const b = anywhere();
        const gap = Math.abs(a - b) - cfg.bolt.width;
        if (gap >= minGap && 2 * cfg.bolt.width <= W * cfg.bolt.maxCover) return [a, b];
      }
      return null;
    }
    // 연쇄: 한 방향으로 쓸고 지나감
    const dir = this.rng.next() < 0.5 ? -1 : 1;
    let x = grace ? anywhere() : near();
    const xs: number[] = [];
    for (let i = 0; i < 3; i++) {
      xs.push(clamp(x));
      x += dir * this.rng.range(70, 110);
      if (x < hw || x > W - hw) x -= dir * 2 * this.rng.range(90, 140);
    }
    return xs;
  }

  /**
   * "반응 시간 뒤 정상 입력으로 피할 수 있는 경로가 하나 이상 있는가"를
   * 게임과 같은 물리로 미래를 돌려 확인한다. 가장 젖은 경우를 가정.
   */
  findEscape(bolts: Bolt[], maxDashes: number, t0: number): { x: number; y: number }[] | null {
    const cfg = this.cfg;
    const end = Math.max(...bolts.map((b) => b.strikeAt + cfg.bolt.strikeTime));
    const hits = Math.ceil(end / cfg.wet.invuln);
    const worstWet = Math.min(99, this.wet + hits * cfg.wet.perHit);
    const stage = Math.min(3, wetStage(cfg, worstWet));
    const cd = cfg.wet.cooldown[stage];
    const react = cfg.bolt.reaction + cfg.bolt.inputLag;
    const safe = cfg.bolt.width / 2 + cfg.plane.radius + cfg.bolt.margin;
    const swipeLen = cfg.plane.bSwipeCap;
    const nDirs = maxDashes >= 3 ? 12 : 16;
    const dirs: ([number, number] | null)[] = [null];
    for (let i = 0; i < nDirs; i++) {
      const a = (i / nDirs) * Math.PI * 2;
      dirs.push([Math.cos(a), Math.sin(a)]);
    }
    const sun = this.sun ? { ...this.sun } : null;
    const gust = this.gust ? { ...this.gust } : null;
    const budgetMs = 20;

    const sim = (plan: ([number, number] | null)[], record: boolean) => {
      const p = clonePlane(this.plane);
      const path: { x: number; y: number }[] = [];
      let t = 0;
      let next = 0;
      let nextAt = Math.max(react, p.cooldown);
      let n = 0;
      while (t < end) {
        if (next < plan.length && t >= nextAt && p.cooldown <= 0) {
          const d = plan[next++];
          if (d) startDash(cfg, p, worstWet, { dx: d[0], dy: d[1], len: swipeLen });
          nextAt = t + (d ? cd : 0);
        }
        const inS = sun ? this.inSun(p.x, p.y, sun, sun.age + t) : false;
        const g = gust ? this.gustVx(gust, gust.age + t) : 0;
        const ox = p.x;
        stepPlane(cfg, p, STEP, { wet: worstWet, gustVx: g, inSun: inS });
        t += STEP;
        for (const b of bolts) {
          if (t >= b.strikeAt && t - STEP < b.strikeAt + cfg.bolt.strikeTime) {
            if (segXDist(ox, p.x, b.x) < safe) return null;
          }
        }
        if (record && n++ % 4 === 0) path.push({ x: p.x, y: p.y });
      }
      return record ? path : [];
    };

    const tryPlan = (plan: ([number, number] | null)[]) => {
      if (sim(plan, false)) return sim(plan, true);
      return null;
    };

    for (const d1 of dirs) {
      const r = tryPlan([d1]);
      if (r) return r;
    }
    for (const d1 of dirs) {
      if (!d1) continue;
      for (const d2 of dirs) {
        if (!d2) continue;
        const r = tryPlan([d1, d2]);
        if (r) return r;
        if (performance.now() - t0 > budgetMs) return null;
      }
    }
    if (maxDashes >= 3) {
      for (const d1 of dirs) {
        if (!d1) continue;
        for (const d2 of dirs) {
          if (!d2) continue;
          for (const d3 of dirs) {
            if (!d3) continue;
            const r = tryPlan([d1, d2, d3]);
            if (r) return r;
            if (performance.now() - t0 > budgetMs) return null;
          }
        }
      }
    }
    return null;
  }
}
