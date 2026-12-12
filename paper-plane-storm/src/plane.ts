// 비행기 물리. 게임과 번개 안전 검사가 같은 코드를 쓴다 (기획서 9-3).
import { Config, W, wetStage, flightParams } from './config';

export interface PlaneState {
  x: number;
  y: number;
  vx: number; // 대시 속도(감속 중)
  vy: number;
  dashT: number; // 대시 시작 후 경과 (대시 아니면 -1)
  cooldown: number; // 다음 대시까지 남은 시간
  sunBlend: number; // 0=바깥(처짐 그대로), 1=구멍 안(처짐 0)
  heading: number; // 머리 방향(라디안)
}

export interface Swipe {
  dx: number;
  dy: number;
  len: number;
}

export function newPlane(cfg: Config): PlaneState {
  return {
    x: cfg.plane.startX,
    y: cfg.plane.startY,
    vx: 0,
    vy: 0,
    dashT: -1,
    cooldown: 0,
    sunBlend: 0,
    heading: 0,
  };
}

export function clonePlane(p: PlaneState): PlaneState {
  return { ...p };
}

/** 스와이프 하나로 낼 대시 거리 */
export function dashDistance(cfg: Config, wet: number, swipeLen: number): number {
  const stage = Math.min(3, wetStage(cfg, wet));
  const mul = cfg.wet.distMul[stage] * flightParams(cfg).push;
  if (cfg.plane.dashMode === 'A') return cfg.plane.dashDist * mul;
  const p = cfg.plane;
  const f = Math.max(0, Math.min(1, (swipeLen - p.minSwipe) / Math.max(1, p.bSwipeCap - p.minSwipe)));
  return (p.bMin + (p.bMax - p.bMin) * f) * mul;
}

export function startDash(cfg: Config, p: PlaneState, wet: number, s: Swipe) {
  const stage = Math.min(3, wetStage(cfg, wet));
  const dist = dashDistance(cfg, wet, s.len);
  const v0 = dist * cfg.plane.decay;
  const n = Math.hypot(s.dx, s.dy) || 1;
  p.vx = (s.dx / n) * v0;
  p.vy = (s.dy / n) * v0;
  p.dashT = 0;
  p.cooldown = cfg.wet.cooldown[stage];
  p.heading = Math.atan2(s.dy, s.dx);
}

export interface StepEnv {
  wet: number;
  gustVy: number; // 이번 스텝 공기 흐름(돌풍·상승/하강기류) 세로 속도
  inSun: boolean;
}

/** 한 스텝 이동. 반환: 이동 전 위치(선분 판정용) */
export function stepPlane(cfg: Config, p: PlaneState, dt: number, env: StepEnv): { px: number; py: number } {
  const px = p.x;
  const py = p.y;
  const k = cfg.plane.decay;
  let dx = 0;
  let dy = 0;
  if (p.dashT >= 0) {
    // 정확한 지수 감속 적분
    const f = (1 - Math.exp(-k * dt)) / k;
    dx += p.vx * f;
    dy += p.vy * f;
    const d = Math.exp(-k * dt);
    p.vx *= d;
    p.vy *= d;
    p.dashT += dt;
    if (Math.hypot(p.vx, p.vy) < 8) {
      p.vx = 0;
      p.vy = 0;
      p.dashT = -1;
    }
  }
  // 햇살 구멍 처짐 전환
  const target = env.inSun ? 1 : 0;
  const rate = dt / Math.max(0.001, cfg.sun.sagBlend);
  p.sunBlend = target > p.sunBlend ? Math.min(1, p.sunBlend + rate) : Math.max(0, p.sunBlend - rate);
  const stage = Math.min(3, wetStage(cfg, env.wet));
  // 엔진이 없으니 늘 천천히 가라앉음 (+ 젖을수록 더). 햇살 안에서는 따뜻한 공기가 받쳐 줌
  dy += (flightParams(cfg).gravity + cfg.wet.sag[stage]) * (1 - p.sunBlend) * dt;
  dy += env.gustVy * dt;
  // 대시가 끝나면 기본 가로 위치로 천천히 돌아감 (계속 앞으로 나는 느낌)
  if (p.dashT < 0) {
    const diff = cfg.plane.homeX - p.x;
    dx += Math.sign(diff) * Math.min(Math.abs(diff), cfg.plane.homeDrift * dt);
  }
  p.x += dx;
  p.y += dy;
  p.cooldown = Math.max(0, p.cooldown - dt);
  // 벽: 그 방향 속도만 0, 미끄러짐
  const r = cfg.plane.radius;
  if (p.x < r) { p.x = r; p.vx = 0; }
  if (p.x > W - r) { p.x = W - r; p.vx = 0; }
  if (p.y < r) { p.y = r; p.vy = 0; }
  const floor = cfg.world.seaTop - r;
  if (p.y > floor) { p.y = floor; p.vy = 0; }
  return { px, py };
}

/** 점 (cx,cy)과 선분 (ax,ay)-(bx,by) 사이 거리 */
export function segDist(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 0 ? ((cx - ax) * ex + (cy - ay) * ey) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + ex * t - cx, ay + ey * t - cy);
}

/** 선분과 세로선 x=cx 사이 최소 가로 거리 */
export function segXDist(ax: number, bx: number, cx: number): number {
  if ((ax - cx) * (bx - cx) <= 0) return 0;
  return Math.min(Math.abs(ax - cx), Math.abs(bx - cx));
}
