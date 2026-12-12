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
  clouds = Array.from({ length: 6 }, (_, i) => ({ x: (i * 83) % W, y: 20 + (i * 37) % 70, r: 40 + (i * 17) % 30, s: 4 + (i % 3) * 3 }));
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
        case 'dash':
          sfx.dash();
          for (let i = 0; i < 8; i++) {
            const a = e.angle + Math.PI + (Math.random() - 0.5) * 0.9;
            const v = 80 + Math.random() * 140;
            this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.35, size: 2, color: 'rgba(230,245,255,0.9)', kind: 'streak' });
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
    void world;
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

    this.drawSky(w, dt);
    const playing = g.state !== 'title';
    if (playing) {
      this.drawSun(w);
      this.drawBolts(w, false);
      this.drawRain(w);
      this.drawGust(w);
      this.updateParticles(w, dt, g);
      this.drawPlane(g, dt);
      this.drawBolts(w, true);
      if (this.debug) this.drawDebugWorld(g);
    } else {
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

  // ---------- 배경 ----------
  private drawSky(w: World, dt: number) {
    const ctx = this.ctx;
    const dark = Math.min(1, w.time / 180);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, mix('#4d6a99', '#232b45', dark));
    g.addColorStop(1, mix('#a9c3e0', '#55658a', dark));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // 번개 전조 때 구름 번쩍임
    const tele = w.bolts.some((b) => w.boltPhase(b) === 'tele');
    for (const c of this.clouds) {
      c.x += c.s * dt;
      if (c.x - c.r > W) c.x = -c.r;
      const flick = tele && Math.sin(this.t * 40 + c.y) > 0.6 ? 0.25 : 0;
      ctx.fillStyle = `rgba(${mixRgb([70, 80, 110], [200, 210, 240], flick * 3)},0.55)`;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, c.r * 1.4, c.r * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawSun(w: World) {
    const sun = w.sun;
    if (!sun) return;
    const ctx = this.ctx;
    const c = w.cfg.sun;
    if (sun.age < c.warn) {
      // 예고: 구름이 밝아짐
      const a = sun.age / c.warn;
      const g = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, c.r0 * 1.4);
      g.addColorStop(0, `rgba(255,240,180,${0.35 * a + 0.1 * Math.sin(this.t * 10)})`);
      g.addColorStop(1, 'rgba(255,240,180,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, c.r0 * 1.4, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const r = w.sunRadius(sun);
    if (r <= 0) return;
    // 위로 뻗는 햇살 기둥
    const beam = ctx.createLinearGradient(sun.x, 0, sun.x, sun.y);
    beam.addColorStop(0, 'rgba(255,230,150,0.0)');
    beam.addColorStop(1, 'rgba(255,230,150,0.18)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(sun.x - r * 0.6, 0);
    ctx.lineTo(sun.x + r * 0.6, 0);
    ctx.lineTo(sun.x + r, sun.y);
    ctx.lineTo(sun.x - r, sun.y);
    ctx.fill();
    // 테두리 위험 띠
    if (!sun.first) {
      ctx.strokeStyle = 'rgba(120,160,220,0.25)';
      ctx.lineWidth = c.ring;
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, r + c.ring / 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    const g = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, r);
    g.addColorStop(0, 'rgba(255,245,200,0.95)');
    g.addColorStop(0.7, 'rgba(255,214,110,0.75)');
    g.addColorStop(1, 'rgba(255,190,80,0.35)');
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
    for (const b of w.bolts) {
      const ph = w.boltPhase(b);
      if (!front && ph === 'tele') {
        const k = b.age / b.strikeAt;
        const blink = 0.5 + 0.5 * Math.sin(this.t * (12 + k * 30));
        ctx.fillStyle = `rgba(255,245,150,${0.12 + 0.22 * blink * (0.5 + k)})`;
        ctx.fillRect(b.x - bw / 2, 0, bw, H);
        ctx.strokeStyle = `rgba(255,235,90,${0.6 + 0.4 * blink})`;
        ctx.setLineDash([12, 6]);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(b.x - bw / 2, 0); ctx.lineTo(b.x - bw / 2, H);
        ctx.moveTo(b.x + bw / 2, 0); ctx.lineTo(b.x + bw / 2, H);
        ctx.stroke();
        ctx.setLineDash([]);
        // 남은 시간 바
        ctx.fillStyle = 'rgba(255,240,120,0.9)';
        ctx.fillRect(b.x - bw / 2, 0, bw * (1 - k), 4);
      }
      if (!front && ph === 'scorch') {
        const a = 1 - (b.age - b.strikeAt) / (w.cfg.bolt.strikeTime + w.cfg.bolt.scorchTime);
        ctx.fillStyle = `rgba(60,40,80,${0.35 * a})`;
        ctx.fillRect(b.x - bw / 2, 0, bw, H);
      }
      if (front && ph === 'strike') {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(b.x - bw / 2, 0, bw, H);
        ctx.strokeStyle = '#fffbe0';
        ctx.lineWidth = 5;
        ctx.beginPath();
        let x = b.x;
        ctx.moveTo(x, 0);
        for (let y = 0; y < H; y += 40) {
          x = b.x + Math.sin(y * 0.13 + b.age * 50) * bw * 0.3;
          ctx.lineTo(x, y + 40);
        }
        ctx.stroke();
      }
    }
  }

  private drawRain(w: World) {
    const ctx = this.ctx;
    const tilt = w.gustVx() * w.cfg.gust.rainTilt;
    ctx.strokeStyle = 'rgba(200,225,255,0.85)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const d of w.drops) {
      const len = d.vy * 0.045;
      ctx.moveTo(d.x - (tilt / d.vy) * len, d.y - len);
      ctx.lineTo(d.x, d.y);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(220,240,255,0.95)';
    for (const d of w.drops) {
      ctx.beginPath();
      ctx.arc(d.x, d.y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawGust(w: World) {
    const g = w.gust;
    if (!g) return;
    const ctx = this.ctx;
    const warn = w.cfg.gust.warn;
    const fromX = g.dir > 0 ? 0 : W;
    if (g.age < warn) {
      // 예고: 바람이 오는 쪽 가장자리에 줄무늬 + 화살표
      const a = 0.4 + 0.4 * Math.sin(this.t * 14);
      ctx.fillStyle = `rgba(220,240,255,${a * 0.5})`;
      for (let i = 0; i < 7; i++) {
        const y = 120 + i * 60 + ((this.t * 80) % 60);
        const len = 20 + (g.age / warn) * 40;
        ctx.fillRect(g.dir > 0 ? 0 : W - len, y, len, 3);
      }
      ctx.fillStyle = `rgba(255,255,255,${a + 0.2})`;
      ctx.beginPath();
      const ax = g.dir > 0 ? 26 : W - 26;
      ctx.moveTo(ax + g.dir * 16, H / 2);
      ctx.lineTo(ax - g.dir * 10, H / 2 - 14);
      ctx.lineTo(ax - g.dir * 10, H / 2 + 14);
      ctx.fill();
      return;
    }
    const f = Math.abs(w.gustVx()) / w.cfg.gust.force;
    if (Math.random() < f * 0.8) {
      this.particles.push({ x: fromX, y: Math.random() * H, vx: g.dir * (500 + Math.random() * 200), vy: 0, life: 0, max: 0.9, size: 1.5, color: 'rgba(235,245,255,0.5)', kind: 'streak' });
    }
  }

  private updateParticles(w: World, dt: number, g: Game) {
    const ctx = this.ctx;
    const p = w.plane;
    const stage = Math.min(3, wetStage(w.cfg, w.wet));
    // 물방울 떨어짐
    if (g.state === 'play' && Math.random() < [0, 0.08, 0.2, 0.4][stage]) {
      this.particles.push({ x: p.x + (Math.random() - 0.5) * 16, y: p.y + 4, vx: 0, vy: 60, life: 0, max: 0.6, size: 2, color: '#8cc8ff', kind: 'dot' });
    }
    // 햇살 안 김
    if (g.state === 'play' && w.wasInSun && w.wet > 0 && Math.random() < 0.5) {
      this.particles.push({ x: p.x + (Math.random() - 0.5) * 18, y: p.y - 4, vx: (Math.random() - 0.5) * 20, vy: -40, life: 0, max: 0.8, size: 5, color: 'rgba(255,255,255,0.5)', kind: 'steam' });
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

  private drawPlane(g: Game, dt: number) {
    const w = g.world;
    const p = w.plane;
    const ctx = this.ctx;
    // 대시 잔상
    if (p.dashT >= 0 && p.dashT < 0.15) this.ghosts.push({ x: p.x, y: p.y, a: p.heading, life: 0 });
    for (const gh of this.ghosts) {
      gh.life += dt;
      ctx.globalAlpha = Math.max(0, 0.35 * (1 - gh.life / 0.25));
      this.planeShape(gh.x, gh.y, gh.a, '#dff1ff', 1);
    }
    ctx.globalAlpha = 1;
    this.ghosts = this.ghosts.filter((gh) => gh.life < 0.25);

    let x = p.x, y = p.y, a = p.heading, sc = 1;
    let color = mix('#ffffff', '#3a5a9a', Math.min(1, w.wet / 100));
    if (w.dead === 'bolt') color = '#1d1d22';
    if (w.dead === 'crash') {
      const t = g.state === 'dying' ? g.stateT : 0.8;
      y += t * t * 500;
      a += t * 14;
      sc = 1 - t * 0.3;
    }
    if (this.wobble > 0) {
      a += Math.sin(this.wobble * 40) * this.wobble * 0.8;
      this.wobble -= dt;
    }
    if (!w.dead) y += Math.sin(this.t * 3) * 1.2; // 살짝 떠 있음(연출만)
    const blink = w.invuln > 0 && Math.floor(this.t * 20) % 2 === 0;
    ctx.globalAlpha = blink ? 0.45 : 1;
    if (this.stageFlash > 0) {
      ctx.fillStyle = `rgba(255,220,120,${this.stageFlash})`;
      ctx.beginPath();
      ctx.arc(x, y, 26, 0, Math.PI * 2);
      ctx.fill();
      this.stageFlash -= dt;
    }
    this.planeShape(x, y, a, color, sc);
    ctx.globalAlpha = 1;
    if (this.dryText > 0) {
      ctx.fillStyle = `rgba(255,240,150,${Math.min(1, this.dryText)})`;
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('보송!', p.x, p.y - 30 - (1.2 - this.dryText) * 20);
      this.dryText -= dt;
    }
  }

  private planeShape(x: number, y: number, a: number, color: string, sc: number) {
    const ctx = this.ctx;
    const s = 16 * sc; // 표시 크기 32px
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(20,30,60,0.6)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s, -s * 0.8);
    ctx.lineTo(-s * 0.55, 0);
    ctx.lineTo(-s, s * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s * 0.55, 0);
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
    const fy = 330 + Math.sin(this.t * 2) * 10;
    this.planeShape(W / 2 + Math.sin(this.t * 1.3) * 20, fy, -Math.PI / 2 + Math.sin(this.t * 1.3) * 0.3, '#ffffff', 1.6);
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
    ctx.fillText('화면을 밀어서 날리기', W / 2, 520);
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
function mixRgb(a: number[], b: number[], t: number): string {
  t = Math.max(0, Math.min(1, t));
  return a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',');
}
function mix(a: string, b: string, t: number): string {
  return `rgb(${mixRgb(hexRgb(a), hexRgb(b), t)})`;
}
