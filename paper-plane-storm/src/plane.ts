// 종이비행기 물리: 엔진이 없는 글라이더. 게임과 번개 안전 검사가 같은 코드를 쓴다.
// 플레이어는 기수만 들고 숙일 수 있다.
//  - 숙이면 내려가면서 빨라짐 (화면 앞쪽으로 나감)
//  - 들면 올라가지만 느려짐 (화면 뒤로 밀림), 너무 느려지면 실속해서 기수가 떨어짐
//  - 늘 조금씩 가라앉고, 젖을수록 더 가라앉음. 상승기류·햇살이 받쳐 줌
import { Config, W, wetStage } from './config';

export interface PlaneState {
  x: number;
  y: number;
  v: number; // 공기에 대한 속도
  pitch: number; // 기수 각도 (라디안, + = 들기)
  target: number; // 조종 입력 -1(숙이기) ~ 1(들기)
  sunBlend: number; // 0=바깥, 1=햇살 구멍 안
  stalled: boolean;
}

export function newPlane(cfg: Config, scroll: number): PlaneState {
  return {
    x: cfg.plane.startX,
    y: cfg.plane.startY,
    v: scroll,
    pitch: 0,
    target: 0,
    sunBlend: 0,
    stalled: false,
  };
}

export function clonePlane(p: PlaneState): PlaneState {
  return { ...p };
}

export interface StepEnv {
  wet: number;
  airVy: number; // 이번 스텝 공기 흐름(돌풍·상승/하강기류) 세로 속도
  inSun: boolean;
  scroll: number; // 세상이 흐르는 속도 = 평소 활공 속도
  boost: number; // 0~1, 상승기류·햇살 안이면 속도를 받쳐 줌
}

/** 한 스텝 이동. 반환: 이동 전 위치(선분 판정용) */
export function stepPlane(cfg: Config, p: PlaneState, dt: number, env: StepEnv): { px: number; py: number } {
  const px = p.x;
  const py = p.y;
  const f = cfg.flight;
  const stage = Math.min(3, wetStage(cfg, env.wet));
  const resp = cfg.wet.control[stage]; // 젖을수록 둔해짐

  // 기수 조종 (실속이면 기수가 저절로 떨어짐)
  p.stalled = p.v < f.stallSpeed;
  let tgt = p.target * f.maxPitch * (p.target > 0 ? resp : 1);
  if (p.stalled) tgt = Math.min(tgt, -f.maxPitch * 0.6);
  const maxTurn = f.pitchRate * resp * dt;
  p.pitch += Math.max(-maxTurn, Math.min(maxTurn, tgt - p.pitch));

  // 속도: 숙이면 빨라지고 들면 느려짐, 공기 저항으로 평소 속도에 가까워짐
  p.v += (-f.gravity * Math.sin(p.pitch) - f.drag * (p.v - env.scroll)) * dt;
  // 따뜻한 공기가 받쳐 주면 기수를 들어도 속도를 덜 잃음 (평소 속도까지 채워 줌)
  if (env.boost > 0 && p.v < env.scroll * 1.3) p.v += f.liftBoost * env.boost * dt;
  p.v = Math.max(20, Math.min(f.maxSpeed, p.v));

  // 햇살 구멍 처짐 전환
  const target = env.inSun ? 1 : 0;
  const rate = dt / Math.max(0.001, cfg.sun.sagBlend);
  p.sunBlend = target > p.sunBlend ? Math.min(1, p.sunBlend + rate) : Math.max(0, p.sunBlend - rate);

  const sink = (f.sink + cfg.wet.sag[stage]) * (1 - p.sunBlend);
  p.x += (p.v * Math.cos(p.pitch) - env.scroll) * dt;
  p.y += (-p.v * Math.sin(p.pitch) + sink + env.airVy) * dt;

  // 벽: 앞뒤 화면 끝, 위쪽 먹구름, 아래쪽 바다
  const r = cfg.plane.radius;
  if (p.x < r) { p.x = r; p.v = Math.max(p.v, env.scroll); }
  if (p.x > W - r) { p.x = W - r; p.v = Math.min(p.v, env.scroll); }
  if (p.y < r) p.y = r;
  const floor = cfg.world.seaTop - r;
  if (p.y > floor) p.y = floor;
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
