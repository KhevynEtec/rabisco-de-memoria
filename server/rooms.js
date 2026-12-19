// Salas e máquina de estados da rodada. O servidor é a autoridade: decide as fases,
// guarda a foto e o desenho oficial de cada faixa, e recusa traços fora de regra.
import crypto from 'node:crypto';
import { createModel, applyMsg, countPoints, SHAPES, TOOLS } from '../public/js/oplog.js';
import { randomPhoto, searchPhoto, fetchImage, sniffMime, MAX_BYTES, THEME_KEYS } from './images.js';

const W = 1600;
const H = 1000;
const INKS = ['rosa', 'azul', 'amarelo', 'verde'];
const INK_HEX = { rosa: '#FF48B0', azul: '#0078BF', amarelo: '#FFE800', verde: '#00A95C' };
// Modos de jogo (a regra extra de cada rodada). 'surpresa' sorteia um por rodada.
export const VARIANTS = ['classico', 'cego', 'lanterna', 'espelho', 'escondido', 'uma-cor', 'relampago', 'quebra-cabeca'];
const MAX_PLAYERS = 4;
const MS = { sorteio: 2800, escolha: 30000, revelacao: 9000, votacao: 25000, resultado: 4500 };
const GRACE_MS = 30000;
const MAX_POINTS_PER_STRIP = 250000;
const HEX = /^#[0-9a-fA-F]{6}$/;

const rid = (n = 12) => crypto.randomBytes(n).toString('base64url');
const clampInt = (v, lo, hi, def) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Jogador';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function photoError(e) {
  const m = e?.message || '';
  if (m === 'grande') return 'A foto passa de 10 MB. Envie uma menor.';
  if (m === 'nao-imagem') return 'Esse link não é uma imagem (use JPG, PNG, WebP ou GIF).';
  if (m === 'url-invalida') return 'Esse link não funciona. Cole o endereço direto da imagem.';
  return null;
}

export class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
  }

  newCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let c;
    do c = Array.from({ length: 4 }, () => A[crypto.randomInt(A.length)]).join('');
    while (this.rooms.has(c));
    return c;
  }

  servePhoto(req, res) {
    const room = this.rooms.get(String(req.params.code).toUpperCase());
    const p = room?.photoFor(String(req.params.token));
    if (!p) return res.status(404).end();
    res.set({ 'Content-Type': p.mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(p.buf);
  }

  handle(socket) {
    const ack = (fn, payload) => typeof fn === 'function' && fn(payload);

    socket.on('sala:criar', (data = {}, fn) => {
      if (socket.data.room) return ack(fn, { ok: false, error: 'Você já está numa sala.' });
      const room = new Room(this, this.newCode());
      this.rooms.set(room.code, room);
      ack(fn, room.join(socket, data));
    });

    socket.on('sala:entrar', (data = {}, fn) => {
      if (socket.data.room) return ack(fn, { ok: false, error: 'Você já está numa sala.' });
      const code = String(data.code || '').toUpperCase().trim();
      const room = this.rooms.get(code);
      if (!room) return ack(fn, { ok: false, error: `Não achei a sala ${code || '(vazia)'}. Confira o código.` });
      ack(fn, room.join(socket, data));
    });

    const withRoom = (event, handler) => {
      socket.on(event, (...args) => {
        const room = socket.data.room;
        const player = room?.players.find((p) => p.id === socket.data.playerId);
        if (!room || !player) return;
        try {
          handler(room, player, ...args);
        } catch (e) {
          console.error(`[${event}]`, e);
        }
      });
    };

    withRoom('sala:config', (room, player, settings) => room.configure(player, settings));
    withRoom('sala:iniciar', (room, player) => room.start(player));
    withRoom('sala:reiniciar', (room, player) => room.backToLobby(player));
    withRoom('sala:sair', (room, player) => room.leave(player, socket));
    withRoom('foto:buscar', (room, player, q) => room.choosePhoto(player, 'busca', q));
    withRoom('foto:url', (room, player, url) => room.choosePhoto(player, 'url', url));
    withRoom('foto:upload', (room, player, data) => room.choosePhoto(player, 'upload', data));
    withRoom('foto:aleatoria', (room, player) => room.choosePhoto(player, 'aleatoria'));
    withRoom('foto:definir', (room, player, placement) => room.confirmPhoto(player, placement));
    withRoom('foto:trocar', (room, player) => room.swapPhoto(player));
    withRoom('traco:enviar', (room, player, msgs) => room.onStrokes(player, socket, msgs));
    withRoom('cursor', (room, player, pos) => room.onCursor(player, socket, pos));
    withRoom('voto:enviar', (room, player, vote) => room.onVote(player, vote));
    withRoom('aba:trocou', (room, player) => room.onTabSwitch(player));
    withRoom('desenho:pronto', (room, player, on) => room.onReady(player, on === true));

    socket.on('disconnect', () => {
      const room = socket.data.room;
      const player = room?.players.find((p) => p.id === socket.data.playerId);
      if (room && player && player.socketId === socket.id) room.onDisconnect(player);
    });
  }
}

class Room {
  constructor(mgr, code) {
    this.mgr = mgr;
    this.io = mgr.io;
    this.code = code;
    this.channel = 'sala:' + code;
    this.players = [];
    this.hostId = null;
    this.settings = { mode: 'escolha', variant: 'classico', rounds: 5, memo: 7, draw: 90, untimed: false, ghost: 0, themes: [...THEME_KEYS] };
    this.lastVariant = null;
    this.phase = 'lobby';
    this.round = 0;
    this.phaseStart = 0;
    this.phaseEnd = 0;
    this.timer = null;
    this.resetRound();
    this.results = [];
    this.usedPhotos = new Set();
    this.chooserPool = [];
  }

  resetRound() {
    this.strips = [];
    this.models = new Map();
    this.photo = null;
    this.preview = null;
    this.chooserId = null;
    this.theme = null;
    this.variant = 'classico';
    this.ready = new Set(); // quem já apertou "Pronto" no desenho
    this.votes = new Map();
    this.swaps = 0;
    this.loading = false;
    this.rejected = new Set();
    this.tally = null;
    this.epoch = (this.epoch || 0) + 1; // invalida buscas de foto de rodadas antigas
  }

  // ---------- entrada e saída ----------

  join(socket, data) {
    let player = null;
    if (data.playerId && data.token) {
      player = this.players.find((p) => p.id === data.playerId && p.token === data.token) || null;
    }
    if (!player) {
      if (this.players.length >= MAX_PLAYERS) return { ok: false, error: 'A sala está cheia (4 jogadores).' };
      const taken = new Set(this.players.map((p) => p.ink));
      let ink = INKS.includes(data.ink) && !taken.has(data.ink) ? data.ink : INKS.find((i) => !taken.has(i));
      player = {
        id: rid(6), token: rid(16), name: cleanName(data.name), ink, score: 0, tabSwitches: 0,
        connected: true, socketId: null, graceTimer: null, joinedAt: Date.now(),
      };
      this.players.push(player);
      if (!this.hostId) this.hostId = player.id;
    }
    clearTimeout(player.graceTimer);
    player.graceTimer = null;
    player.connected = true;
    player.socketId = socket.id;
    socket.data.room = this;
    socket.data.playerId = player.id;
    socket.join(this.channel);

    this.broadcast();
    // Quem chega no meio da rodada recebe o desenho oficial e, se for a hora, a foto.
    if (this.phase !== 'lobby' && this.phase !== 'galeria') {
      socket.emit('faixas:snapshot', this.snapshot());
      const show = this.photoMessage();
      if (show) socket.emit('foto:mostrar', show);
      if (this.phase === 'escolha' && this.chooserId === player.id && this.preview) {
        socket.emit('foto:previa', { url: this.photoUrl(this.preview.token), credit: this.preview.credit });
      }
    }
    return { ok: true, code: this.code, playerId: player.id, token: player.token };
  }

  leave(player, socket) {
    socket.leave(this.channel);
    socket.data.room = null;
    socket.data.playerId = null;
    this.removePlayer(player);
  }

  onDisconnect(player) {
    player.connected = false;
    player.socketId = null;
    this.broadcast();
    if (this.phase === 'escolha' && this.chooserId === player.id) this.autoPhoto();
    this.checkVotesDone();
    this.checkReadyDone();
    player.graceTimer = setTimeout(() => this.removePlayer(player), GRACE_MS);
  }

  removePlayer(player) {
    clearTimeout(player.graceTimer);
    const i = this.players.indexOf(player);
    if (i < 0) return;
    this.players.splice(i, 1);
    if (!this.players.length) return this.destroy();
    if (this.hostId === player.id) this.hostId = (this.players.find((p) => p.connected) || this.players[0]).id;
    this.chooserPool = this.chooserPool.filter((id) => id !== player.id);
    const inGame = this.phase !== 'lobby' && this.phase !== 'galeria';
    if (inGame && this.connected().length < 2) {
      return this.backToLobby(null, 'Ficou só uma pessoa na sala. A partida voltou para o lobby.');
    }
    if (this.phase === 'escolha' && this.chooserId === player.id) this.autoPhoto();
    this.checkVotesDone();
    this.checkReadyDone();
    this.broadcast();
  }

  destroy() {
    clearTimeout(this.timer);
    for (const p of this.players) clearTimeout(p.graceTimer);
    this.mgr.rooms.delete(this.code);
  }

  connected() {
    return this.players.filter((p) => p.connected);
  }

  // ---------- estado público ----------

  publicState() {
    const revealed = ['revelacao', 'votacao', 'resultado'].includes(this.phase);
    return {
      code: this.code,
      hostId: this.hostId,
      players: this.players.map(({ id, name, ink, score, tabSwitches, connected }) => ({ id, name, ink, score, tabSwitches, connected })),
      settings: this.settings,
      phase: this.phase,
      round: this.round,
      phaseStart: this.phaseStart,
      phaseEnd: this.phaseEnd,
      now: Date.now(),
      strips: this.strips,
      chooserId: this.chooserId,
      theme: this.theme,
      variant: this.variant,
      untimed: this.isUntimed(),
      ready: [...this.ready],
      loading: this.loading,
      credit: revealed && this.photo ? this.photo.credit : null,
      voted: [...this.votes.keys()],
      tally: this.phase === 'resultado' ? this.tally : null,
      results: this.results,
    };
  }

  broadcast() {
    this.io.to(this.channel).emit('sala:estado', this.publicState());
  }

  aviso(text) {
    this.io.to(this.channel).emit('aviso', text);
  }

  snapshot() {
    return { round: this.round, models: Object.fromEntries(this.models) };
  }

  // ---------- lobby ----------

  configure(player, s = {}) {
    if (player.id !== this.hostId || this.phase !== 'lobby') return;
    const cur = this.settings;
    const themes = Array.isArray(s.themes) ? s.themes.filter((t) => THEME_KEYS.includes(t)) : cur.themes;
    this.settings = {
      mode: s.mode === 'aleatorio' ? 'aleatorio' : s.mode === 'escolha' ? 'escolha' : cur.mode,
      variant: [...VARIANTS, 'surpresa'].includes(s.variant) ? s.variant : cur.variant,
      rounds: clampInt(s.rounds ?? cur.rounds, 3, 10, 5),
      memo: clampInt(s.memo ?? cur.memo, 3, 15, 7),
      draw: clampInt(s.draw ?? cur.draw, 30, 180, 90),
      untimed: typeof s.untimed === 'boolean' ? s.untimed : cur.untimed,
      ghost: clampInt(s.ghost ?? cur.ghost, 0, 20, 0),
      themes: themes.length ? [...new Set(themes)] : cur.themes,
    };
    this.broadcast();
  }

  pickVariant() {
    const v = this.settings.variant;
    if (v !== 'surpresa') return v;
    const pool = VARIANTS.filter((x) => x !== 'classico' && x !== this.lastVariant);
    this.lastVariant = pool[crypto.randomInt(pool.length)];
    return this.lastVariant;
  }

  memoMs() { return this.variant === 'relampago' ? 2000 : this.settings.memo * 1000; }
  /** Sem tempo: o desenho só acaba quando todos apertam Pronto (o Relâmpago continua com tempo). */
  isUntimed() { return this.settings.untimed && this.variant !== 'relampago'; }
  drawMs() {
    if (this.variant === 'relampago') return Math.min(30, this.settings.draw) * 1000;
    if (this.isUntimed()) return 30 * 60 * 1000; // limite de segurança para salas esquecidas
    return this.settings.draw * 1000;
  }

  onReady(player, on) {
    if (this.phase !== 'desenho' || !this.strips.some((s) => s.pid === player.id)) return;
    if (on) this.ready.add(player.id);
    else this.ready.delete(player.id);
    this.broadcast();
    this.checkReadyDone();
  }

  checkReadyDone() {
    if (this.phase !== 'desenho') return;
    const drawers = this.strips.map((s) => this.players.find((p) => p.id === s.pid)).filter((p) => p?.connected);
    if (drawers.length && drawers.every((p) => this.ready.has(p.id))) this.startReveal();
  }

  start(player) {
    if (player.id !== this.hostId || this.phase !== 'lobby') return;
    if (this.connected().length < 2) return this.aviso('O jogo começa com 2 pessoas. Mande o código para alguém.');
    for (const p of this.players) { p.score = 0; p.tabSwitches = 0; }
    this.results = [];
    this.usedPhotos.clear();
    this.chooserPool = [];
    this.round = 0;
    this.nextRound();
  }

  backToLobby(player, reason) {
    if (player && player.id !== this.hostId) return;
    clearTimeout(this.timer);
    this.resetRound();
    this.phase = 'lobby';
    this.round = 0;
    this.phaseStart = this.phaseEnd = 0;
    this.io.to(this.channel).emit('foto:esconder');
    if (reason) this.aviso(reason);
    this.broadcast();
  }

  // ---------- fases ----------

  setPhase(name, ms) {
    clearTimeout(this.timer);
    this.phase = name;
    this.phaseStart = Date.now();
    this.phaseEnd = ms ? this.phaseStart + ms : 0;
    if (ms) this.timer = setTimeout(() => this.onPhaseTimeout(name), ms);
    this.broadcast();
  }

  onPhaseTimeout(name) {
    if (this.phase !== name) return;
    switch (name) {
      case 'sorteio': return this.afterDraw();
      case 'escolha': return this.autoPhoto();
      case 'memorizacao': return this.startDrawing();
      case 'desenho': return this.startReveal();
      case 'revelacao': return this.setPhase('votacao', MS.votacao);
      case 'votacao': return this.finishVotes();
      case 'resultado': return this.nextRound();
    }
  }

  nextRound() {
    const players = this.connected();
    if (players.length < 2) return this.backToLobby(null, 'Faltam jogadores para a próxima rodada.');
    if (this.round >= this.settings.rounds) return this.toGallery();
    this.resetRound();
    this.round++;
    // Áreas de tamanho idêntico, uma por jogador conectado (ordem de entrada).
    this.strips = layoutAreas(players.length).map((a, i) => ({ pid: players[i].id, ...a }));
    this.variant = this.pickVariant();
    for (const s of this.strips) this.models.set(s.pid, createModel());

    if (this.settings.mode === 'escolha') {
      // Quem já escolheu sai da roleta até todos terem escolhido.
      let pool = this.chooserPool.filter((id) => players.some((p) => p.id === id));
      if (!pool.length) pool = players.map((p) => p.id);
      this.chooserId = pool[crypto.randomInt(pool.length)];
      this.chooserPool = pool.filter((id) => id !== this.chooserId);
    } else {
      const themes = this.settings.themes;
      this.theme = themes[crypto.randomInt(themes.length)];
      this.fetchRandomInto(this.theme);
    }
    this.io.to(this.channel).emit('foto:esconder');
    this.io.to(this.channel).emit('faixas:snapshot', this.snapshot());
    this.setPhase('sorteio', MS.sorteio);
  }

  fetchRandomInto(theme) {
    const epoch = this.epoch;
    this.loading = true;
    this.pendingPhoto = randomPhoto(theme, this.usedPhotos)
      .then((img) => (epoch === this.epoch ? img : null))
      .catch(() => null);
    return this.pendingPhoto;
  }

  async afterDraw() {
    if (this.settings.mode === 'escolha') return this.setPhase('escolha', MS.escolha);
    const epoch = this.epoch;
    const img = await this.pendingPhoto;
    if (epoch !== this.epoch) return;
    if (!img) return this.backToLobby(null, 'Não consegui buscar fotos agora. Confira a internet do servidor e tente de novo.');
    this.startMemo(img, randomPlacement());
  }

  async autoPhoto() {
    if (this.phase !== 'escolha' || this.loading) return;
    const epoch = this.epoch;
    this.loading = true;
    clearTimeout(this.timer);
    this.broadcast();
    const theme = this.settings.themes[crypto.randomInt(this.settings.themes.length)];
    const img = await randomPhoto(theme, this.usedPhotos).catch(() => null);
    if (epoch !== this.epoch || this.phase !== 'escolha') return;
    if (!img) return this.backToLobby(null, 'Não consegui buscar uma foto aleatória. Confira a internet do servidor.');
    this.aviso('O tempo de escolha acabou. Entrou uma foto aleatória.');
    this.startMemo(img, randomPlacement());
  }

  async choosePhoto(player, kind, arg) {
    if (this.phase !== 'escolha' || player.id !== this.chooserId || this.loading) return;
    const sock = this.io.sockets.sockets.get(player.socketId);
    const epoch = this.epoch;
    let img = null;
    let error = null;
    this.choosing = true;
    sock?.emit('foto:carregando', true);
    try {
      if (kind === 'upload') {
        const buf = Buffer.isBuffer(arg?.buf) ? arg.buf : arg?.buf ? Buffer.from(arg.buf) : null;
        if (!buf) throw new Error('nao-imagem');
        if (buf.length > MAX_BYTES) throw new Error('grande');
        const mime = sniffMime(buf);
        if (!mime) throw new Error('nao-imagem');
        img = { buf, mime, key: 'up:' + crypto.createHash('sha1').update(buf).digest('hex'), credit: `Foto enviada por ${player.name}` };
      } else if (kind === 'url') {
        const r = await fetchImage(String(arg || '').trim().slice(0, 2000));
        img = { ...r, key: r.finalUrl, credit: `Foto escolhida por ${player.name}` };
      } else if (kind === 'busca') {
        img = await searchPhoto(arg, this.usedPhotos);
      } else {
        const theme = this.settings.themes[crypto.randomInt(this.settings.themes.length)];
        img = await randomPhoto(theme, this.usedPhotos);
      }
      if (this.usedPhotos.has(img.key)) { img = null; error = 'Essa foto já apareceu nesta partida. Escolha outra.'; }
    } catch (e) {
      error = photoError(e) || (kind === 'busca'
        ? `Nenhuma foto para “${String(arg || '').slice(0, 30)}”. Tente outra palavra ou use o modo Aleatório.`
        : 'Não consegui carregar essa foto. Tente outra.');
    }
    sock?.emit('foto:carregando', false);
    if (epoch !== this.epoch || this.phase !== 'escolha') return;
    if (!img) return sock?.emit('foto:erro', error);
    this.preview = { ...img, token: rid() };
    sock?.emit('foto:previa', { url: this.photoUrl(this.preview.token), credit: this.preview.credit });
  }

  confirmPhoto(player, pl) {
    if (this.phase !== 'escolha' || player.id !== this.chooserId || !this.preview || this.loading) return;
    const placement = sanitizePlacement(pl);
    if (!placement) return this.io.sockets.sockets.get(player.socketId)?.emit('foto:erro', 'A foto precisa cobrir pelo menos 60% da largura do canvas.');
    const img = this.preview;
    this.preview = null;
    this.startMemo(img, placement);
  }

  startMemo(img, placement) {
    this.loading = false;
    this.usedPhotos.add(img.key);
    this.photo = { buf: img.buf, mime: img.mime, credit: img.credit, placement, token: rid() };
    this.setPhase('memorizacao', this.memoMs());
    this.io.to(this.channel).emit('foto:mostrar', this.photoMessage());
  }

  async swapPhoto(player) {
    if (this.phase !== 'memorizacao' || this.loading || this.swaps >= 2) return;
    this.swaps++;
    const epoch = this.epoch;
    this.loading = true;
    clearTimeout(this.timer);
    this.photo.token = null;
    this.io.to(this.channel).emit('foto:esconder');
    this.aviso(`${player.name} pediu para trocar a foto.`);
    this.broadcast();
    const theme = this.theme || this.settings.themes[crypto.randomInt(this.settings.themes.length)];
    const img = await randomPhoto(theme, this.usedPhotos).catch(() => null);
    if (epoch !== this.epoch) return;
    if (!img) return this.backToLobby(null, 'Não consegui buscar outra foto. Confira a internet do servidor.');
    this.startMemo(img, randomPlacement());
  }

  startDrawing() {
    const ghost = this.settings.ghost > 0;
    // Com fantasma em 0% a foto deixa de existir para os clientes durante o desenho.
    this.photo.token = ghost ? rid() : null;
    this.setPhase('desenho', this.drawMs());
    if (ghost) this.io.to(this.channel).emit('foto:mostrar', this.photoMessage());
    else this.io.to(this.channel).emit('foto:esconder');
  }

  startReveal() {
    for (const model of this.models.values()) {
      for (const o of model.ops) if (o.k === 'stroke') o.done = true;
    }
    this.photo.token = rid();
    this.setPhase('revelacao', MS.revelacao);
    this.io.to(this.channel).emit('faixas:snapshot', this.snapshot());
    this.io.to(this.channel).emit('foto:mostrar', this.photoMessage());
  }

  photoUrl(token) {
    return `/foto/${this.code}/${token}`;
  }

  photoMessage() {
    if (!this.photo?.token || this.loading) return null;
    const visible = ['memorizacao', 'revelacao', 'votacao', 'resultado'].includes(this.phase) ||
      (this.phase === 'desenho' && this.settings.ghost > 0);
    if (!visible) return null;
    return {
      url: this.photoUrl(this.photo.token),
      placement: this.photo.placement,
      phase: this.phase,
      ghost: this.settings.ghost,
      credit: this.phase === 'memorizacao' || this.phase === 'desenho' ? null : this.photo.credit,
    };
  }

  photoFor(token) {
    if (!token) return null;
    if (this.preview && token === this.preview.token && this.phase === 'escolha') return this.preview;
    if (this.photo && token === this.photo.token && this.photoMessage()) return this.photo;
    return null;
  }

  // ---------- traços ----------

  onStrokes(player, socket, msgs) {
    if (!Array.isArray(msgs) || !msgs.length) return;
    const strip = this.strips.find((s) => s.pid === player.id);
    const model = this.models.get(player.id);
    if (!strip || !model) return;
    const now = Date.now();
    // Fora da fase de desenho (ou fora da janela de tempo dela) nada é aceito.
    if (this.phase !== 'desenho' || now < this.phaseStart || now > this.phaseEnd + 500) {
      socket.emit('faixa:sync', { pid: player.id, round: this.round, model });
      return;
    }
    const accepted = [];
    let bad = false;
    for (const m of msgs.slice(0, 300)) {
      if (!m || typeof m !== 'object') { bad = true; continue; }
      if ((m.k === 'p' || m.k === 'e') && this.rejected.has(m.sid)) continue;
      let clean = validateMsg(m, strip);
      if (clean && this.variant === 'uma-cor' && clean.color &&
        !['#000000', '#FFFFFF', INK_HEX[player.ink]].includes(clean.color.toUpperCase())) clean = null;
      if (!clean || (clean.pts && countPoints(model) + clean.pts.length > MAX_POINTS_PER_STRIP)) {
        bad = true;
        if (m.k === 's' && typeof m.sid === 'string') this.rejected.add(m.sid);
        continue;
      }
      if (applyMsg(model, clean)) accepted.push(clean);
      else bad = true;
    }
    if (accepted.length) socket.to(this.channel).emit('traco:aplicar', { pid: player.id, round: this.round, msgs: accepted });
    if (bad) socket.emit('faixa:sync', { pid: player.id, round: this.round, model });
  }

  onCursor(player, socket, pos) {
    if (this.phase !== 'desenho' || !pos) return;
    const strip = this.strips.find((s) => s.pid === player.id);
    if (!strip || !isNum(pos.x) || !isNum(pos.y)) return;
    if (pos.x < strip.x || pos.x > strip.x + strip.w || pos.y < strip.y || pos.y > strip.y + strip.h) return;
    socket.to(this.channel).volatile.emit('cursor', { pid: player.id, x: pos.x, y: pos.y });
  }

  onTabSwitch(player) {
    if (this.phase !== 'memorizacao') return;
    player.tabSwitches++;
    this.broadcast();
  }

  // ---------- votação ----------

  onVote(player, vote = {}) {
    if (this.phase !== 'votacao') return;
    const ok = (pid) => pid && pid !== player.id && this.strips.some((s) => s.pid === pid);
    const v = { fiel: ok(vote.fiel) ? vote.fiel : null, engracada: ok(vote.engracada) ? vote.engracada : null };
    if (!v.fiel && !v.engracada) return;
    this.votes.set(player.id, v);
    this.broadcast();
    this.checkVotesDone();
  }

  checkVotesDone() {
    if (this.phase !== 'votacao') return;
    const voters = this.connected().filter((p) => this.strips.some((s) => s.pid !== p.id));
    const done = voters.every((p) => {
      const v = this.votes.get(p.id);
      return v && v.fiel && v.engracada;
    });
    if (voters.length && done) this.finishVotes();
  }

  finishVotes() {
    if (this.phase !== 'votacao') return;
    const tally = {};
    for (const s of this.strips) tally[s.pid] = { fiel: 0, engracada: 0 };
    for (const v of this.votes.values()) {
      if (v.fiel && tally[v.fiel]) tally[v.fiel].fiel++;
      if (v.engracada && tally[v.engracada]) tally[v.engracada].engracada++;
    }
    const training = this.settings.ghost > 0;
    if (!training) {
      for (const [pid, t] of Object.entries(tally)) {
        const p = this.players.find((x) => x.id === pid);
        if (p) p.score += t.fiel * 2 + t.engracada;
      }
    }
    this.tally = tally;
    this.results.push({
      round: this.round,
      strips: this.strips.map((s) => {
        const p = this.players.find((x) => x.id === s.pid);
        return { pid: s.pid, name: p?.name || 'Saiu', ink: p?.ink || 'verde' };
      }),
      tally,
      credit: this.photo?.credit || null,
      training,
    });
    this.setPhase('resultado', MS.resultado);
  }

  toGallery() {
    clearTimeout(this.timer);
    const results = this.results;
    this.resetRound();
    this.results = results;
    this.setPhase('galeria', 0);
    this.io.to(this.channel).emit('foto:esconder');
  }
}

/** 3 jogadores: pirâmide de três caixas iguais. 4: quadrado 2x2. 2: duas faixas verticais. */
export function layoutAreas(n) {
  if (n === 4) {
    const w = W / 2;
    const h = H / 2;
    return [
      { x: 0, y: 0, w, h },
      { x: w, y: 0, w, h },
      { x: 0, y: h, w, h },
      { x: w, y: h, w, h },
    ];
  }
  if (n === 3) {
    const w = 640;
    const h = H / 2;
    return [
      { x: (W - w) / 2, y: 0, w, h },
      { x: W / 2 - w, y: h, w, h },
      { x: W / 2, y: h, w, h },
    ];
  }
  return Array.from({ length: n }, (_, i) => {
    const x = Math.round((i * W) / n);
    return { x, y: 0, w: Math.round(((i + 1) * W) / n) - x, h: H };
  });
}

function validPts(pts, strip) {
  if (!Array.isArray(pts) || pts.length > 600) return null;
  const out = [];
  for (const p of pts) {
    if (!Array.isArray(p) || !isNum(p[0]) || !isNum(p[1])) return null;
    const [x, y] = p;
    const pr = isNum(p[2]) ? Math.min(1, Math.max(0, p[2])) : 1;
    // Coordenadas fora da faixa do remetente são descartadas: isso impede trapaça via console.
    if (x < strip.x || x > strip.x + strip.w || y < strip.y || y > strip.y + strip.h) return null;
    out.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(pr * 100) / 100]);
  }
  return out;
}

function validateMsg(m, strip) {
  const sidOk = typeof m.sid === 'string' && m.sid.length > 0 && m.sid.length <= 24;
  switch (m.k) {
    case 's': {
      if (!sidOk || !TOOLS.includes(m.tool) || !SHAPES.includes(m.shape) || !HEX.test(m.color)) return null;
      if (!isNum(m.alpha) || m.alpha < 0.01 || m.alpha > 1) return null;
      const maxSize = m.tool === 'lapis' ? 8 : 120;
      if (!isNum(m.size) || m.size < 1 || m.size > maxSize) return null;
      const hard = isNum(m.hard) ? Math.min(1, Math.max(0, m.hard)) : 1;
      const pts = validPts(m.pts, strip);
      if (!pts || !pts.length) return null;
      return { k: 's', sid: m.sid, tool: m.tool, shape: m.shape, color: m.color, alpha: m.alpha, size: m.size, hard, pts };
    }
    case 'p': {
      if (!sidOk) return null;
      const pts = validPts(m.pts, strip);
      return pts && pts.length ? { k: 'p', sid: m.sid, pts } : null;
    }
    case 'e':
      return sidOk ? { k: 'e', sid: m.sid } : null;
    case 'f': {
      if (!sidOk || !isNum(m.x) || !isNum(m.y) || !HEX.test(m.color)) return null;
      if (m.x < strip.x || m.x >= strip.x + strip.w || m.y < strip.y || m.y >= strip.y + strip.h) return null;
      if (!isNum(m.alpha) || m.alpha < 0.01 || m.alpha > 1) return null;
      if (!isNum(m.tol) || m.tol < 0 || m.tol > 100) return null;
      const mode = m.mode === 'cor' ? 'cor' : 'area';
      return { k: 'f', sid: m.sid, x: Math.floor(m.x), y: Math.floor(m.y), color: m.color, alpha: m.alpha, tol: m.tol, mode };
    }
    case 'c':
      return sidOk ? { k: 'c', sid: m.sid } : null;
    case 'u':
    case 'r':
      return { k: m.k };
    default:
      return null;
  }
}

function sanitizePlacement(pl) {
  if (!pl || typeof pl !== 'object') return null;
  const { cx, cy, w, aspect } = pl;
  const rot = [0, 90, 180, 270].includes(pl.rot) ? pl.rot : 0;
  if (![cx, cy, w, aspect].every(isNum) || aspect < 0.1 || aspect > 10 || w > W * 4) return null;
  const bboxW = rot % 180 ? w / aspect : w;
  if (bboxW < W * 0.6 - 0.5) return null;
  if (cx < -W || cx > 2 * W || cy < -H || cy > 2 * H) return null;
  return { cx, cy, w, rot, aspect };
}

function randomPlacement() {
  // Largura entre 70% e 95% do canvas; centro com um leve deslocamento sorteado.
  const w = W * (0.7 + Math.random() * 0.25);
  const slack = (W - w) / 2;
  return {
    cx: W / 2 + (Math.random() * 2 - 1) * slack,
    cy: H / 2 + (Math.random() * 2 - 1) * H * 0.08,
    w,
    rot: 0,
    aspect: null, // o cliente usa a proporção real da imagem
  };
}
