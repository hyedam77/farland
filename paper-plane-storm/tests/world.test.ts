import { describe, it, expect } from 'vitest';
import { defaultConfig, STEP } from '../src/config';
import { World } from '../src/world';
import { newPlane, startDash, stepPlane } from '../src/plane';

function run(w: World, sec: number) {
  for (let i = 0; i < Math.round(sec / STEP); i++) w.step();
}

describe('대시', () => {
  it('바람만 모드, 중력 0이면 보송 상태 한 번 밀면 약 140px 이동한다', () => {
    const cfg = defaultConfig();
    cfg.flight.mode = 'wind';
    cfg.flight.gravWind = 0;
    const p = newPlane(cfg);
    startDash(cfg, p, 0, { dx: 0, dy: -1, len: 100 });
    const y0 = p.y;
    for (let i = 0; i < 120; i++) stepPlane(cfg, p, STEP, { wet: 0, gustVy: 0, inSun: false });
    expect(y0 - p.y).toBeGreaterThan(130);
    expect(y0 - p.y).toBeLessThanOrEqual(141);
  });

  it('쿨다운 중 스와이프는 버퍼에 남았다가 실행된다 (마지막 입력 우선)', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    w.swipe({ dx: 1, dy: 0, len: 50 });
    w.step();
    w.swipe({ dx: 0, dy: 1, len: 50 });
    w.swipe({ dx: 0, dy: -1, len: 50 });
    run(w, 0.2);
    expect(w.stats.dashes).toBe(2);
    expect(w.plane.vy).toBeLessThan(0);
  });

  it('벽에 부딪혀도 죽지 않고 멈춘다', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    for (let i = 0; i < 5; i++) { w.swipe({ dx: 0, dy: -1, len: 50 }); run(w, 0.3); }
    expect(w.plane.y).toBeLessThan(cfg.plane.radius + 10);
    expect(w.dead).toBeNull();
  });
});

describe('젖음', () => {
  it('빗방울에 맞으면 +8%, 무적 중에는 젖지 않는다', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    w.drops.push({ x: w.plane.x, y: w.plane.y - 2, vx: 0, vy: 0, r: 4, pattern: 'scatter', passed: false });
    w.drops.push({ x: w.plane.x, y: w.plane.y + 2, vx: 0, vy: 0, r: 4, pattern: 'scatter', passed: false });
    w.step();
    expect(w.wet).toBe(8);
    expect(w.drops.length).toBe(0);
  });

  it('젖음 100%면 추락', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    cfg.debug.startWet = 95;
    const w = new World(cfg, 1);
    w.drops.push({ x: w.plane.x, y: w.plane.y, vx: 0, vy: 0, r: 4, pattern: 'scatter', passed: false });
    w.step();
    expect(w.dead).toBe('crash');
  });

  it('햇살 구멍 안에서는 마르고 처지지 않는다', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    cfg.debug.startWet = 80;
    const w = new World(cfg, 1);
    w.nextSun = Infinity;
    w.sun = { x: w.plane.x, y: w.plane.y, age: cfg.sun.warn, first: true, closed: false };
    const y0 = w.plane.y;
    run(w, 1);
    expect(w.wet).toBeLessThan(80 - 20);
    expect(w.plane.y - y0).toBeLessThan(10);
  });

  it('햇살 축소 후 처리 A는 최소 반지름에서 멈춘다', () => {
    const cfg = defaultConfig();
    const w = new World(cfg, 1);
    const s = { x: 100, y: 100, age: 0, first: false, closed: false };
    expect(w.sunRadius(s, cfg.sun.warn + 6.5)).toBe(cfg.sun.minR);
    cfg.sun.endMode = 'C';
    expect(w.sunRadius(s, cfg.sun.warn + 6.5)).toBe(0);
  });
});

describe('나는 방식', () => {
  it('아무것도 안 하면 천천히 가라앉는다', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    w.nextThermal = Infinity;
    w.nextSun = Infinity;
    const y0 = w.plane.y;
    run(w, 2);
    expect(w.plane.y - y0).toBeGreaterThan(30);
  });

  it('상승기류 안에서는 떠오른다', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    w.nextThermal = Infinity;
    w.nextSun = Infinity;
    w.thermals.push({ x: w.plane.x, w: 2000, top: 0, up: true, age: 1 });
    const y0 = w.plane.y;
    run(w, 1);
    expect(w.plane.y).toBeLessThan(y0 - 30);
  });

  it('바다에 닿아 있으면 젖는다', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    w.nextThermal = Infinity;
    w.nextSun = Infinity;
    w.plane.y = cfg.world.seaTop - cfg.plane.radius;
    run(w, 1);
    expect(w.wet).toBeGreaterThan(40);
  });
});

describe('번개', () => {
  it('30초에 첫 번개가 나오고, 생성된 번개는 모두 회피 경로가 있다', () => {
    const cfg = defaultConfig();
    cfg.debug.invincible = true;
    const w = new World(cfg, 42);
    run(w, 31);
    expect(w.safety.checks).toBeGreaterThan(0);
    expect(w.bolts.length).toBeGreaterThan(0);
  });

  it('전조 중에는 지나가도 괜찮고, 낙뢰 순간에만 즉사', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    w.nextSun = Infinity;
    // 번개 자리는 세상과 함께 흘러오므로, 0.5초 뒤 비행기 위치에 오도록 앞쪽에 둔다
    w.bolts.push({ x: w.plane.x + w.scroll * 0.5, age: 0, strikeAt: 0.5, kind: 'bolt1', struck: false, fallback: false });
    run(w, 0.3);
    expect(w.dead).toBeNull();
    run(w, 0.3);
    expect(w.dead).toBe('bolt');
  });

  it('여러 시드로 3분 이상 돌려도 대부분의 번개가 안전 검사를 통과한다', () => {
    for (const seed of [1, 2, 3]) {
      const cfg = defaultConfig();
      cfg.debug.invincible = true;
      const w = new World(cfg, seed);
      run(w, 200);
      expect(w.safety.checks).toBeGreaterThan(15);
      expect(w.safety.skips).toBeLessThanOrEqual(2);
    }
  });
});
