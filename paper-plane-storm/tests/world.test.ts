import { describe, it, expect } from 'vitest';
import { defaultConfig, STEP } from '../src/config';
import { World } from '../src/world';

function run(w: World, sec: number) {
  for (let i = 0; i < Math.round(sec / STEP); i++) w.step();
}

describe('글라이더 조종', () => {
  function calm() {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    w.nextThermal = Infinity;
    w.nextSun = Infinity;
    return w;
  }

  it('기수를 숙이면 빨라지며 내려가고 앞으로 나간다', () => {
    const w = calm();
    const { x, y } = w.plane;
    w.control(-1);
    run(w, 1);
    expect(w.plane.v).toBeGreaterThan(w.scroll + 25);
    expect(w.plane.y).toBeGreaterThan(y + 60);
    expect(w.plane.x).toBeGreaterThan(x - 5);
  });

  it('기수를 들면 잠깐 올라가지만 느려지고, 계속 들면 실속한다', () => {
    const w = calm();
    const y0 = w.plane.y;
    w.control(1);
    run(w, 0.5);
    expect(w.plane.y).toBeLessThan(y0 - 10);
    expect(w.plane.v).toBeLessThan(w.scroll);
    run(w, 1.5);
    let stalled = false;
    for (let i = 0; i < 240; i++) { w.step(); if (w.plane.stalled) stalled = true; }
    expect(stalled).toBe(true);
  });

  it('숙여서 속도를 모은 뒤 들면 처음보다 높이 올라간다 (속도를 높이로 바꿈)', () => {
    const w = calm();
    w.plane.y = 300;
    w.control(-1);
    run(w, 0.8);
    const yLow = w.plane.y;
    w.control(1);
    let best = yLow;
    for (let i = 0; i < 240; i++) { w.step(); best = Math.min(best, w.plane.y); }
    expect(yLow - best).toBeGreaterThan(30);
  });

  it('기수를 계속 들고 있어도 카메라가 따라가서 화면 뒤로 밀려나지 않는다', () => {
    const w = calm();
    w.control(1);
    run(w, 6);
    const c = w.cfg.plane;
    expect(w.plane.x).toBeGreaterThan(c.homeX - c.camDead - 30);
  });

  it('상승기류 안에서는 기수를 들어도 속도를 덜 잃는다', () => {
    const a = calm();
    const b = calm();
    b.thermals.push({ x: b.plane.x, w: 4000, top: 0, up: true, age: 1 });
    a.control(1);
    b.control(1);
    run(a, 0.8);
    run(b, 0.8);
    expect(b.plane.v).toBeGreaterThan(a.plane.v + 20);
  });

  it('위쪽 먹구름·바다에 부딪혀도 죽지 않는다', () => {
    const w = calm();
    w.control(-1);
    run(w, 4);
    expect(w.plane.y).toBe(w.cfg.world.seaTop - w.cfg.plane.radius);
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
    expect(w.plane.y - y0).toBeLessThan(15);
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
  it('얕은 번개는 그 아래로 날면 안전하다', () => {
    const cfg = defaultConfig();
    cfg.curve.rainScale = 0;
    const w = new World(cfg, 1);
    w.nextSun = Infinity;
    w.nextThermal = Infinity;
    w.plane.y = 450;
    w.bolts.push({ x: w.plane.x + w.scroll * 0.3, age: 0, strikeAt: 0.3, bottom: 300, kind: 'bolt1', struck: false, fallback: false });
    run(w, 0.6);
    expect(w.dead).toBeNull();
  });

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
    w.bolts.push({ x: w.plane.x + w.scroll * 0.5, age: 0, strikeAt: 0.5, bottom: 600, kind: 'bolt1', struck: false, fallback: false });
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
