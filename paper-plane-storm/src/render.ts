// 화면 그리기: 단순 도형 + 그라데이션 + 파티클. 판정과는 무관한 연출만 여기서 처리한다.
import { W, H, wetStage } from './config';
import { Game, MILESTONES } from './game';
import { World, FxEvent } from './world';
import { sfx } from './audio';

export interface Rect { x: number; y: number; w: number; h: number }
export const UI = {
  pause: { x: W - 54, y: 10, w: 44, h: 44 } as Rect,
  tune: { x: W - 86, y: H - 54, w: 74, h: 38 } as Rect,
  sound: { x: 12, y: H - 54, w: 74, h: 38 } as Rect,
  resume: { x: 70, y: 250, w: 220, h: 56 } as Rect,
  toTitle: { x: 70, y: 320, w: 220, h: 56 } as Rect,
  pauseTune: { x: 70, y: 390, w: 220, h: 56 } as Rect,
  retry: { x: 50, y: 530, w: 260, h: 70 } as Rect,
};
export function hit(r: Rect, x: number, y: number) {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; color: string; kind: 'dot' | 'steam' | 'confetti' | 'streak';
  rot?: number;
}
interface Ghost { x: number; y: number; a: number; life: number }

const WET_COLORS = ['#7fd3ff', '#3f8fe0', '#2c3f9e', '#ff4d5e'];

export class Renderer {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  scale = 1;
  ox = 0;
  oy = 0;
  dpr = 1;
  particles: Particle[] = [];
  ghosts: Ghost[] = [];
  flash = 0;
  shake = 0;
  wobble = 0;
  stageFlash = 0;
  sunFlash = 0;
  dryText = 0;
  t = 0;
  camX = 0;
  pitch = 0;
  lastP: { x: number; y: number } | null = null;
  trail: { x: number; y: number; life: number }[] = [];
  winds: { x: number; y: number; len: number; v: number }[] = [];
  puffs: { x: number; y: number; ux: number; uy: number; life: number }[] = [];
  confettiDone = false;
  debug = false;
  drag: { x0: number; y0: number; x1: number; y1: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.scale = Math.min(w / W, h / H);
    this.ox = (w - W * this.scale) / 2;
    this.oy = (h - H * this.scale) / 2;
  }

  toLogical(cx: number, cy: number) {
    return { x: (cx - this.ox) / this.scale, y: (cy - this.oy) / this.scale };
  }

  consume(events: FxEvent[], world: World) {
    for (const e of events) {
      switch (e.type) {
        case 'dash': {
          // 바람이 비행기에 부딪혀 감싸고 지나감 (비행기가 스스로 내는 힘이 아님)
          sfx.dash();
          const ca = Math.cos(e.angle), sa = Math.sin(e.angle);
          for (let i = 0; i < 10; i++) {
            const off = (Math.random() - 0.5) * 36;
            const back = 20 + Math.random() * 30;
            const v = 380 + Math.random() * 200;
            this.particles.push({ x: e.x - ca * back - sa * off, y: e.y - sa * back + ca * off, vx: ca * v, vy: sa * v, life: 0, max: 0.3, size: 1.8, color: 'rgba(235,248,255,0.85)', kind: 'streak' });
          }
          this.wobble = Math.max(this.wobble, 0.25);
          break;
        }
        case 'sea':
          for (let i = 0; i < 10; i++) {
            this.particles.push({ x: world.plane.x + (Math.random() - 0.5) * 20, y: world.cfg.world.seaTop, vx: (Math.random() - 0.6) * 120, vy: -80 - Math.random() * 120, life: 0, max: 0.6, size: 2.5, color: '#bfe2ff', kind: 'dot' });
          }
          break;
        case 'hit':
          sfx.hit();
          for (let i = 0; i < 6; i++) {
            const a = Math.random() * Math.PI * 2;
            this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * 90, vy: Math.sin(a) * 90 - 40, life: 0, max: 0.4, size: 2.5, color: '#9fd8ff', kind: 'dot' });
          }
          break;
        case 'stage':
          this.wobble = 0.4;
          if (!e.up) this.stageFlash = 0.5;
          break;
        case 'telegraph':
          sfx.rumble();
          break;
        case 'strike':
          sfx.strike();
          this.flash = Math.max(this.flash, 0.5);
          this.shake = 0.25;
          break;
        case 'gustWarn':
          sfx.gust();
          break;
        case 'sunEnter':
          sfx.sunEnter();
          this.sunFlash = 0.5;
          break;
        case 'dry':
          sfx.dry();
          this.dryText = 1.2;
          break;
        case 'death':
          if (e.cause === 'bolt') { this.flash = 1; this.shake = 0.5; } else sfx.crash();
          break;
        default:
          break;
      }
    }
  }

  /** 손가락에서 나가는 바람: 스와이프한 자리에서 그 방향으로 바람 줄기가 날아감 */
  windFrom(x0: number, y0: number, dx: number, dy: number) {
    const n = Math.hypot(dx, dy) || 1;
    const ux = dx / n, uy = dy / n;
    for (let i = 0; i < 14; i++) {
      const t = Math.random();
      const off = (Math.random() - 0.5) * 40;
      const v = 500 + Math.random() * 300;
      this.particles.push({
        x: x0 + dx * t * 0.6 - uy * off, y: y0 + dy * t * 0.6 + ux * off,
        vx: ux * v, vy: uy * v, life: 0, max: 0.45, size: 2.2, color: 'rgba(240,250,255,0.75)', kind: 'streak',
      });
    }
    this.puffs.push({ x: x0 + dx * 0.5, y: y0 + dy * 0.5, ux, uy, life: 0 });
  }

  private drawPuffs(dt: number) {
    const ctx = this.ctx;
    for (const p of this.puffs) {
      p.life += dt;
      p.x += p.ux * 420 * dt;
      p.y += p.uy * 420 * dt;
      const a = Math.max(0, 1 - p.life / 0.5);
      ctx.strokeStyle = `rgba(255,255,255,${0.5 * a})`;
      ctx.lineWidth = 2.5;
      const ang = Math.atan2(p.uy, p.ux);
      // 휘어지는 바람 곡선 3줄
      for (let k = -1; k <= 1; k++) {
        ctx.beginPath();
        ctx.arc(p.x - p.ux * 20, p.y - p.uy * 20 + k * 0, 18 + p.life * 40, ang - 0.6 + k * 0.15, ang + 0.6 + k * 0.15);
        ctx.stroke();
      }
    }
    this.puffs = this.puffs.filter((p) => p.life < 0.5);
  }

  /** 상승기류(따뜻한 빛, 위로 흐르는 줄)와 하강기류(차가운 빛, 아래로) */
  private drawThermals(w: World) {
    const ctx = this.ctx;
    const sea = w.cfg.world.seaTop;
    for (const t of w.thermals) {
      const a = Math.min(1, t.age / 0.4);
      const g = ctx.createLinearGradient(0, t.top, 0, sea);
      if (t.up) {
        g.addColorStop(0, 'rgba(255,200,140,0)');
        g.addColorStop(0.4, `rgba(255,200,140,${0.16 * a})`);
        g.addColorStop(1, `rgba(255,190,120,${0.26 * a})`);
      } else {
        g.addColorStop(0, `rgba(40,60,110,${0.3 * a})`);
        g.addColorStop(1, 'rgba(40,60,110,0.02)');
      }
      ctx.fillStyle = g;
      ctx.fillRect(t.x - t.w / 2, t.top, t.w, sea - t.top);
      // 흐르는 공기 줄
      ctx.strokeStyle = t.up ? `rgba(255,235,200,${0.55 * a})` : `rgba(190,210,255,${0.45 * a})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      const speed = t.up ? -90 : 70;
      for (let i = 0; i < 4; i++) {
        const lx = t.x - t.w / 2 + (t.w * (i + 0.5)) / 4;
        const span = sea - t.top;
        for (let j = 0; j < span / 60; j++) {
          let y = t.top + ((j * 60 + this.t * speed + i * 23) % span + span) % span;
          const wob = Math.sin(y * 0.05 + i) * 3;
          ctx.moveTo(lx + wob, y);
          ctx.lineTo(lx + wob, y + (t.up ? 16 : -16) * -1);
        }
      }
      ctx.stroke();
      // 방향 화살표
      const ay = t.up ? sea - 30 : t.top + 40;
      ctx.fillStyle = t.up ? `rgba(255,225,170,${0.8 * a})` : `rgba(180,200,255,${0.7 * a})`;
      const d = t.up ? -1 : 1;
      ctx.beginPath();
      ctx.moveTo(t.x, ay + d * 12);
      ctx.lineTo(t.x - 10, ay - d * 6);
      ctx.lineTo(t.x + 10, ay - d * 6);
      ctx.fill();
    }
  }

  frame(g: Game, dt: number) {
    this.t += dt;
    const ctx = this.ctx;
    const w = g.world;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // 여백(판정 없음)도 하늘로 채움
    const bg = ctx.createLinearGradient(0, 0, 0, this.canvas.height);
    bg.addColorStop(0, '#26304a');
    bg.addColorStop(1, '#4b5b7c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    let sx = 0, sy = 0;
    if (this.shake > 0) {
      this.shake -= dt;
      sx = (Math.random() - 0.5) * 8 * this.shake * 4;
      sy = (Math.random() - 0.5) * 8 * this.shake * 4;
    }
    const s = this.scale * this.dpr;
    ctx.setTransform(s, 0, 0, s, (this.ox + sx) * this.dpr, (this.oy + sy) * this.dpr);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();

    const playing = g.state !== 'title';
    // 세상이 흐르는 속도 (멈춘 화면에서는 배경도 멈춤)
    const speed = g.state === 'title' ? 110 : g.state === 'play' ? w.scroll : g.state === 'dying' ? w.scroll * 0.4 : 0;
    this.drawSky(w, dt, speed);
    if (playing) {
      this.drawThermals(w);
      this.drawSun(w);
      this.drawBolts(w, false);
      this.drawCeiling(w);
      this.drawWind(dt, speed);
      this.drawRain(w, speed);
      this.drawGust(w);
      this.updateParticles(w, dt, g);
      this.drawPlane(g, dt, speed);
      this.drawPuffs(dt);
      this.drawBolts(w, true);
      if (this.debug) this.drawDebugWorld(g);
    } else {
      this.drawCeiling(w);
      this.drawWind(dt, speed);
      this.drawTitle(g);
    }

    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${Math.min(1, this.flash)})`;
      ctx.fillRect(0, 0, W, H);
      this.flash -= dt * 2.5;
    }
    if (g.state === 'play' && this.drag) this.drawDrag();
    if (playing && g.state !== 'over') this.drawHud(g);
    this.drawNotices(g);
    if (g.state === 'paused') this.drawPause();
    if (g.state === 'countdown') this.drawCountdown(g);
    if (g.state === 'over') this.drawOver(g, dt);
    if (this.debug && playing && g.state !== 'over') this.drawDebugText(g);
    ctx.restore();
  }

  // ---------- 배경 (원근 레이어) ----------
  private drawSky(w: World, dt: number, speed: number) {
    const ctx = this.ctx;
    this.camX += speed * dt;
    const cam = this.camX;
    const sea = w.cfg.world.seaTop;
    const dark = Math.min(1, w.time / 180);
    const g = ctx.createLinearGradient(0, 0, 0, sea);
    g.addColorStop(0, mix('#41557d', '#1c2238', dark));
    g.addColorStop(0.6, mix('#7f9cc4', '#3e4b6b', dark));
    g.addColorStop(1, mix('#c9d8ea', '#6b7894', dark));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, sea);

    // 먼 산·섬 (아주 느리게)
    ctx.fillStyle = mix('#7d8fb0', '#3a4560', dark);
    ctx.beginPath();
    ctx.moveTo(0, sea);
    for (let x = 0; x <= W; x += 6) {
      const wx = x + cam * 0.08;
      const h = 26 + 18 * Math.sin(wx * 0.012) + 12 * Math.sin(wx * 0.031 + 1.3) + 8 * Math.sin(wx * 0.07);
      ctx.lineTo(x, sea - Math.max(0, h));
    }
    ctx.lineTo(W, sea);
    ctx.fill();

    // 중간 구름 (느리게)
    for (let i = 0; i < 7; i++) {
      const span = W + 200;
      const x = (((i * 137 - cam * 0.3) % span) + span) % span - 100;
      const y = 120 + ((i * 89) % 330);
      const r = 28 + ((i * 23) % 26);
      ctx.fillStyle = `rgba(${mixRgb([150, 165, 195], [70, 80, 110], dark)},0.35)`;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.8, r * 0.55, 0, 0, Math.PI * 2);
      ctx.ellipse(x + r * 0.8, y - r * 0.25, r, r * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 바다 (세상과 같은 속도)
    const sg = ctx.createLinearGradient(0, sea, 0, H);
    sg.addColorStop(0, mix('#4f7fa8', '#22324c', dark));
    sg.addColorStop(1, mix('#28496b', '#111a2a', dark));
    ctx.fillStyle = sg;
    ctx.fillRect(0, sea, W, H - sea);
    ctx.strokeStyle = 'rgba(220,235,255,0.35)';
    ctx.lineWidth = 2;
    for (let row = 0; row < 3; row++) {
      const y = sea + 8 + row * 12;
      const sp = 1 + row * 0.4;
      ctx.beginPath();
      for (let x = -20; x <= W + 20; x += 34) {
        const wx = x - ((cam * sp) % 34);
        ctx.moveTo(wx, y);
        ctx.quadraticCurveTo(wx + 8, y - 4, wx + 16, y);
      }
      ctx.stroke();
    }
  }

  /** 위쪽 먹구름 천장 (번개가 여기서 내려옴) */
  private drawCeiling(w: World) {
    const ctx = this.ctx;
    const cam = this.camX;
    const tele = w.bolts.some((b) => w.boltPhase(b) === 'tele');
    const flick = tele && Math.sin(this.t * 37) > 0.3 ? 1 : 0;
    const dark = Math.min(1, w.time / 180);
    ctx.fillStyle = `rgb(${mixRgb(mixRgb3([88, 98, 128], [40, 44, 64], dark), [170, 180, 215], flick * 0.6)})`;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let x = 0; x <= W; x += 5) {
      const wx = x + cam * 0.7;
      const h = 38 + 10 * Math.sin(wx * 0.045) + 7 * Math.sin(wx * 0.11 + 2) + 4 * Math.sin(wx * 0.23);
      ctx.lineTo(x, h);
    }
    ctx.lineTo(W, 0);
    ctx.fill();
  }

  private drawSun(w: World) {
    const sun = w.sun;
    if (!sun) return;
    const ctx = this.ctx;
    const c = w.cfg.sun;
    if (sun.age < c.warn) {
      // 예고: 구름 틈이 밝아짐
      const a = sun.age / c.warn;
      const g = ctx.createRadialGradient(sun.x, 30, 0, sun.x, 30, 70);
      g.addColorStop(0, `rgba(255,235,170,${0.5 * a + 0.15 * Math.sin(this.t * 10)})`);
      g.addColorStop(1, 'rgba(255,235,170,0)');
      ctx.fillStyle = g;
      ctx.fillRect(sun.x - 70, 0, 140, 100);
      return;
    }
    const r = w.sunRadius(sun);
    if (r <= 0) return;
    // 구름 틈에서 비스듬히 내려오는 햇살
    const topX = sun.x + 40;
    const beam = ctx.createLinearGradient(topX, 0, sun.x, sun.y);
    beam.addColorStop(0, 'rgba(255,230,150,0.35)');
    beam.addColorStop(1, 'rgba(255,230,150,0.12)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(topX - r * 0.5, 0);
    ctx.lineTo(topX + r * 0.5, 0);
    ctx.lineTo(sun.x + r, sun.y);
    ctx.lineTo(sun.x - r, sun.y);
    ctx.fill();
    if (!sun.first) {
      ctx.strokeStyle = 'rgba(120,160,220,0.22)';
      ctx.lineWidth = c.ring;
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, r + c.ring / 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    const g = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, r);
    g.addColorStop(0, 'rgba(255,248,210,0.9)');
    g.addColorStop(0.7, 'rgba(255,214,110,0.6)');
    g.addColorStop(1, 'rgba(255,190,80,0.25)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,240,180,${0.6 + 0.4 * this.sunFlash})`;
    ctx.lineWidth = 2 + this.sunFlash * 8;
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, r + this.sunFlash * 14, 0, Math.PI * 2);
    ctx.stroke();
    if (this.sunFlash > 0) this.sunFlash -= 1 / 60;
  }

  private drawBolts(w: World, front: boolean) {
    const ctx = this.ctx;
    const bw = w.cfg.bolt.width;
    const sea = w.cfg.world.seaTop;
    for (const b of w.bolts) {
      const ph = w.boltPhase(b);
      if (!front && ph === 'tele') {
        const k = b.age / b.strikeAt;
        const blink = 0.5 + 0.5 * Math.sin(this.t * (12 + k * 30));
        // 구름 속에서 번쩍이는 빛
        const cg = ctx.createRadialGradient(b.x, 30, 0, b.x, 30, 60);
        cg.addColorStop(0, `rgba(255,250,200,${0.5 + 0.4 * blink})`);
        cg.addColorStop(1, 'rgba(255,250,200,0)');
        ctx.fillStyle = cg;
        ctx.fillRect(b.x - 60, 0, 120, 90);
        ctx.fillStyle = `rgba(255,245,150,${0.1 + 0.2 * blink * (0.5 + k)})`;
        ctx.fillRect(b.x - bw / 2, 0, bw, sea);
        ctx.strokeStyle = `rgba(255,235,90,${0.6 + 0.4 * blink})`;
        ctx.setLineDash([12, 6]);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(b.x - bw / 2, 0); ctx.lineTo(b.x - bw / 2, sea);
        ctx.moveTo(b.x + bw / 2, 0); ctx.lineTo(b.x + bw / 2, sea);
        ctx.stroke();
        ctx.setLineDash([]);
        // 남은 시간 (바다 위 표시)
        ctx.fillStyle = 'rgba(255,240,120,0.9)';
        ctx.fillRect(b.x - bw / 2, sea - 4, bw * (1 - k), 4);
      }
      if (!front && ph === 'scorch') {
        const a = 1 - (b.age - b.strikeAt) / (w.cfg.bolt.strikeTime + w.cfg.bolt.scorchTime);
        ctx.fillStyle = `rgba(60,40,80,${0.3 * a})`;
        ctx.fillRect(b.x - bw / 2, 0, bw, sea);
      }
      if (front && ph === 'strike') {
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillRect(b.x - bw / 2, 0, bw, sea);
        ctx.strokeStyle = '#fffbe0';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(b.x, 20);
        for (let y = 20; y < sea; y += 36) {
          const x = b.x + Math.sin(y * 0.13 + b.age * 50) * bw * 0.3;
          ctx.lineTo(x, y + 36);
        }
        ctx.stroke();
        // 바다에 튀는 빛
        ctx.fillStyle = 'rgba(255,255,230,0.8)';
        ctx.beginPath();
        ctx.ellipse(b.x, sea, bw * 0.7, 8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawRain(w: World, speed: number) {
    const ctx = this.ctx;
    const gv = w.gustVy() * 0.6;
    ctx.strokeStyle = 'rgba(205,228,255,0.8)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const d of w.drops) {
      // 화면에서 보이는 실제 움직임 방향으로 빗줄기를 그림
      const vx = d.vx - speed;
      const vy = d.vy + gv;
      const k = 0.035;
      ctx.moveTo(d.x - vx * k, d.y - vy * k);
      ctx.lineTo(d.x, d.y);
    }
    ctx.stroke();
  }

  private drawGust(w: World) {
    const g = w.gust;
    if (!g) return;
    const ctx = this.ctx;
    const warn = w.cfg.gust.warn;
    const up = g.dir < 0;
    if (g.age < warn) {
      // 예고: 바람이 시작되는 쪽(아래=상승 기류, 위=하강 기류)에 화살표
      const a = 0.4 + 0.4 * Math.sin(this.t * 14);
      ctx.fillStyle = `rgba(255,255,255,${a + 0.2})`;
      const ay = up ? w.cfg.world.seaTop - 40 : 90;
      for (const ax of [W * 0.25, W * 0.5, W * 0.75]) {
        ctx.beginPath();
        ctx.moveTo(ax, ay + g.dir * 16);
        ctx.lineTo(ax - 14, ay - g.dir * 10);
        ctx.lineTo(ax + 14, ay - g.dir * 10);
        ctx.fill();
      }
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(up ? '상승 기류' : '하강 기류', W / 2, ay + (up ? -24 : 34));
      return;
    }
    const f = Math.abs(w.gustVy()) / w.cfg.gust.force;
    if (Math.random() < f * 0.9) {
      const sy = up ? w.cfg.world.seaTop : 0;
      this.particles.push({ x: Math.random() * W, y: sy, vx: -60, vy: g.dir * (400 + Math.random() * 200), life: 0, max: 1.4, size: 1.5, color: 'rgba(235,245,255,0.45)', kind: 'streak' });
    }
  }

  private updateParticles(w: World, dt: number, g: Game) {
    const ctx = this.ctx;
    const p = w.plane;
    const stage = Math.min(3, wetStage(w.cfg, w.wet));
    // 젖은 비행기에서 물방울이 뒤로 떨어짐
    if (g.state === 'play' && Math.random() < [0, 0.1, 0.25, 0.5][stage]) {
      this.particles.push({ x: p.x - 10, y: p.y + 4, vx: -w.scroll * 0.8, vy: 40, life: 0, max: 0.7, size: 2, color: '#8cc8ff', kind: 'dot' });
    }
    // 햇살 안 김
    if (g.state === 'play' && w.wasInSun && w.wet > 0 && Math.random() < 0.6) {
      this.particles.push({ x: p.x + (Math.random() - 0.5) * 18, y: p.y - 4, vx: -w.scroll * 0.5, vy: -40, life: 0, max: 0.8, size: 5, color: 'rgba(255,255,255,0.5)', kind: 'steam' });
    }
    for (const q of this.particles) {
      q.life += dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      if (q.kind === 'dot') q.vy += 300 * dt;
      if (q.kind === 'confetti') { q.vy += 120 * dt; q.rot = (q.rot ?? 0) + dt * 6; }
      const a = 1 - q.life / q.max;
      ctx.globalAlpha = Math.max(0, a);
      ctx.fillStyle = q.color;
      ctx.strokeStyle = q.color;
      if (q.kind === 'streak') {
        ctx.lineWidth = q.size;
        ctx.beginPath();
        ctx.moveTo(q.x, q.y);
        ctx.lineTo(q.x - q.vx * 0.05, q.y - q.vy * 0.05);
        ctx.stroke();
      } else if (q.kind === 'confetti') {
        ctx.save();
        ctx.translate(q.x, q.y);
        ctx.rotate(q.rot ?? 0);
        ctx.fillRect(-4, -2.5, 8, 5);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.kind === 'steam' ? q.size * (1 + q.life) : q.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((q) => q.life < q.max);
  }

  /** 지나가는 바람 줄기: 속도감 */
  private drawWind(dt: number, speed: number) {
    const ctx = this.ctx;
    if (Math.random() < speed / 700) {
      this.winds.push({ x: W + 20, y: 60 + Math.random() * 520, len: 30 + Math.random() * 60, v: speed * (2 + Math.random()) });
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const s of this.winds) {
      s.x -= s.v * dt;
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + s.len, s.y);
    }
    ctx.stroke();
    this.winds = this.winds.filter((s) => s.x + s.len > -10);
  }

  private drawPlane(g: Game, dt: number, speed: number) {
    const w = g.world;
    const p = w.plane;
    const ctx = this.ctx;
    // 실제 진행 방향(앞으로 나는 속도 + 위아래 움직임)으로 기수를 들고 숙임
    if (this.lastP && dt > 0) {
      const vx = speed + (p.x - this.lastP.x) / dt;
      const vy = (p.y - this.lastP.y) / dt;
      const target = Math.max(-0.9, Math.min(0.9, Math.atan2(vy, Math.max(40, vx))));
      this.pitch += (target - this.pitch) * Math.min(1, dt * 10);
    }
    this.lastP = { x: p.x, y: p.y };

    // 비행운: 지나온 자리가 세상과 함께 뒤로 흘러감
    for (const t of this.trail) { t.x -= speed * dt; t.life += dt; }
    if (!w.dead) this.trail.push({ x: p.x - 14 * Math.cos(this.pitch), y: p.y - 14 * Math.sin(this.pitch), life: 0 });
    this.trail = this.trail.filter((t) => t.life < 0.9 && t.x > -10);
    if (this.trail.length > 1) {
      for (let i = 1; i < this.trail.length; i++) {
        const a = this.trail[i - 1], b = this.trail[i];
        ctx.strokeStyle = `rgba(255,255,255,${0.35 * (1 - b.life / 0.9)})`;
        ctx.lineWidth = 2.5 * (1 - b.life / 0.9) + 0.5;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    let x = p.x, y = p.y, a = this.pitch, sc = 1;
    let color = mix('#ffffff', '#3a5a9a', Math.min(1, w.wet / 100));
    if (w.dead === 'bolt') color = '#1d1d22';
    if (w.dead === 'crash') {
      const t = g.state === 'dying' ? g.stateT : 0.8;
      y += t * t * 500;
      x += t * 40;
      a = this.pitch + t * 9;
      sc = 1 - t * 0.3;
    }
    if (this.wobble > 0) {
      a += Math.sin(this.wobble * 40) * this.wobble * 0.8;
      this.wobble -= dt;
    }
    // 활공: 공기를 타고 아주 살짝 오르내림 (연출만)
    if (!w.dead) {
      y += Math.sin(this.t * 2.3) * 1.5;
      a += Math.sin(this.t * 2.3 + 1) * 0.04;
    }
    const blink = w.invuln > 0 && Math.floor(this.t * 20) % 2 === 0;
    ctx.globalAlpha = blink ? 0.45 : 1;
    if (this.stageFlash > 0) {
      ctx.fillStyle = `rgba(255,220,120,${this.stageFlash})`;
      ctx.beginPath();
      ctx.arc(x, y, 26, 0, Math.PI * 2);
      ctx.fill();
      this.stageFlash -= dt;
    }
    this.planeShape(x, y, a, color, sc, Math.sin(this.t * 18) * (p.dashT >= 0 ? 0.2 : 0.06));
    ctx.globalAlpha = 1;
    if (this.dryText > 0) {
      ctx.fillStyle = `rgba(255,240,150,${Math.min(1, this.dryText)})`;
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('보송!', p.x, p.y - 30 - (1.2 - this.dryText) * 20);
      this.dryText -= dt;
    }
  }

  /** 옆에서 본 종이비행기 (기수가 오른쪽). flutter = 날개 끝 떨림 */
  private planeShape(x: number, y: number, a: number, color: string, sc: number, flutter: number) {
    const ctx = this.ctx;
    const s = 19 * sc;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(20,30,60,0.55)';
    ctx.lineWidth = 1;
    // 먼 쪽 날개 (살짝 어둡게, 위로 보임)
    ctx.fillStyle = shade(color, 0.78);
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s * 0.95, -s * (0.62 + flutter));
    ctx.lineTo(-s * 0.7, -s * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 몸통 접힌 부분 (아래로 내려온 용골)
    ctx.fillStyle = shade(color, 0.62);
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s * 0.8, s * 0.38);
    ctx.lineTo(-s * 0.55, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 가까운 쪽 날개 (가장 밝게)
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s, -s * (0.36 + flutter * 0.6));
    ctx.lineTo(-s * 0.55, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawDrag() {
    const d = this.drag!;
    const ctx = this.ctx;
    const len = Math.hypot(d.x1 - d.x0, d.y1 - d.y0);
    if (len < 8) return;
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(d.x0, d.y0);
    ctx.lineTo(d.x1, d.y1);
    ctx.stroke();
  }

  // ---------- HUD ----------
  private drawHud(g: Game) {
    const ctx = this.ctx;
    const w = g.world;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillStyle = g.newBest ? '#ffd34d' : '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 6;
    ctx.fillText(w.time.toFixed(1), W / 2, 50);
    ctx.shadowBlur = 0;
    if (!g.newBest && g.prevBest > 0) {
      ctx.font = '13px sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillText(`BEST ${g.prevBest.toFixed(1)}`, W / 2, 70);
    }
    // 젖음 게이지
    const stage = Math.min(3, wetStage(w.cfg, w.wet));
    const gx = 34, gy = 22, gw = 80, gh = 12;
    ctx.fillStyle = '#8cc8ff';
    ctx.beginPath();
    ctx.moveTo(20, gy - 4);
    ctx.quadraticCurveTo(12, gy + 8, 20, gy + 12);
    ctx.quadraticCurveTo(28, gy + 8, 20, gy - 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(ctx, gx, gy, gw, gh, 6);
    ctx.fill();
    let col = WET_COLORS[stage];
    if (stage === 3 && Math.floor(this.t * 6) % 2 === 0) col = '#ff97a0';
    ctx.fillStyle = col;
    roundRect(ctx, gx, gy, (gw * Math.min(100, w.wet)) / 100, gh, 6);
    ctx.fill();
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(`${['보송', '축축', '흠뻑', '한계'][stage]} ${Math.floor(w.wet)}%`, gx, gy + 28);
    // 일시정지 버튼
    const b = UI.pause;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    roundRect(ctx, b.x + 6, b.y + 6, b.w - 12, b.h - 12, 8);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(b.x + 17, b.y + 15, 4, 14);
    ctx.fillRect(b.x + 25, b.y + 15, 4, 14);
  }

  private drawNotices(g: Game) {
    const ctx = this.ctx;
    ctx.textAlign = 'center';
    for (const n of g.notices) {
      const a = n.age < 0.15 ? n.age / 0.15 : Math.max(0, 1 - (n.age - 0.8) / 0.4);
      ctx.globalAlpha = a;
      ctx.font = `bold ${n.size * (1 + Math.max(0, 0.15 - n.age))}px sans-serif`;
      ctx.fillStyle = n.color;
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 10;
      ctx.fillText(n.text, W / 2, 250);
      ctx.shadowBlur = 0;
      if (n.size >= 64) {
        ctx.fillStyle = `rgba(255,240,200,${0.3 * a})`;
        ctx.fillRect(0, 0, W, H);
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- 화면 ----------
  private drawTitle(g: Game) {
    const ctx = this.ctx;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 10;
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText('종이비행기', W / 2, 190);
    ctx.fillText('폭풍', W / 2, 238);
    ctx.shadowBlur = 0;
    const fy = 340 + Math.sin(this.t * 1.6) * 18;
    this.planeShape(W / 2 + Math.sin(this.t * 0.9) * 24, fy, Math.cos(this.t * 1.6) * 0.3, '#ffffff', 1.8, Math.sin(this.t * 18) * 0.08);
    // 스와이프 손가락 안내
    const k = (this.t % 1.6) / 1.6;
    const hx = W / 2 - 50 + k * 100;
    ctx.globalAlpha = k < 0.8 ? 1 : (1 - k) * 5;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 50, 470);
    ctx.lineTo(hx, 470);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(hx, 470, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText('화면을 밀어 바람을 불어 주세요', W / 2, 520);
    if (g.saved.best > 0) {
      ctx.font = '15px sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillText(`최고 기록 ${g.saved.best.toFixed(1)}초`, W / 2, 552);
    }
    this.button(UI.tune, '튜닝', 13, 'rgba(0,0,0,0.25)');
    this.button(UI.sound, g.muted ? '소리 끔' : '소리 켬', 13, 'rgba(0,0,0,0.25)');
  }

  private drawPause() {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(10,15,30,0.6)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText('일시정지', W / 2, 200);
    this.button(UI.resume, '계속', 22, '#ffffff', '#1d2b4a');
    this.button(UI.toTitle, '처음으로', 20, 'rgba(255,255,255,0.2)');
    this.button(UI.pauseTune, '튜닝', 18, 'rgba(255,255,255,0.12)');
  }

  private drawCountdown(g: Game) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(10,15,30,0.3)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.font = 'bold 44px sans-serif';
    ctx.fillStyle = `rgba(255,255,255,${1 - g.stateT * 0.5})`;
    ctx.fillText('준비', W / 2, H / 2);
  }

  private drawOver(g: Game, dt: number) {
    const ctx = this.ctx;
    const w = g.world;
    const a = Math.min(1, g.stateT * 4);
    ctx.fillStyle = `rgba(12,16,32,${0.72 * a})`;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    // 원인
    const bolt = w.dead === 'bolt';
    if (bolt) {
      ctx.fillStyle = 'rgba(80,60,100,0.5)';
      // 맞은 자리 그을린 기둥
    }
    ctx.font = '42px sans-serif';
    ctx.fillText(bolt ? '⚡' : '💧', W / 2, 120);
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = bolt ? '#ffe680' : '#8cc8ff';
    ctx.fillText(bolt ? '번개에 맞았어요' : '너무 젖어서 추락했어요', W / 2, 160);
    if (!bolt) {
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      roundRect(ctx, W / 2 - 60, 172, 120, 10, 5);
      ctx.fill();
      ctx.fillStyle = '#ff4d5e';
      roundRect(ctx, W / 2 - 60, 172, 120, 10, 5);
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 72px sans-serif';
    ctx.fillText(w.time.toFixed(1), W / 2, 285);
    ctx.font = '18px sans-serif';
    ctx.fillText('초 버텼어요', W / 2, 315);
    ctx.font = 'bold 18px sans-serif';
    if (g.newBest) {
      ctx.fillStyle = '#ffd34d';
      const diff = w.time - g.prevBest;
      ctx.fillText(g.prevBest > 0 ? `새 기록! +${diff.toFixed(1)}초` : '첫 기록!', W / 2, 360);
      if (!this.confettiDone) {
        this.confettiDone = true;
        const cols = ['#ffd34d', '#ff7b9c', '#7fd3ff', '#b5f28a', '#ffffff'];
        for (let i = 0; i < 70; i++) {
          this.particles.push({ x: Math.random() * W, y: -10 - Math.random() * 200, vx: (Math.random() - 0.5) * 60, vy: 60 + Math.random() * 80, life: 0, max: 3.5, size: 4, color: cols[i % cols.length], kind: 'confetti', rot: Math.random() * 6 });
        }
      }
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillText(`최고 기록까지 -${(g.saved.best - w.time).toFixed(1)}초`, W / 2, 360);
    }
    // 마일스톤 3칸
    MILESTONES.forEach((m, i) => {
      const x = W / 2 + (i - 1) * 90;
      const got = g.runMilestones.includes(m);
      const first = g.firstMilestones.includes(m);
      const pulse = first ? 1 + Math.sin(this.t * 8) * 0.12 : 1;
      ctx.fillStyle = got ? (first ? '#ffd34d' : '#9fe0a0') : 'rgba(255,255,255,0.15)';
      ctx.beginPath();
      ctx.arc(x, 430, 26 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = got ? '#1d2b4a' : 'rgba(255,255,255,0.5)';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(`${m}초`, x, 436);
    });
    // 종이 조각(게임오버 화면 위에서)
    for (const q of this.particles) {
      if (q.kind !== 'confetti') continue;
      q.life += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.rot = (q.rot ?? 0) + dt * 6;
      ctx.fillStyle = q.color;
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.rot); ctx.fillRect(-4, -2.5, 8, 5); ctx.restore();
    }
    const ready = g.stateT >= 0.5;
    ctx.globalAlpha = a * (ready ? 1 : 0.5);
    this.button(UI.retry, '다시 날리기', 26, '#ffffff', '#1d2b4a');
    ctx.globalAlpha = 1;
  }

  resetOver() {
    this.confettiDone = false;
    this.particles = this.particles.filter((q) => q.kind !== 'confetti');
  }

  private button(r: Rect, text: string, size: number, bg: string, fg = '#ffffff') {
    const ctx = this.ctx;
    ctx.fillStyle = bg;
    roundRect(ctx, r.x, r.y, r.w, r.h, Math.min(16, r.h / 2));
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.font = `bold ${size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, r.x + r.w / 2, r.y + r.h / 2 + 1);
    ctx.textBaseline = 'alphabetic';
  }

  // ---------- 디버그 ----------
  private drawDebugWorld(g: Game) {
    const ctx = this.ctx;
    const w = g.world;
    if (w.cfg.debug.showSafePath && w.safePath.length && w.bolts.length) {
      ctx.strokeStyle = 'rgba(80,255,140,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      w.safePath.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (w.cfg.debug.showHitboxes) {
      ctx.strokeStyle = '#ff3b6b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(w.plane.x, w.plane.y, w.cfg.plane.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,0,0.7)';
      for (const d of w.drops) {
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  private drawDebugText(g: Game) {
    const ctx = this.ctx;
    const w = g.world;
    const s = w.safety;
    const lines = [
      `실제 ${w.time.toFixed(1)}s  강도 ${w.iclock.toFixed(1)}s${w.iclockFrozen ? ' (멈춤)' : ''}`,
      `대시 ${w.cfg.plane.dashMode}  햇살 ${w.cfg.sun.endMode}  비 ${w.cfg.sun.rainInside === 'evaporate' ? '증발' : '충돌'}`,
      `번개검사 ${s.checks} 실패 ${s.fails} 대체 ${s.fallbacks} 건너뜀 ${s.skips} (${s.lastMs.toFixed(1)}ms)`,
      `시드 ${w.seed}  대시수 ${w.stats.dashes}  햇살회복 ${w.stats.sunRecovered.toFixed(0)}%`,
    ];
    ctx.font = '10px monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, H - 14 * lines.length - 8, W, 14 * lines.length + 8);
    ctx.fillStyle = '#b8ffcf';
    lines.forEach((l, i) => ctx.fillText(l, 6, H - 14 * (lines.length - i) + 4));
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (w <= 0) return;
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hexRgb(h: string): number[] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixRgb(a: number[] | string, b: number[], t: number): string {
  if (typeof a === 'string') a = a.split(',').map(Number);
  t = Math.max(0, Math.min(1, t));
  return a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',');
}
function mixRgb3(a: number[], b: number[], t: number): number[] {
  t = Math.max(0, Math.min(1, t));
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}
function shade(c: string, k: number): string {
  const m = c.match(/\d+/g);
  const rgb = c.startsWith('#') ? hexRgb(c) : m ? m.slice(0, 3).map(Number) : [255, 255, 255];
  return `rgb(${rgb.map((v) => Math.round(v * k)).join(',')})`;
}
function mix(a: string, b: string, t: number): string {
  return `rgb(${mixRgb(hexRgb(a), hexRgb(b), t)})`;
}
