// Pincéis por carimbo (stamp) repetido ao longo do traço. Tudo é determinístico a partir
// do id do traço, para o mesmo traço sair igual em todos os navegadores da sala.

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export const SHAPE_INFO = {
  redonda: { nome: 'Redonda', spacing: 0.1 },
  quadrada: { nome: 'Quadrada', spacing: 0.1 },
  chata: { nome: 'Chata (caligráfica)', spacing: 0.06 },
  aquarela: { nome: 'Aquarela', spacing: 0.2 },
  giz: { nome: 'Giz', spacing: 0.18 },
  carvao: { nome: 'Carvão', spacing: 0.14 },
  spray: { nome: 'Spray', spacing: 0.22 },
  marcatexto: { nome: 'Marca-texto', spacing: 0.06 },
  pontilhado: { nome: 'Pontilhado', spacing: 1.25 },
};

export function compositeFor(meta) {
  if (meta.tool === 'borracha') return 'destination-out';
  if (meta.shape === 'marcatexto' && meta.tool === 'pincel') return 'multiply';
  return 'source-over';
}

const spriteCache = new Map();
function softSprite(color, hard) {
  const key = color + '|' + Math.round(hard * 20);
  let c = spriteCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, Math.max(0, hard * 63), 64, 64, 64);
  grad.addColorStop(0, color);
  grad.addColorStop(1, color + '00');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  if (spriteCache.size > 64) spriteCache.clear();
  spriteCache.set(key, c);
  return c;
}

export class StrokeRenderer {
  /**
   * @param ctx contexto do canvas do traço (coordenadas locais da faixa)
   * @param meta { tool, shape, color, alpha, size, hard }
   * @param sid id do traço (semente do aleatório)
   * @param ox, oy deslocamento da área do jogador no canvas inteiro
   */
  constructor(ctx, meta, sid, ox, oy = 0) {
    this.ctx = ctx;
    this.m = meta;
    this.rand = rng(hash(sid));
    this.ox = ox;
    this.oy = oy;
    this.last = null;
    this.rem = 0;
    this.angle = 0;
    this.color = meta.tool === 'borracha' ? '#000000' : meta.color;
    this.shape = meta.tool === 'lapis' ? 'lapis' : meta.shape;
  }

  add(pts) {
    for (const p of pts) {
      const x = p[0] - this.ox;
      const y = p[1] - this.oy;
      const pr = p[2] ?? 1;
      if (!this.last) {
        this.last = [x, y, pr];
        this.dab(x, y, pr);
        continue;
      }
      const [lx, ly, lp] = this.last;
      const dx = x - lx;
      const dy = y - ly;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.05) continue;
      this.angle = Math.atan2(dy, dx);
      if (this.shape === 'lapis') {
        this.pencil(lx, ly, x, y, pr);
        this.last = [x, y, pr];
        continue;
      }
      let t = this.rem;
      while (t <= dist) {
        const f = t / dist;
        const pp = lp + (pr - lp) * f;
        this.dab(lx + dx * f, ly + dy * f, pp);
        t += this.spacing(pp);
      }
      this.rem = t - dist;
      this.last = [x, y, pr];
    }
  }

  radius(p) {
    return Math.max(0.5, (this.m.size / 2) * (0.25 + 0.75 * p));
  }

  spacing(p) {
    return Math.max(0.8, this.radius(p) * 2 * SHAPE_INFO[this.shape].spacing);
  }

  pencil(x0, y0, x1, y1, p) {
    const c = this.ctx;
    c.save();
    c.strokeStyle = this.color;
    c.lineWidth = Math.max(1, this.m.size * (0.6 + 0.4 * p));
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
    c.restore();
  }

  dab(x, y, p) {
    const c = this.ctx;
    const R = this.rand;
    const r = this.radius(p);
    const pa = 0.3 + 0.7 * p; // pressão também controla a opacidade
    c.save();
    c.fillStyle = this.color;
    c.strokeStyle = this.color;
    c.globalAlpha = pa;
    switch (this.shape) {
      case 'lapis': {
        c.globalAlpha = 1;
        const s = Math.max(1, this.m.size * (0.6 + 0.4 * p));
        c.beginPath();
        c.arc(x, y, s / 2, 0, Math.PI * 2);
        c.fill();
        break;
      }
      case 'redonda': {
        const hard = this.m.hard ?? 1;
        if (hard >= 0.97) {
          c.beginPath();
          c.arc(x, y, r, 0, Math.PI * 2);
          c.fill();
        } else {
          c.drawImage(softSprite(this.color, hard), x - r, y - r, r * 2, r * 2);
        }
        break;
      }
      case 'quadrada':
        c.fillRect(x - r, y - r, r * 2, r * 2);
        break;
      case 'chata':
        c.beginPath();
        c.ellipse(x, y, r, Math.max(0.6, r * 0.22), -Math.PI / 4, 0, Math.PI * 2);
        c.fill();
        break;
      case 'aquarela': {
        c.globalAlpha = pa * (0.08 + R() * 0.07);
        const rr = r * (0.85 + R() * 0.3);
        const jx = (R() - 0.5) * r * 0.25;
        const jy = (R() - 0.5) * r * 0.25;
        c.drawImage(softSprite(this.color, 0.55), x + jx - rr, y + jy - rr, rr * 2, rr * 2);
        break;
      }
      case 'giz': {
        const n = Math.min(140, Math.ceil(r * r * 0.35) + 3);
        for (let i = 0; i < n; i++) {
          const a = R() * Math.PI * 2;
          const d = Math.sqrt(R()) * r;
          c.globalAlpha = pa * (0.45 + R() * 0.55);
          const s = 1 + R() * 1.4;
          c.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, s, s);
        }
        break;
      }
      case 'carvao': {
        c.lineCap = 'round';
        for (let i = 0; i < 4; i++) {
          const a = R() * Math.PI * 2;
          const d = Math.sqrt(R()) * r;
          const sx = x + Math.cos(a) * d;
          const sy = y + Math.sin(a) * d;
          const ang = this.angle + (R() - 0.5) * 0.6;
          const len = r * (0.4 + R() * 0.7);
          c.globalAlpha = pa * (0.22 + R() * 0.4);
          c.lineWidth = 0.8 + R() * Math.max(1, r * 0.18);
          c.beginPath();
          c.moveTo(sx, sy);
          c.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
          c.stroke();
        }
        const n = Math.min(40, Math.ceil(r * 0.8));
        for (let i = 0; i < n; i++) {
          const a = R() * Math.PI * 2;
          const d = Math.sqrt(R()) * r;
          c.globalAlpha = pa * R() * 0.5;
          c.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, 1, 1);
        }
        break;
      }
      case 'spray': {
        const n = Math.min(90, Math.ceil(r * 0.9) + 4);
        const s = r > 30 ? 1.6 : 1;
        for (let i = 0; i < n; i++) {
          // distribuição aproximadamente gaussiana: mais denso no centro
          const g = (R() + R() + R()) / 3;
          const d = Math.abs(g - 0.5) * 2 * r;
          const a = R() * Math.PI * 2;
          c.globalAlpha = pa * (0.5 + R() * 0.5);
          c.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, s, s);
        }
        break;
      }
      case 'marcatexto':
        c.globalAlpha = 1;
        c.fillRect(x - r * 0.28, y - r, r * 0.56, r * 2);
        break;
      case 'pontilhado':
        c.beginPath();
        c.arc(x, y, Math.max(0.6, r * 0.5), 0, Math.PI * 2);
        c.fill();
        break;
    }
    c.restore();
  }
}

/** Desenha um traço completo de uma vez (usado no replay). */
export function renderWholeStroke(ctx, op, ox, oy = 0) {
  const r = new StrokeRenderer(ctx, op.meta, op.sid, ox, oy);
  r.add(op.pts);
}
