// Efeitos sonoros sintetizados com Web Audio: nada de arquivos, tudo soa como
// papel, tinta, carimbo e máquina de impressão.

let ctx = null;
let master = null;
let noiseBuf = null;
let muted = localStorage.getItem('rabisco:mudo') === '1';
const VOLUME = 0.55;

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : VOLUME;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** O navegador só libera áudio depois de um gesto do usuário. */
export function unlock() { ac(); }

export function isMuted() { return muted; }
export function setMuted(m) {
  muted = m;
  localStorage.setItem('rabisco:mudo', m ? '1' : '');
  if (master) master.gain.setTargetAtTime(m ? 0 : VOLUME, ctx.currentTime, 0.02);
}

function ready() {
  if (muted) return null;
  const c = ac();
  return c && c.state === 'running' ? c : null;
}

function tone({ freq, to, type = 'sine', dur = 0.15, vol = 0.3, attack = 0.005, delay = 0 }) {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise({ dur = 0.2, vol = 0.3, type = 'bandpass', freq = 1000, to, q = 1, attack = 0.005, delay = 0 }) {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + delay;
  const s = c.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  const f = c.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(master);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.02);
}

export const sfx = {
  // interface
  click: () => { noise({ dur: 0.035, vol: 0.25, freq: 2500, q: 2 }); tone({ freq: 420, dur: 0.04, vol: 0.06, type: 'triangle' }); },
  blip: () => tone({ freq: 1200, to: 1500, dur: 0.06, vol: 0.08, type: 'triangle' }),
  entra: () => { tone({ freq: 523, dur: 0.1, vol: 0.12, type: 'triangle' }); tone({ freq: 784, dur: 0.16, vol: 0.12, type: 'triangle', delay: 0.08 }); },
  sai: () => { tone({ freq: 523, dur: 0.1, vol: 0.1, type: 'triangle' }); tone({ freq: 330, dur: 0.18, vol: 0.1, type: 'triangle', delay: 0.08 }); },
  erro: () => { tone({ freq: 196, dur: 0.12, vol: 0.08, type: 'square' }); tone({ freq: 165, dur: 0.18, vol: 0.08, type: 'square', delay: 0.1 }); },
  aviso: () => tone({ freq: 880, to: 990, dur: 0.12, vol: 0.07, type: 'triangle' }),

  // roleta e carimbo
  tic: (k = 1) => { noise({ dur: 0.025, vol: 0.3 * k, freq: 3200, q: 3 }); tone({ freq: 1600, dur: 0.02, vol: 0.05 * k }); },
  carimbo: () => {
    noise({ dur: 0.14, vol: 0.7, type: 'lowpass', freq: 500, q: 0.7 });
    tone({ freq: 110, to: 55, dur: 0.16, vol: 0.5, type: 'sine' });
    noise({ dur: 0.05, vol: 0.2, freq: 2200, q: 1.5, delay: 0.01 });
  },

  // impressão riso: cada tinta é uma batida do cilindro
  imprime: (i = 0) => {
    tone({ freq: [140, 120, 100][i % 3], to: 60, dur: 0.14, vol: 0.35 });
    noise({ dur: 0.18, vol: 0.28, freq: [1400, 1100, 900][i % 3], q: 1.2 });
    noise({ dur: 0.08, vol: 0.12, type: 'highpass', freq: 5000, delay: 0.05 });
  },
  desbota: () => noise({ dur: 0.6, vol: 0.18, type: 'bandpass', freq: 3000, to: 300, q: 0.8, attack: 0.05 }),

  // contagem regressiva
  bipe: (alto = false) => tone({ freq: alto ? 1046 : 784, dur: alto ? 0.14 : 0.08, vol: alto ? 0.14 : 0.08, type: 'square' }),
  valendo: () => {
    [523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, dur: 0.14, vol: 0.12, type: 'triangle', delay: i * 0.07 }));
  },
  acabou: () => { tone({ freq: 784, dur: 0.12, vol: 0.12, type: 'square' }); tone({ freq: 523, dur: 0.3, vol: 0.12, type: 'square', delay: 0.12 }); },

  // revelação e votação
  cortina: () => noise({ dur: 0.7, vol: 0.25, type: 'bandpass', freq: 400, to: 2600, q: 0.6, attack: 0.08 }),
  tada: () => {
    [392, 523, 659].forEach((f, i) => tone({ freq: f, dur: 0.12, vol: 0.1, type: 'triangle', delay: i * 0.06 }));
    tone({ freq: 784, dur: 0.5, vol: 0.13, type: 'triangle', delay: 0.2 });
  },
  voto: () => { tone({ freq: 880, dur: 0.06, vol: 0.1, type: 'triangle' }); tone({ freq: 1320, dur: 0.12, vol: 0.1, type: 'triangle', delay: 0.05 }); },
  fanfarra: () => {
    const notas = [523, 523, 659, 784, 659, 784, 1046];
    const tempos = [0, 0.12, 0.24, 0.36, 0.56, 0.68, 0.84];
    notas.forEach((f, i) => tone({ freq: f, dur: i === notas.length - 1 ? 0.6 : 0.14, vol: 0.12, type: 'triangle', delay: tempos[i] }));
  },
  pagina: () => {
    noise({ dur: 0.22, vol: 0.25, freq: 1200, to: 3500, q: 0.7, attack: 0.03 });
    noise({ dur: 0.06, vol: 0.15, type: 'highpass', freq: 4000, delay: 0.18 });
  },

  // ferramentas
  balde: () => {
    noise({ dur: 0.35, vol: 0.35, type: 'lowpass', freq: 1200, to: 250, q: 1 });
    [0.05, 0.12, 0.2].forEach((d, i) => tone({ freq: 500 + i * 180, to: 900 + i * 200, dur: 0.06, vol: 0.06, delay: d }));
  },
  conta: () => tone({ freq: 1500, to: 900, dur: 0.1, vol: 0.08 }),
  desfaz: () => { noise({ dur: 0.12, vol: 0.18, freq: 2500, to: 800, q: 1 }); tone({ freq: 660, to: 440, dur: 0.1, vol: 0.06, type: 'triangle' }); },
  amassa: () => {
    for (let i = 0; i < 7; i++) noise({ dur: 0.07, vol: 0.25, freq: 800 + Math.random() * 2500, q: 2, delay: i * 0.05 + Math.random() * 0.03 });
  },
};

// Som contínuo do traço: o volume acompanha a velocidade do ponteiro.
const SCRATCH = {
  pincel: { type: 'bandpass', freq: 900, q: 0.6, vol: 0.12 },
  aquarela: { type: 'lowpass', freq: 700, q: 0.5, vol: 0.1 },
  lapis: { type: 'bandpass', freq: 3800, q: 1.6, vol: 0.22 },
  giz: { type: 'bandpass', freq: 2400, q: 1.1, vol: 0.26 },
  carvao: { type: 'bandpass', freq: 1700, q: 0.9, vol: 0.24 },
  spray: { type: 'highpass', freq: 5500, q: 0.5, vol: 0.14 },
  marcatexto: { type: 'bandpass', freq: 1300, q: 1.2, vol: 0.14 },
  borracha: { type: 'bandpass', freq: 450, q: 1.3, vol: 0.26 },
};

let scratch = null;
export function scratchStart(kind) {
  scratchStop();
  const c = ready();
  if (!c) return;
  const p = SCRATCH[kind] || SCRATCH.pincel;
  const s = c.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  const f = c.createBiquadFilter();
  f.type = p.type;
  f.frequency.value = p.freq;
  f.Q.value = p.q;
  const g = c.createGain();
  g.gain.value = 0.0001;
  s.connect(f).connect(g).connect(master);
  s.start(0, Math.random() * 0.8);
  scratch = { s, f, g, p, last: 0 };
  if (kind === 'spray') g.gain.setTargetAtTime(p.vol * 0.6, c.currentTime, 0.02);
}
export function scratchMove(speed) {
  if (!scratch) return;
  const now = ctx.currentTime;
  const k = Math.min(1, speed / 25);
  const base = scratch.p.type === 'highpass' ? 0.6 : 0;
  scratch.g.gain.setTargetAtTime(Math.max(0.0001, scratch.p.vol * Math.max(base, k)), now, 0.03);
  scratch.f.frequency.setTargetAtTime(scratch.p.freq * (0.85 + k * 0.4), now, 0.05);
  clearTimeout(scratch.idle);
  scratch.idle = setTimeout(() => scratch && !base && scratch.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05), 80);
}
export function scratchStop() {
  if (!scratch) return;
  const { s, g, idle } = scratch;
  clearTimeout(idle);
  scratch = null;
  g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.03);
  s.stop(ctx.currentTime + 0.15);
}
