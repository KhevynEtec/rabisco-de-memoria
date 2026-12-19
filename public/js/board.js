// Canvas do jogo: uma camada fora da tela por jogador (do tamanho da faixa),
// composta lado a lado no canvas visível. Também desenha a foto em cada fase.
import { createModel, applyMsg } from './oplog.js';
import { StrokeRenderer, compositeFor, renderWholeStroke } from './brushes.js';
import { floodFill } from './fill.js';

export const W = 1600;
export const H = 1000;
export const PAPEL = '#DCDED8';
export const INK_HEX = { rosa: '#FF48B0', azul: '#0078BF', amarelo: '#FFE800', verde: '#00A95C' };

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function drawPlaced(ctx, img, pl, alpha = 1, dx = 0, dy = 0, aspectOverride) {
  if (!img || !pl) return;
  const aspect = aspectOverride || pl.aspect || img.width / img.height;
  const w = pl.w;
  const h = w / aspect;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(pl.cx + dx, pl.cy + dy);
  ctx.rotate(((pl.rot || 0) * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
}

/** Caixa (eixos alinhados) da foto posicionada. */
export function placedBox(pl, aspect) {
  const w = pl.w;
  const h = w / (pl.aspect || aspect);
  const rotated = (pl.rot || 0) % 180 !== 0;
  const bw = rotated ? h : w;
  const bh = rotated ? w : h;
  return { x: pl.cx - bw / 2, y: pl.cy - bh / 2, w: bw, h: bh };
}

/** A área de cada jogador é um retângulo { x, y, w, h }. */
export const inArea = (s, x, y) => !!s && x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h;

class Layer {
  constructor(strip) {
    this.strip = strip;
    this.canvas = mk(strip.w, strip.h);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.temp = mk(strip.w, strip.h);
    this.tctx = this.temp.getContext('2d');
    this.active = new Map();
    this.pool = [];
    this.model = createModel();
  }

  getCanvas() {
    const c = this.pool.pop() || mk(this.strip.w, this.strip.h);
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
    return c;
  }

  apply(m) {
    const eff = applyMsg(this.model, m);
    if (!eff) return false;
    if (eff.ended) for (const op of eff.ended) this.bake(op.sid);
    switch (eff.type) {
      case 'start': this.begin(eff.op); break;
      case 'points': this.active.get(eff.op.sid)?.r.add(eff.pts); break;
      case 'end': this.bake(eff.op.sid); break;
      case 'op': this.drawOp(eff.op); break;
      case 'replay': this.replay(); break;
    }
    return true;
  }

  begin(op) {
    const c = this.getCanvas();
    const r = new StrokeRenderer(c.getContext('2d'), op.meta, op.sid, this.strip.x, this.strip.y);
    r.add(op.pts);
    this.active.set(op.sid, { op, c, r });
  }

  bake(sid) {
    const a = this.active.get(sid);
    if (!a) return;
    this.compose(this.ctx, a.c, a.op.meta);
    this.active.delete(sid);
    if (this.pool.length < 3) this.pool.push(a.c);
  }

  compose(ctx, c, meta) {
    ctx.save();
    ctx.globalAlpha = meta.alpha;
    ctx.globalCompositeOperation = compositeFor(meta);
    ctx.drawImage(c, 0, 0);
    ctx.restore();
  }

  drawOp(op) {
    if (op.k === 'fill') floodFill(this.ctx, op.x - this.strip.x, op.y - this.strip.y, op.color, op.alpha, op.tol, op.mode);
    else if (op.k === 'clear') this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  replay() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const a of this.active.values()) if (this.pool.length < 3) this.pool.push(a.c);
    this.active.clear();
    const scratch = this.getCanvas();
    const sctx = scratch.getContext('2d');
    for (const op of this.model.ops) {
      if (op.k === 'stroke') {
        if (op.done) {
          sctx.clearRect(0, 0, scratch.width, scratch.height);
          renderWholeStroke(sctx, op, this.strip.x, this.strip.y);
          this.compose(this.ctx, scratch, op.meta);
        } else {
          this.begin(op);
        }
      } else {
        this.drawOp(op);
      }
    }
    this.pool.push(scratch);
  }

  setModel(model) {
    this.model = { ops: model.ops || [], redo: model.redo || [], undos: model.undos || 0 };
    this.replay();
  }

  draw(target) {
    if (!this.active.size) {
      target.drawImage(this.canvas, this.strip.x, this.strip.y);
      return;
    }
    const t = this.tctx;
    t.clearRect(0, 0, this.temp.width, this.temp.height);
    t.drawImage(this.canvas, 0, 0);
    for (const a of this.active.values()) this.compose(t, a.c, a.op.meta);
    target.drawImage(this.temp, this.strip.x, this.strip.y);
  }

  hasActive() {
    return this.active.size > 0;
  }
}

export class Board {
  constructor(canvas, hooks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.hooks = hooks; // { canDraw, myId, tools, send, onPick, onCursor, onPlacement, inkOf, nameOf, isChooser }
    this.layers = new Map();
    this.strips = [];
    this.round = 0;
    this.phase = 'lobby';
    this.photo = null;
    this.placement = null;
    this.photoMode = null; // 'preview' | 'memo' | 'ghost' | 'reveal'
    this.plates = null;
    this.memoT0 = 0;
    this.memoEnd = 0;
    this.ghost = 0;
    this.dim = false;
    this.curtain = 0.5;
    this.curtainAnim = null;
    this.compare = 'sobrepor'; // 'sobrepor' (foto transparente por cima) | 'cortina'
    this.overlayAlpha = 0.3;
    this.overlayT0 = 0;
    this.after = null; // foto que fica transparente nos primeiros segundos do desenho
    this.variant = 'classico'; // modo de jogo da rodada
    this.fx = mk(W, H); // camada onde a foto da memorização é montada antes do efeito do modo
    this.fxCtx = this.fx.getContext('2d');
    this.cursors = new Map();
    this.hover = null;
    this.stroke = null;
    this.sidCounter = 0;
    this.dirty = true;
    this.lastCursorSent = 0;
    this.bindInput();
    const loop = () => {
      if (this.dirty || this.animating()) {
        this.dirty = false;
        this.render();
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  animating() {
    if (this.photoMode === 'memo') return true;
    if (this.after) return true;
    if (this.curtainAnim) return true;
    if (this.photoMode === 'reveal' && performance.now() - this.overlayT0 < 1600) return true;
    for (const l of this.layers.values()) if (l.hasActive()) return true;
    return this.cursors.size > 0 && this.phase === 'desenho';
  }

  // ---------- estado ----------

  setRound(round, strips) {
    const key = round + ':' + strips.map((s) => `${s.pid}@${s.x},${s.y},${s.w}`).join(',');
    if (key === this.stripKey) return;
    this.stripKey = key;
    this.round = round;
    this.strips = strips;
    this.layers = new Map(strips.map((s) => [s.pid, new Layer(s)]));
    this.cursors.clear();
    this.stroke = null;
    this.dirty = true;
  }

  setVariant(v) {
    if (v === this.variant) return;
    this.variant = v || 'classico';
    this.dirty = true;
  }

  setPhase(phase) {
    if (phase === this.phase) return;
    this.phase = phase;
    if (this.stroke) this.endStroke();
    this.dirty = true;
  }

  loadSnapshot(models) {
    for (const [pid, model] of Object.entries(models || {})) this.layers.get(pid)?.setModel(model);
    this.dirty = true;
  }

  setModel(pid, model) {
    const layer = this.layers.get(pid);
    if (!layer) return;
    if (pid === this.hooks.myId()) this.stroke = null;
    layer.setModel(model);
    this.dirty = true;
  }

  applyRemote(pid, msgs) {
    const layer = this.layers.get(pid);
    if (!layer) return;
    for (const m of msgs) layer.apply(m);
    this.dirty = true;
  }

  setCursor(pid, x, y) {
    this.cursors.set(pid, { x, y, t: performance.now() });
    this.dirty = true;
  }

  myStrip() {
    const id = this.hooks.myId();
    return this.strips.find((s) => s.pid === id) || null;
  }

  // ---------- foto ----------

  async computePlates(img) {
    // Três "chapas" riso (amarelo, rosa, azul) para a foto entrar uma tinta de cada vez.
    const scale = Math.min(1, 640 / img.width);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const src = mk(w, h).getContext('2d', { willReadFrequently: true });
    src.drawImage(img, 0, 0, w, h);
    const data = src.getImageData(0, 0, w, h).data;
    const inks = [[255, 232, 0, 2], [255, 72, 176, 1], [0, 120, 191, 0]];
    return inks.map(([r, g, b, ch]) => {
      const c = mk(w, h);
      const cx = c.getContext('2d');
      const out = cx.createImageData(w, h);
      const o = out.data;
      for (let i = 0; i < data.length; i += 4) {
        o[i] = r; o[i + 1] = g; o[i + 2] = b;
        o[i + 3] = 255 - data[i + ch];
      }
      cx.putImageData(out, 0, 0);
      return c;
    });
  }

  async setPhoto(img, placement, mode, opts = {}) {
    this.photo = img;
    this.placement = { ...placement, aspect: placement.aspect || img.width / img.height };
    this.photoMode = mode;
    this.ghost = opts.ghost || 0;
    if (mode === 'memo') {
      this.plates = reduceMotion() ? null : await this.computePlates(img);
      this.memoT0 = performance.now();
      this.memoEnd = opts.endsAtLocal || 0;
    }
    if (mode === 'reveal' && opts.sweep) {
      this.overlayT0 = reduceMotion() ? 0 : performance.now();
      if (this.compare === 'cortina') this.sweepCurtain();
    }
    this.dirty = true;
  }

  setPreview(img, placement) {
    this.photo = img;
    this.placement = placement;
    this.photoMode = 'preview';
    this.dirty = true;
  }

  clearPhoto() {
    // A referência à foto é descartada ao fim da fase.
    if (this.photo && this.photo.close && this.photo !== this.after?.img) {
      try { this.photo.close(); } catch { /* já fechada */ }
    }
    this.photo = null;
    this.plates = null;
    this.placement = null;
    this.photoMode = null;
    this.dirty = true;
  }

  /** Mantém a foto transparente por alguns segundos depois da memorização, para começar a desenhar por cima. */
  fadeOutPhoto(ms = 2000) {
    if (this.photo && this.placement && !reduceMotion() && this.variant !== 'lanterna') {
      this.after = { img: this.photo, placement: this.placement, t0: performance.now(), ms };
      this.photo = null; // não fechar: o rastro ainda usa a imagem
    }
    this.clearPhoto();
  }

  sweepCurtain() {
    if (reduceMotion()) { this.curtain = 0.5; return; }
    this.curtainAnim = { t0: performance.now() };
  }

  // ---------- captura para o álbum ----------

  captureDrawing() {
    const c = mk(W, H);
    const x = c.getContext('2d');
    x.fillStyle = PAPEL;
    x.fillRect(0, 0, W, H);
    for (const l of this.layers.values()) l.draw(x);
    return c;
  }

  capturePhoto() {
    if (!this.photo) return null;
    const c = mk(W, H);
    const x = c.getContext('2d');
    x.fillStyle = PAPEL;
    x.fillRect(0, 0, W, H);
    drawPlaced(x, this.photo, this.placement);
    return c;
  }

  // ---------- desenho do quadro ----------

  render() {
    const c = this.ctx;
    const now = performance.now();
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = PAPEL;
    c.fillRect(0, 0, W, H);
    const p = this.phase;

    if (this.photoMode === 'preview' && this.photo) {
      drawPlaced(c, this.photo, this.placement);
    } else if (this.photoMode === 'memo' && this.photo) {
      this.withVariant(c, now, true, (fc) => this.renderMemo(fc, now));
    }

    const showLayers = ['desenho', 'revelacao', 'votacao', 'resultado'].includes(p);
    if (showLayers) {
      if (this.photoMode === 'ghost' && this.photo && this.ghost > 0) drawPlaced(c, this.photo, this.placement, this.ghost / 100);
      if (this.after) this.withVariant(c, now, false, (fc) => this.renderAfter(fc, now));
      // Às cegas: ninguém vê os traços até a revelação.
      if (!(this.variant === 'cego' && p === 'desenho')) for (const l of this.layers.values()) l.draw(c);
      else this.renderBlind(c);
    }

    if (this.photoMode === 'reveal' && this.photo && showLayers && p !== 'desenho') {
      if (this.compare === 'cortina') this.renderCurtain(c, now);
      else this.renderOverlay(c, now);
    }

    if (['sorteio', 'escolha', 'memorizacao', 'desenho'].includes(p)) this.renderDividers(c);
    if (p === 'desenho') this.renderCursors(c, now);
  }

  /** Monta a foto numa camada à parte e aplica o efeito do modo de jogo ao passar para o quadro. */
  withVariant(c, now, paper, draw) {
    const v = this.variant;
    if (!['espelho', 'lanterna', 'quebra-cabeca', 'escondido'].includes(v)) return draw(c);
    const fc = this.fxCtx;
    fc.setTransform(1, 0, 0, 1, 0, 0);
    fc.globalAlpha = 1;
    fc.globalCompositeOperation = 'source-over';
    fc.clearRect(0, 0, W, H);
    if (paper) { fc.fillStyle = PAPEL; fc.fillRect(0, 0, W, H); }
    draw(fc);
    c.save();
    if (v === 'espelho') {
      c.translate(W, 0);
      c.scale(-1, 1);
      c.drawImage(this.fx, 0, 0);
    } else if (v === 'lanterna') {
      // um círculo de luz passeia pela foto
      const t = (now - this.memoT0) / 1000;
      const x = W / 2 + (W / 2 - 170) * Math.sin(t * 1.15);
      const y = H / 2 + (H / 2 - 150) * Math.sin(t * 1.7 + 0.8);
      const g = c.createRadialGradient(x, y, 120, x, y, 210);
      c.beginPath();
      c.arc(x, y, 210, 0, Math.PI * 2);
      c.clip();
      c.drawImage(this.fx, 0, 0);
      g.addColorStop(0, 'rgba(220,222,216,0)');
      g.addColorStop(1, 'rgba(220,222,216,1)');
      c.fillStyle = g;
      c.fillRect(x - 210, y - 210, 420, 420);
    } else if (v === 'quebra-cabeca') {
      // cada área mostra o pedaço de outra: descubra onde fica o seu
      const n = this.strips.length;
      this.strips.forEach((d, i) => {
        const src = this.strips[(i + 1) % n];
        c.drawImage(this.fx, src.x, src.y, src.w, src.h, d.x, d.y, d.w, d.h);
      });
    } else {
      c.drawImage(this.fx, 0, 0);
    }
    c.restore();
    if (v === 'escondido') this.coverMine(c);
  }

  /** Sem a sua: a área do próprio jogador fica tapada na memorização. */
  coverMine(c) {
    const me = this.myStrip();
    if (!me) return;
    c.save();
    c.fillStyle = PAPEL;
    c.fillRect(me.x, me.y, me.w, me.h);
    c.beginPath();
    c.rect(me.x, me.y, me.w, me.h);
    c.clip();
    c.strokeStyle = 'rgba(0,0,0,.18)';
    c.lineWidth = 3;
    for (let d = me.x - me.h; d < me.x + me.w; d += 26) { c.beginPath(); c.moveTo(d, me.y + me.h); c.lineTo(d + me.h, me.y); c.stroke(); }
    c.fillStyle = '#000';
    c.font = '400 46px "Bagel Fat One", system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('?', me.x + me.w / 2, me.y + me.h / 2 - 26);
    c.font = '700 26px "Bricolage Grotesque", system-ui';
    c.fillText('a sua parte está escondida', me.x + me.w / 2, me.y + me.h / 2 + 26);
    c.restore();
  }

  /** Às cegas: em vez dos traços, só um aviso em cada área. */
  renderBlind(c) {
    c.save();
    c.fillStyle = 'rgba(0,0,0,.35)';
    c.font = '700 24px "Bricolage Grotesque", system-ui';
    c.textAlign = 'center';
    for (const s of this.strips) c.fillText('às cegas: o desenho aparece na revelação', s.x + s.w / 2, s.y + s.h - 24);
    c.restore();
  }

  renderAfter(c, now) {
    const a = this.after;
    const t = now - a.t0;
    const fadeMs = 600;
    if (this.phase !== 'desenho' || t > a.ms + fadeMs) {
      if (a.img.close) try { a.img.close(); } catch { /* já fechada */ }
      this.after = null;
      return;
    }
    const k = t < a.ms ? 1 : 1 - (t - a.ms) / fadeMs;
    drawPlaced(c, a.img, a.placement, 0.35 * k);
  }

  renderMemo(c, now) {
    const t = now - this.memoT0;
    const left = this.memoEnd ? this.memoEnd - Date.now() : Infinity;
    const fade = 0.35 + 0.65 * Math.max(0, Math.min(1, left / 450)); // desbota até ficar transparente
    const dimmed = this.dim ? 0.12 : 1;
    if (!this.plates) {
      drawPlaced(c, this.photo, this.placement, Math.min(1, t / 200) * fade * dimmed);
      return;
    }
    const aspect = this.placement.aspect;
    const ease = (x) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
    const offs = [[14, -8], [-10, 9], [8, 12]];
    const photoIn = ease((t - 900) / 300);
    if (photoIn < 1 || fade < 1) {
      c.save();
      c.globalCompositeOperation = 'multiply';
      this.plates.forEach((plate, i) => {
        const k = ease((t - i * 300) / 300);
        if (k <= 0) return;
        const mis = (1 - k) + (1 - fade) * 1.4;
        drawPlaced(c, plate, this.placement, k * fade * dimmed * (1 - photoIn * 0.999), offs[i][0] * mis, offs[i][1] * mis, aspect);
      });
      c.restore();
    }
    if (photoIn > 0) drawPlaced(c, this.photo, this.placement, photoIn * fade * dimmed);
  }

  renderOverlay(c, now) {
    // A foto entra nítida por um instante e assenta na transparência escolhida.
    const t = (now - this.overlayT0) / 1600;
    let a = this.overlayAlpha;
    if (t < 1) a = t < 0.35 ? 1 : 1 - (1 - this.overlayAlpha) * Math.min(1, (t - 0.35) / 0.65);
    drawPlaced(c, this.photo, this.placement, a);
  }

  setCompare(mode) {
    this.compare = mode === 'cortina' ? 'cortina' : 'sobrepor';
    this.curtainAnim = null;
    this.overlayT0 = 0;
    this.dirty = true;
  }

  setOverlayAlpha(a) {
    this.overlayAlpha = Math.max(0, Math.min(1, a));
    this.overlayT0 = 0;
    this.dirty = true;
  }

  renderCurtain(c, now) {
    if (this.curtainAnim) {
      const k = (now - this.curtainAnim.t0) / 2200;
      if (k >= 1) { this.curtainAnim = null; this.curtain = 0.5; }
      else this.curtain = k < 0.55 ? (k / 0.55) : 1 - ((k - 0.55) / 0.45) * 0.5;
    }
    const x = Math.round(this.curtain * W);
    c.save();
    c.beginPath();
    c.rect(0, 0, x, H);
    c.clip();
    c.fillStyle = PAPEL;
    c.fillRect(0, 0, x, H);
    drawPlaced(c, this.photo, this.placement);
    c.restore();
    // alça da cortina
    c.save();
    c.fillStyle = '#000';
    c.fillRect(x - 2, 0, 4, H);
    c.fillStyle = INK_HEX.rosa;
    c.strokeStyle = '#000';
    c.lineWidth = 4;
    c.beginPath();
    c.arc(x, H / 2, 26, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.fillStyle = '#000';
    c.font = '700 26px system-ui';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('⇔', x, H / 2 + 1);
    c.restore();
  }

  renderDividers(c) {
    c.save();
    c.strokeStyle = INK_HEX.azul;
    c.lineWidth = 3;
    c.setLineDash([14, 10]);
    const boxes = this.strips.some((s) => s.h < H);
    if (!boxes) {
      for (const s of this.strips.slice(1)) {
        c.beginPath();
        c.moveTo(s.x, 0);
        c.lineTo(s.x, H);
        c.stroke();
      }
    } else {
      // fora das áreas dos jogadores fica apagado (não conta para ninguém)
      c.save();
      c.beginPath();
      c.rect(0, 0, W, H);
      for (const s of this.strips) c.rect(s.x + s.w, s.y, -s.w, s.h);
      c.clip('evenodd');
      c.fillStyle = this.phase === 'desenho' ? PAPEL : 'rgba(220,222,216,.72)';
      c.fillRect(0, 0, W, H);
      c.strokeStyle = 'rgba(0,0,0,.12)';
      c.setLineDash([]);
      c.lineWidth = 2;
      for (let d = -H; d < W; d += 28) { c.beginPath(); c.moveTo(d, H); c.lineTo(d + H, 0); c.stroke(); }
      c.restore();
      for (const s of this.strips) c.strokeRect(s.x + 1.5, s.y + 1.5, s.w - 3, s.h - 3);
    }
    c.restore();
  }

  renderCursors(c, now) {
    for (const [pid, cur] of this.cursors) {
      if (now - cur.t > 3000) { this.cursors.delete(pid); continue; }
      const hex = INK_HEX[this.hooks.inkOf(pid)] || '#000';
      c.save();
      c.fillStyle = hex;
      c.strokeStyle = '#000';
      c.lineWidth = 3;
      c.beginPath();
      c.arc(cur.x, cur.y, 9, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      const name = this.hooks.nameOf(pid);
      c.font = '700 20px "Bricolage Grotesque", system-ui';
      const tw = c.measureText(name).width;
      c.fillStyle = hex;
      c.fillRect(cur.x + 12, cur.y + 8, tw + 12, 26);
      c.strokeRect(cur.x + 12, cur.y + 8, tw + 12, 26);
      c.fillStyle = '#000';
      c.fillText(name, cur.x + 18, cur.y + 28);
      c.restore();
    }
    // pré-visualização do tamanho e formato do pincel no cursor
    const me = this.myStrip();
    const t = this.hooks.tools();
    if (this.hover && me && this.hooks.canDraw() && ['pincel', 'borracha', 'lapis'].includes(t.tool)) {
      const r = Math.max(1, t.tool === 'lapis' ? t.pencil / 2 : t.size / 2);
      c.save();
      c.beginPath();
      c.rect(me.x, me.y, me.w, me.h);
      c.clip();
      c.lineWidth = 2;
      c.strokeStyle = '#000';
      c.setLineDash([4, 3]);
      c.beginPath();
      if (t.shape === 'quadrada' && t.tool !== 'lapis') c.rect(this.hover.x - r, this.hover.y - r, r * 2, r * 2);
      else if (t.shape === 'chata' && t.tool !== 'lapis') c.ellipse(this.hover.x, this.hover.y, r, Math.max(1, r * 0.22), -Math.PI / 4, 0, Math.PI * 2);
      else c.arc(this.hover.x, this.hover.y, r, 0, Math.PI * 2);
      c.stroke();
      c.strokeStyle = '#fff';
      c.lineDashOffset = 3.5;
      c.stroke();
      c.restore();
    }
  }

  // ---------- entrada ----------

  toCanvas(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  }

  stripAt(x, y) {
    return this.strips.find((s) => inArea(s, x, y)) || null;
  }

  pressureOf(e) {
    if (e.pointerType === 'pen') return e.pressure > 0 ? e.pressure : 0.5;
    return 1;
  }

  newSid() {
    this.sidCounter = (this.sidCounter + 1) % 1e6;
    return (Date.now().toString(36) + this.sidCounter.toString(36) + Math.random().toString(36).slice(2, 5)).slice(0, 24);
  }

  localMsg(m) {
    const me = this.hooks.myId();
    const layer = this.layers.get(me);
    if (!layer) return false;
    const ok = layer.apply(m);
    if (ok) this.hooks.send(m);
    this.dirty = true;
    return ok;
  }

  bindInput() {
    const cv = this.canvas;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('dragstart', (e) => e.preventDefault());

    cv.addEventListener('pointerdown', (e) => {
      const pt = this.toCanvas(e);
      // escolha: o sorteado arrasta a foto
      if (this.phase === 'escolha' && this.photoMode === 'preview' && this.hooks.isChooser()) {
        this.dragPhoto = { sx: pt.x, sy: pt.y, cx: this.placement.cx, cy: this.placement.cy };
        try { cv.setPointerCapture(e.pointerId); } catch { /* ponteiro já liberado */ }
        return;
      }
      // cortina da revelação
      if (this.compare === 'cortina' && this.photoMode === 'reveal' && ['revelacao', 'votacao', 'resultado'].includes(this.phase)) {
        this.curtainAnim = null;
        this.dragCurtain = true;
        this.curtain = Math.max(0, Math.min(1, pt.x / W));
        try { cv.setPointerCapture(e.pointerId); } catch { /* ponteiro já liberado */ }
        this.dirty = true;
        return;
      }
      if (!this.hooks.canDraw()) return;
      const me = this.myStrip();
      if (!inArea(me, pt.x, pt.y)) return; // área alheia: clique ignorado
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const t = this.hooks.tools();
      const tool = e.altKey ? 'contagotas' : t.tool;
      if (tool === 'contagotas') return this.pick(pt);
      if (tool === 'balde') {
        this.localMsg({ k: 'f', sid: this.newSid(), x: Math.floor(pt.x), y: Math.floor(pt.y), color: t.color, alpha: t.fillAlpha, tol: t.tol, mode: t.fillMode });
        this.hooks.onFill?.();
        return;
      }
      try { cv.setPointerCapture(e.pointerId); } catch { /* ponteiro já liberado */ }
      const p = this.clampPt(pt, me, this.pressureOf(e));
      const sid = this.newSid();
      const meta = {
        tool,
        shape: tool === 'lapis' ? 'redonda' : t.shape,
        color: t.color,
        alpha: t.alpha,
        size: tool === 'lapis' ? t.pencil : t.size,
        hard: t.hard,
      };
      if (this.localMsg({ k: 's', sid, ...meta, pts: [p] })) {
        this.stroke = { sid, pointerId: e.pointerId, smooth: [p[0], p[1]], strip: me, stab: tool === 'lapis' ? 0 : t.stab };
        this.hooks.onStrokeStart?.(meta);
      }
    });

    cv.addEventListener('pointermove', (e) => {
      const pt = this.toCanvas(e);
      this.updateCursorStyle(pt);
      if (this.dragPhoto) {
        this.placement.cx = this.dragPhoto.cx + (pt.x - this.dragPhoto.sx);
        this.placement.cy = this.dragPhoto.cy + (pt.y - this.dragPhoto.sy);
        this.hooks.onPlacement?.(this.placement);
        this.dirty = true;
        return;
      }
      if (this.dragCurtain) {
        this.curtain = Math.max(0, Math.min(1, pt.x / W));
        this.dirty = true;
        return;
      }
      const me = this.myStrip();
      const inMine = inArea(me, pt.x, pt.y);
      this.hover = inMine ? pt : null;
      if (this.phase === 'desenho') this.dirty = true;
      if (inMine && this.phase === 'desenho' && performance.now() - this.lastCursorSent > 50) {
        this.lastCursorSent = performance.now();
        this.hooks.onCursor?.({ x: Math.round(pt.x), y: Math.round(pt.y) });
      }
      if (!this.stroke || e.pointerId !== this.stroke.pointerId) return;
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      const pts = [];
      const st = this.stroke;
      const k = 1 / (1 + st.stab * 0.7); // estabilizador: o traço persegue o ponteiro
      for (const ev of events.length ? events : [e]) {
        const q = this.toCanvas(ev);
        st.smooth[0] += (q.x - st.smooth[0]) * k;
        st.smooth[1] += (q.y - st.smooth[1]) * k;
        pts.push(this.clampPt({ x: st.smooth[0], y: st.smooth[1] }, st.strip, this.pressureOf(ev)));
      }
      if (st.lastRaw) this.hooks.onStrokeMove?.(Math.hypot(pt.x - st.lastRaw.x, pt.y - st.lastRaw.y));
      st.lastRaw = pt;
      st.lastP = this.pressureOf(e);
      if (pts.length) this.localMsg({ k: 'p', sid: st.sid, pts });
    });

    const up = (e) => {
      if (this.dragPhoto) { this.dragPhoto = null; return; }
      if (this.dragCurtain) { this.dragCurtain = false; return; }
      if (this.stroke && e.pointerId === this.stroke.pointerId) this.endStroke(true);
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { this.hover = null; this.dirty = true; });

    cv.addEventListener('wheel', (e) => {
      if (this.phase === 'escolha' && this.photoMode === 'preview' && this.hooks.isChooser()) {
        e.preventDefault();
        this.hooks.onWheelScale?.(e.deltaY < 0 ? 4 : -4);
      }
    }, { passive: false });
  }

  endStroke(catchUp = false) {
    const st = this.stroke;
    if (!st) return;
    this.stroke = null;
    this.hooks.onStrokeEnd?.();
    if (catchUp && st.lastRaw && st.stab > 0) {
      // o estabilizador alcança a posição final do ponteiro
      const pts = [];
      for (let i = 1; i <= 4; i++) {
        st.smooth[0] += (st.lastRaw.x - st.smooth[0]) * 0.5;
        st.smooth[1] += (st.lastRaw.y - st.smooth[1]) * 0.5;
        pts.push(this.clampPt({ x: st.smooth[0], y: st.smooth[1] }, st.strip, st.lastP ?? 1));
      }
      if (this.hooks.canDraw()) this.localMsg({ k: 'p', sid: st.sid, pts });
    }
    this.localMsg({ k: 'e', sid: st.sid });
  }

  clampPt(pt, strip, p) {
    const x = Math.min(strip.x + strip.w, Math.max(strip.x, pt.x));
    const y = Math.min(strip.y + strip.h, Math.max(strip.y, pt.y));
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(p * 100) / 100];
  }

  pick(pt) {
    const me = this.myStrip();
    const layer = me && this.layers.get(me.pid);
    if (!layer) return;
    const lx = Math.min(me.w - 1, Math.max(0, Math.floor(pt.x - me.x)));
    const d = layer.ctx.getImageData(lx, Math.min(me.h - 1, Math.max(0, Math.floor(pt.y - me.y))), 1, 1).data;
    const hex = d[3] < 10 ? PAPEL : '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    this.hooks.onPick?.(hex);
  }

  updateCursorStyle(pt) {
    const cv = this.canvas;
    const p = this.phase;
    let cur = 'default';
    if (p === 'memorizacao') cur = CURSOR_OLHO;
    else if (p === 'escolha' && this.photoMode === 'preview' && this.hooks.isChooser()) cur = this.dragPhoto ? 'grabbing' : 'grab';
    else if (this.compare === 'cortina' && this.photoMode === 'reveal' && ['revelacao', 'votacao', 'resultado'].includes(p)) cur = 'ew-resize';
    else if (p === 'desenho') {
      const s = this.stripAt(pt.x, pt.y);
      const mine = s && s.pid === this.hooks.myId();
      if (s && !mine) cur = CURSOR_CADEADO;
      else if (mine && this.hooks.canDraw()) {
        const tool = this.hooks.tools().tool;
        cur = tool === 'balde' || tool === 'contagotas' ? 'crosshair' : 'none';
      }
    }
    if (cv.style.cursor !== cur) cv.style.cursor = cur;
  }
}

const svgCursor = (svg, x, y, fallback) => `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, ${fallback}`;
const CURSOR_CADEADO = svgCursor(
  '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><path d="M8 13V9a6 6 0 0 1 12 0v4" fill="none" stroke="#000" stroke-width="3"/><rect x="5" y="13" width="18" height="12" rx="2" fill="#FFE800" stroke="#000" stroke-width="2.5"/><circle cx="14" cy="19" r="2" fill="#000"/></svg>',
  14, 14, 'not-allowed',
);
const CURSOR_OLHO = svgCursor(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M2 16s5-9 14-9 14 9 14 9-5 9-14 9S2 16 2 16z" fill="#fff" stroke="#000" stroke-width="2.5"/><circle cx="16" cy="16" r="5" fill="#0078BF" stroke="#000" stroke-width="2"/><circle cx="16" cy="16" r="2" fill="#000"/></svg>',
  16, 16, 'default',
);
