// 효과음: 파일 없이 WebAudio로 합성. 첫 터치 후에만 재생된다.
let ctx: AudioContext | null = null;
let muted = false;

export function unlockAudio() {
  if (!ctx) {
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AC();
    } catch {
      ctx = null;
    }
  }
  if (ctx && ctx.state === 'suspended') void ctx.resume();
}

export function setMuted(m: boolean) {
  muted = m;
}
export function isMuted() {
  return muted;
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, vol: number, lowpass: number, delay = 0) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = lowpass;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t);
}

export const sfx = {
  dash: () => noise(0.12, 0.25, 2400),
  hit: () => tone(900, 0.08, 'sine', 0.2, 500),
  rumble: () => noise(0.7, 0.35, 180),
  strike: () => {
    noise(0.5, 0.6, 6000);
    tone(80, 0.4, 'sawtooth', 0.15, 40);
  },
  sunEnter: () => tone(660, 0.18, 'triangle', 0.18, 990),
  dry: () => {
    tone(880, 0.12, 'triangle', 0.18);
    tone(1320, 0.2, 'triangle', 0.16, undefined, 0.1);
  },
  best: () => {
    tone(784, 0.12, 'square', 0.08);
    tone(1046, 0.2, 'square', 0.08, undefined, 0.1);
  },
  milestone: () => tone(1046, 0.25, 'triangle', 0.15),
  crash: () => tone(400, 0.8, 'sine', 0.25, 90),
  gust: () => noise(0.9, 0.12, 900),
};
