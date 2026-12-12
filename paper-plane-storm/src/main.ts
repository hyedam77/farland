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
// 누른 채 위로 끌면 기수 들기, 아래로 끌면 기수 숙이기. 손을 떼면 기수가 수평으로 돌아옴.
let active: { id: number; x0: number; y0: number; moved: number } | null = null;

function onTitleButton(x: number, y: number) {
  return game.state === 'title' && (hit(UI.tune, x, y) || hit(UI.sound, x, y));
}

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  unlockAudio();
  if (active || panel.open) return; // 첫 손가락만
  const p = renderer.toLogical(e.clientX, e.clientY);
  active = { id: e.pointerId, x0: p.x, y0: p.y, moved: 0 };
  if (!onTitleButton(p.x, p.y)) {
    if (game.state === 'title') renderer.resetOver();
    game.onPress();
  }
  renderer.stick = game.state === 'play' ? { x0: p.x, y0: p.y, v: 0 } : null;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
});

canvas.addEventListener('pointermove', (e) => {
  if (!active || e.pointerId !== active.id) return;
  const p = renderer.toLogical(e.clientX, e.clientY);
  active.moved = Math.max(active.moved, Math.hypot(p.x - active.x0, p.y - active.y0));
  const v = Math.max(-1, Math.min(1, (active.y0 - p.y) / cfg.plane.stickRange));
  game.onControl(v);
  if (renderer.stick) renderer.stick.v = v;
});

function endPointer(e: PointerEvent, cancelled: boolean) {
  if (!active || e.pointerId !== active.id) return;
  const { x0, y0, moved } = active;
  active = null;
  renderer.stick = null;
  game.onControl(0);
  if (cancelled || panel.open) return;
  if (moved < 15) tap(x0, y0);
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

// 데스크톱 확인용 키보드: ↑/W = 기수 들기, ↓/S = 숙이기, P/Esc = 일시정지, Space = 시작/다시
const held = new Set<string>();
function keyControl() {
  const up = held.has('ArrowUp') || held.has('w');
  const down = held.has('ArrowDown') || held.has('s');
  game.onControl(up === down ? 0 : up ? 1 : -1);
}
window.addEventListener('keydown', (e) => {
  if (panel.open) return;
  unlockAudio();
  if (['ArrowUp', 'ArrowDown', 'w', 's'].includes(e.key)) {
    e.preventDefault();
    if (game.state === 'title') game.onPress();
    held.add(e.key);
    keyControl();
  } else if (e.key === 'p' || e.key === 'Escape') {
    if (game.state === 'paused') game.resume();
    else game.pause();
  } else if (e.key === ' ') {
    if (game.state === 'title') game.onPress();
    else if (game.state === 'over' && game.stateT >= 0.5) { renderer.resetOver(); game.retry(); }
  }
});
window.addEventListener('keyup', (e) => { held.delete(e.key); keyControl(); });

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
