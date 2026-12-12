// 한 판의 게임 세계: 비행기, 위험 요소, 난이도 감독, 충돌 판정 (기획서 9장).
// 화면과 분리된 순수 로직이라 테스트와 안전 검사에서 그대로 돌릴 수 있다.
import { Config, W, STEP, sample, wetStage, flightParams } from './config';
import { PlaneState, Swipe, newPlane, startDash, stepPlane, segDist, segXDist, clonePlane } from './plane';
import { Rng } from './rng';

export type IntroKey = 'bolt1' | 'lines' | 'gust' | 'bolt2' | 'curtain' | 'chain';
export const INTRO_KEYS: IntroKey[] = ['bolt1', 'lines', 'gust', 'bolt2', 'curtain', 'chain'];
type BoltKind = 'bolt1' | 'bolt2' | 'chain';

export interface Drop {
  x: number;
  y: number;
  vx: number;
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
  dir: 1 | -1; // -1 상승 기류, 1 하강 기류
  age: number;
  dur: number;
  received: boolean;
}

/** 공기 기둥: 바다에서 솟는 상승기류(up) 또는 내리누르는 하강기류 */
export interface Thermal {
  x: number;
  w: number;
  top: number; // 기둥 꼭대기 높이(y)
  up: boolean;
  age: number;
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
  | { type: 'sea' }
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
  thermals: Thermal[] = [];
  nextThermal = 2;
  onSea = false;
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

  /** 세상이 왼쪽으로 흐르는 속도 */
  get scroll(): number {
    return sample(this.cfg.curve.scroll, this.iclock);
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

  /** (x,y)에서 공기 기둥이 주는 세로 속도. dt초 뒤 위치를 보려면 shift = 흐른 거리 */
  thermalVy(x: number, y: number, shift = 0): number {
    let v = 0;
    const f = this.cfg.flight;
    for (const t of this.thermals) {
      const tx = t.x - shift;
      if (Math.abs(x - tx) > t.w / 2 || y < t.top) continue;
      // 가장자리와 꼭대기는 약하게
      const edge = Math.min(1, (t.w / 2 - Math.abs(x - tx)) / 14);
      const topFade = Math.min(1, (y - t.top) / 50);
      const fadeIn = Math.min(1, t.age / 0.4);
      v += (t.up ? -f.thermalLift : f.thermalSink) * edge * topFade * fadeIn;
    }
    return v;
  }

  gustVy(g: Gust | null = this.gust, age?: number): number {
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
    const gv = this.gustVy();
    const air = gv + this.thermalVy(this.plane.x, this.plane.y);
    const { px, py } = stepPlane(cfg, this.plane, dt, { wet: this.wet, gustVy: air, inSun: inSunNow });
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
    // 바다에 닿아 있으면 파도에 젖음
    const onSea = p.y >= cfg.world.seaTop - r - 0.5;
    if (onSea && this.wet < 100) {
      const before = this.stage;
      this.wet = Math.min(100, this.wet + cfg.flight.seaWet * dt);
      if (!this.onSea) this.events.push({ type: 'sea' });
      if (this.stage !== before && this.stage < 4) this.events.push({ type: 'stage', up: true, stage: this.stage });
    }
    this.onSea = onSea;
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
    const scroll = this.scroll;
    // 빗방울: 위에서 떨어지며 맞바람에 밀려 오른쪽 위 → 왼쪽 아래로
    const sunR = this.sun ? this.sunRadius(this.sun) : 0;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      const ox = d.x;
      d.x += (d.vx - scroll) * dt;
      d.y += (d.vy + gv * 0.6) * dt;
      if (!d.passed && ox > p.x && d.x <= p.x && d.pattern !== 'scatter' && Math.abs(d.y - p.y) < 60) {
        d.passed = true;
        this.experienced[d.pattern === 'line' ? 'lines' : 'curtain'] = true;
      }
      if (d.y > cfg.world.seaTop + 10 || d.x < -40) {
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
      b.x -= scroll * dt; // 번개 자리는 땅(세상)에 고정되어 함께 흘러옴
      const ph = this.boltPhase(b);
      if (before === 'tele' && ph !== 'tele') {
        this.events.push({ type: 'strike', x: b.x });
        if (Math.abs(p.x - b.x) < cfg.bolt.nearExperience && !this.inSun(p.x, p.y)) this.experienced[b.kind] = true;
      }
      if (ph === 'done') this.bolts.splice(i, 1);
    }
    // 공기 기둥
    for (let i = this.thermals.length - 1; i >= 0; i--) {
      const t = this.thermals[i];
      t.x -= scroll * dt;
      t.age += dt;
      if (t.x + t.w < -20) this.thermals.splice(i, 1);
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
      this.sun.x -= scroll * cfg.world.sunDrift * dt;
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
      this.spawnScatter();
    }
    // 햇살 테두리 띠: 띠 위쪽 열에 밀도 추가
    if (this.sun && this.sunOpen(this.sun) && !this.sun.first) {
      const span = this.sunRadius(this.sun) + cfg.sun.ring;
      this.rimAcc += rate * (cfg.sun.ringMul - 1) * ((2 * span) / W) * dt;
      while (this.rimAcc >= 1) {
        this.rimAcc -= 1;
        // 구멍 둘레를 지나가도록 궤적을 거꾸로 계산해서 위에서 떨어뜨림
        const vy = this.rng.range(cfg.rain.speedMin, cfg.rain.speedMax);
        const vx = -cfg.rain.wind;
        const ty = this.sun.y + this.rng.range(-span, span);
        const tt = (ty + 10) / vy;
        const tx = this.sun.x - this.scroll * cfg.world.sunDrift * tt + this.rng.range(-span, span);
        this.spawnDrop(tx - (vx - this.scroll) * tt, 'scatter', -10, vy);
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

    // 공기 기둥 (상승기류 / 하강기류)
    if (flightParams(cfg).thermals && t >= this.nextThermal) {
      const down = t >= cfg.flight.downAfter && this.rng.next() < 0.3;
      this.thermals.push({
        x: W + 60,
        w: this.rng.range(50, 90),
        top: down ? 40 : this.rng.range(60, 300),
        up: !down,
        age: 0,
      });
      this.nextThermal = t + cfg.flight.thermalEvery * this.rng.range(0.7, 1.3);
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

  private spawnDrop(x: number, pattern: Drop['pattern'], y = -10, vy?: number, vx?: number) {
    const c = this.cfg.rain;
    this.drops.push({ x, y, vx: vx ?? -c.wind, vy: vy ?? this.rng.range(c.speedMin, c.speedMax), r: c.radius, pattern, passed: false });
  }

  /** 산발 비: 화면 위쪽과 오른쪽 가장자리에서 고르게 들어옴 */
  private spawnScatter() {
    const c = this.cfg.rain;
    const vy = this.rng.range(c.speedMin, c.speedMax);
    const relVx = c.wind + this.scroll;
    const sea = this.cfg.world.seaTop;
    const topFlux = W * vy;
    const sideFlux = sea * relVx;
    if (this.rng.next() < topFlux / (topFlux + sideFlux)) this.spawnDrop(this.rng.range(0, W + 30), 'scatter', -10, vy);
    else this.spawnDrop(W + 10, 'scatter', this.rng.range(0, sea), vy);
  }

  /** 빗줄기: 먹구름 아래 굵은 비 기둥이 앞쪽에서 흘러옴 */
  private spawnLines(weak: boolean) {
    const cols = weak ? 1 : this.rng.next() < 0.5 ? 2 : 3;
    let x = W + 20;
    for (let c = 0; c < cols; c++) {
      const w = this.rng.range(24, 40);
      for (let i = 0; i < 16; i++) {
        this.spawnDrop(x + this.rng.range(-w / 2, w / 2), 'line', -10 - this.rng.range(0, 640), 420, -20);
      }
      x += this.rng.range(110, 170);
    }
  }

  /** 소나기 벽: 위아래로 꽉 찬 비의 벽, 한 군데만 틈이 있음 */
  private spawnCurtain(weak: boolean) {
    const gapH = weak ? this.cfg.rain.curtainGapW * 1.5 : this.cfg.rain.curtainGapW;
    const sea = this.cfg.world.seaTop;
    const gy = this.rng.range(gapH / 2 + 40, sea - gapH / 2 - 20);
    const fall = 60; // 벽은 천천히 내려옴 (틈도 같이 내려감)
    for (let col = 0; col < 3; col++) {
      for (let y = 6; y < sea; y += 22) {
        if (Math.abs(y - gy) < gapH / 2) continue;
        this.spawnDrop(W + 10 + col * 20, 'curtain', y + (col % 2) * 11, fall, 0);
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
    const sea = cfg.world.seaTop;
    let best = { x: W / 2, y: sea / 2, w: -1 };
    for (let i = 0; i < 24; i++) {
      // 앞쪽(오른쪽) 하늘에 열리고 구름과 함께 천천히 흘러옴
      const x = this.rng.range(W * 0.55, W - 50);
      const y = this.rng.range(110, sea - 70);
      const dist = Math.hypot(x - p.x, y - p.y);
      if (dist > reach) continue;
      // 첫 구멍은 비행기 높이 근처(안전), 이후는 아주 높거나 낮은 곳 가중치
      const edge = Math.abs(y - sea / 2) / (sea / 2);
      const w = first ? -dist + this.rng.range(0, 40) : edge + this.rng.range(0, 0.6);
      if (w > best.w || best.w === -1) best = { x, y, w };
    }
    if (best.w === -1) {
      // 닿는 후보가 없으면 비행기 쪽으로 당김
      best = { x: Math.min(W - 60, p.x + 120), y: Math.max(110, Math.min(sea - 70, p.y)), w: 0 };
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
      // xs는 "낙뢰 순간의 화면 위치". 세상이 흐르므로 지금은 그만큼 앞(오른쪽)에 표시한다.
      const bolts = xs.map((x, j) => {
        const strikeAt = tele + (kind === 'chain' ? j * cfg.bolt.chainGap : 0);
        return { x: Math.min(W - 20, x + this.scroll * strikeAt), age: 0, strikeAt, kind, struck: false, fallback: false };
      });
      const path = this.findEscape(bolts, kind === 'chain' ? 3 : 2, t0);
      if (path) {
        this.commitBolts(bolts, path, t0);
        return;
      }
      this.safety.fails++;
    }
    // 대체: 비행기에서 가장 먼 단일 기둥 (역시 검사 통과해야 함)
    const hw = cfg.bolt.width / 2;
    const st = Math.max(tele, 1.0);
    const opts = [W - 20, Math.min(W - 20, hw + this.scroll * st)];
    const far = (x: number) => Math.abs(x - this.scroll * st - this.plane.x);
    const fx = far(opts[0]) > far(opts[1]) ? opts[0] : opts[1];
    const fb: Bolt[] = [{ x: fx, age: 0, strikeAt: st, kind, struck: false, fallback: true }];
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
    const scroll = this.scroll;
    const sunVx = scroll * cfg.world.sunDrift;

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
        if (sun) sun.x = this.sun!.x - sunVx * t;
        const inS = sun ? this.inSun(p.x, p.y, sun, sun.age + t) : false;
        const g = (gust ? this.gustVy(gust, gust.age + t) : 0) + this.thermalVy(p.x, p.y, scroll * t);
        const ox = p.x;
        stepPlane(cfg, p, STEP, { wet: worstWet, gustVy: g, inSun: inS });
        t += STEP;
        for (const b of bolts) {
          if (t >= b.strikeAt && t - STEP < b.strikeAt + cfg.bolt.strikeTime) {
            if (segXDist(ox, p.x, b.x - scroll * t) < safe) return null;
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
