// 진입점: 화면 맞춤, 터치/마우스 입력, 게임 루프 연결.
import { defaultConfig } from './config';
import { Game } from './game';
import { Renderer, UI, hit } from './render';
import { DebugPanel, loadTuning } from './debug';
import { unlockAudio, setMuted } from './audio';

const cfg = defaultConfig();
loadTuning(cfg);
const params = new URLSearchParams(location.search);
const debugMode = params.get('debug') === '1';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const rotateEl = document.getElementById('rotate') as HTMLDivElement;
const game = new Game(cfg);
const renderer = new Renderer(canvas);
renderer.debug = debugMode;
const panel = new DebugPanel(cfg, game);
let panelFrom: 'title' | 'paused' = 'title';
panel.onClose = () => {
  if (panelFrom === 'paused' && game.state === 'paused') game.resume();
};

function openPanel() {
  panelFrom = game.state === 'paused' ? 'paused' : 'title';
  renderer.debug = true; // 패널을 한 번 열면 화면 디버그 정보도 표시
  panel.show();
}

// ---------- 입력 ----------
let active: { id: number; x0: number; y0: number } | null = null;

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  unlockAudio();
  if (active) return; // 첫 손가락만
  const p = renderer.toLogical(e.clientX, e.clientY);
  active = { id: e.pointerId, x0: p.x, y0: p.y };
  renderer.drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  try { canvas.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
});

canvas.addEventListener('pointermove', (e) => {
  if (!active || e.pointerId !== active.id || !renderer.drag) return;
  const p = renderer.toLogical(e.clientX, e.clientY);
  renderer.drag.x1 = p.x;
  renderer.drag.y1 = p.y;
});

function endPointer(e: PointerEvent, cancelled: boolean) {
  if (!active || e.pointerId !== active.id) return;
  const p = renderer.toLogical(e.clientX, e.clientY);
  const dx = p.x - active.x0;
  const dy = p.y - active.y0;
  const x0 = active.x0, y0 = active.y0;
  active = null;
  renderer.drag = null;
  if (cancelled || panel.open) return;
  const len = Math.hypot(dx, dy);
  if (len >= cfg.plane.minSwipe) {
    // 버튼 위에서 시작한 스와이프도 대시로 (화면 어디서나)
    if (game.state === 'title') renderer.resetOver();
    const wasPlaying = game.state === 'title' || game.state === 'play';
    game.onSwipe({ dx, dy, len });
    if (wasPlaying) renderer.windFrom(x0, y0, dx, dy);
  } else {
    tap(x0, y0);
  }
}
canvas.addEventListener('pointerup', (e) => endPointer(e, false));
canvas.addEventListener('pointercancel', (e) => endPointer(e, true));

function tap(x: number, y: number) {
  switch (game.state) {
    case 'title':
      if (hit(UI.tune, x, y)) openPanel();
      else if (hit(UI.sound, x, y)) {
        game.muted = !game.muted;
        setMuted(game.muted);
      }
      break;
    case 'play':
      if (hit(UI.pause, x, y)) game.pause();
      break;
    case 'paused':
      if (hit(UI.resume, x, y)) game.resume();
      else if (hit(UI.toTitle, x, y)) game.quitToTitle();
      else if (hit(UI.pauseTune, x, y)) openPanel();
      break;
    case 'over':
      if (hit(UI.retry, x, y) && game.stateT >= 0.5) {
        renderer.resetOver();
        game.retry();
      }
      break;
  }
}

// 데스크톱 확인용 키보드: 방향키/WASD = 대시, P/Esc = 일시정지, Space = 다시
const KEYS: Record<string, [number, number]> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0],
};
window.addEventListener('keydown', (e) => {
  if (panel.open) return;
  unlockAudio();
  const k = KEYS[e.key];
  if (k) {
    e.preventDefault();
    game.onSwipe({ dx: k[0], dy: k[1], len: cfg.plane.bSwipeCap });
  } else if (e.key === 'p' || e.key === 'Escape') {
    if (game.state === 'paused') game.resume();
    else game.pause();
  } else if (e.key === ' ' && game.state === 'over' && game.stateT >= 0.5) {
    renderer.resetOver();
    game.retry();
  }
});

// 스크롤·확대·당겨서 새로고침 막기
for (const ev of ['touchstart', 'touchmove', 'gesturestart', 'dblclick'] as const) {
  document.addEventListener(ev, (e) => { if (!panel.open) e.preventDefault(); }, { passive: false });
}

// 백그라운드 전환 → 일시정지
document.addEventListener('visibilitychange', () => { if (document.hidden) game.pause(); });

let wasLandscape = window.innerWidth > window.innerHeight;
function onResize() {
  renderer.resize();
  // 화면 회전 때만 일시정지 (주소창이 접히는 정도의 크기 변화는 무시)
  const landscape = window.innerWidth > window.innerHeight;
  if (landscape !== wasLandscape) game.pause();
  wasLandscape = landscape;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  rotateEl.style.display = coarse && window.innerWidth > window.innerHeight ? 'flex' : 'none';
}
window.addEventListener('resize', onResize);
onResize();

if (debugMode) openPanel();

// ---------- 루프 ----------
let last = performance.now();
function loop(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const before = game.state;
  game.update(panel.open && game.state === 'play' ? 0 : dt);
  if (before !== 'over' && game.state === 'over') renderer.resetOver();
  renderer.consume(game.fx, game.world);
  game.fx.length = 0;
  renderer.frame(game, dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
