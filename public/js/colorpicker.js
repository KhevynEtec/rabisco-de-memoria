// Seletor de cor completo: roda de matiz + quadrado de saturação/brilho, RGB, HEX, HSL e alfa.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}
export function hexToRgb(hex) {
  let h = String(hex).replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function hsvToRgb(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}
export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s * 100, l * 100];
}
export function hslToRgb(h, s, l) {
  s /= 100; l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return [f(0), f(8), f(4)];
}

export class ColorPicker {
  constructor(root, onChange) {
    this.onChange = onChange;
    this.h = 0; this.s = 1; this.v = 1; this.a = 1;
    root.innerHTML = `
      <div class="cp">
        <canvas width="440" height="440" aria-label="Roda de matiz e quadrado de saturação e brilho"></canvas>
        <div class="cp-campos">
          <div class="cp-previa xadrez"><div></div></div>
          <label>R<input data-k="r" type="number" min="0" max="255"></label>
          <label>G<input data-k="g" type="number" min="0" max="255"></label>
          <label>B<input data-k="b" type="number" min="0" max="255"></label>
          <label class="largo">HEX<input data-k="hex" maxlength="7" spellcheck="false"></label>
          <label>H<input data-k="hh" type="number" min="0" max="360"></label>
          <label>S<input data-k="ss" type="number" min="0" max="100"></label>
          <label>L<input data-k="ll" type="number" min="0" max="100"></label>
          <label class="largo">Opacidade (alfa) <input data-k="a" type="range" min="0" max="100"></label>
        </div>
      </div>`;
    this.canvas = root.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.inputs = Object.fromEntries([...root.querySelectorAll('input')].map((i) => [i.dataset.k, i]));
    this.preview = root.querySelector('.cp-previa div');
    this.drag = null;

    this.canvas.addEventListener('pointerdown', (e) => {
      const { x, y } = this.local(e);
      const d = Math.hypot(x - 220, y - 220);
      this.drag = d > 176 && d < 220 ? 'ring' : 'square';
      this.canvas.setPointerCapture(e.pointerId);
      this.pick(x, y);
    });
    this.canvas.addEventListener('pointermove', (e) => { if (this.drag) this.pick(...Object.values(this.local(e))); });
    this.canvas.addEventListener('pointerup', () => { this.drag = null; });

    for (const [k, input] of Object.entries(this.inputs)) {
      input.addEventListener(k === 'hex' ? 'change' : 'input', () => this.fromInput(k));
    }
  }

  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 440, y: ((e.clientY - r.top) / r.height) * 440 };
  }

  pick(x, y) {
    if (this.drag === 'ring') {
      this.h = (Math.atan2(y - 220, x - 220) * 180) / Math.PI;
      if (this.h < 0) this.h += 360;
    } else {
      const half = 116;
      this.s = clamp((x - (220 - half)) / (half * 2), 0, 1);
      this.v = clamp(1 - (y - (220 - half)) / (half * 2), 0, 1);
    }
    this.update(true);
  }

  set(hex, alpha = 1) {
    const rgb = hexToRgb(hex) || [0, 0, 0];
    const [h, s, v] = rgbToHsv(...rgb);
    if (s > 0 && v > 0) this.h = h;
    this.s = s; this.v = v; this.a = alpha;
    this.update(false);
  }

  fromInput(k) {
    const I = this.inputs;
    let rgb;
    if (k === 'hex') {
      rgb = hexToRgb(I.hex.value);
      if (!rgb) return this.update(false);
    } else if (k === 'r' || k === 'g' || k === 'b') {
      rgb = [I.r, I.g, I.b].map((i) => clamp(Number(i.value) || 0, 0, 255));
    } else if (k === 'hh' || k === 'ss' || k === 'll') {
      rgb = hslToRgb(clamp(+I.hh.value || 0, 0, 360), clamp(+I.ss.value || 0, 0, 100), clamp(+I.ll.value || 0, 0, 100));
    } else if (k === 'a') {
      this.a = clamp(Number(I.a.value) / 100, 0, 1);
      return this.update(true, k);
    }
    const [h, s, v] = rgbToHsv(...rgb);
    if (s > 0 && v > 0) this.h = h;
    this.s = s; this.v = v;
    this.update(true, k);
  }

  get hex() {
    return rgbToHex(...hsvToRgb(this.h, this.s, this.v));
  }

  update(emit, skip) {
    const rgb = hsvToRgb(this.h, this.s, this.v).map(Math.round);
    const [hh, ss, ll] = rgbToHsl(...rgb).map(Math.round);
    const I = this.inputs;
    const vals = { r: rgb[0], g: rgb[1], b: rgb[2], hex: rgbToHex(...rgb), hh, ss, ll, a: Math.round(this.a * 100) };
    for (const [k, v] of Object.entries(vals)) if (k !== skip) I[k].value = v;
    this.preview.style.background = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${this.a})`;
    this.draw();
    if (emit) this.onChange(this.hex, this.a);
  }

  draw() {
    const c = this.ctx;
    c.clearRect(0, 0, 440, 440);
    // anel de matiz
    for (let a = 0; a < 360; a += 1) {
      c.beginPath();
      c.strokeStyle = `hsl(${a},100%,50%)`;
      c.lineWidth = 40;
      c.arc(220, 220, 198, ((a - 0.6) * Math.PI) / 180, ((a + 0.6) * Math.PI) / 180);
      c.stroke();
    }
    // quadrado S/V
    const half = 116, x0 = 220 - half, y0 = 220 - half, s = half * 2;
    c.fillStyle = `hsl(${this.h},100%,50%)`;
    c.fillRect(x0, y0, s, s);
    let g = c.createLinearGradient(x0, 0, x0 + s, 0);
    g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(x0, y0, s, s);
    g = c.createLinearGradient(0, y0, 0, y0 + s);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000');
    c.fillStyle = g; c.fillRect(x0, y0, s, s);
    c.lineWidth = 3; c.strokeStyle = '#000'; c.strokeRect(x0, y0, s, s);
    // marcadores
    const ha = (this.h * Math.PI) / 180;
    c.lineWidth = 4;
    c.strokeStyle = '#000';
    c.beginPath(); c.arc(220 + Math.cos(ha) * 198, 220 + Math.sin(ha) * 198, 14, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke();
    const mx = x0 + this.s * s, my = y0 + (1 - this.v) * s;
    c.beginPath(); c.arc(mx, my, 10, 0, Math.PI * 2);
    c.lineWidth = 4; c.strokeStyle = '#000'; c.stroke();
    c.lineWidth = 2; c.strokeStyle = '#fff'; c.stroke();
  }
}
