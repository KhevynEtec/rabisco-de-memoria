import { Board, W, H, INK_HEX, PAPEL, placedBox } from './board.js';
import { SHAPE_INFO, StrokeRenderer } from './brushes.js';
import { SHAPES } from './oplog.js';
import { ColorPicker } from './colorpicker.js';
import { drawLogos } from './logo.js';
import { sfx, unlock, isMuted, setMuted, scratchStart, scratchMove, scratchStop } from './sound.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const socket = window.io();

const INKS = [
  { id: 'rosa', nome: 'Rosa (listras)' },
  { id: 'azul', nome: 'Azul (pontos)' },
  { id: 'amarelo', nome: 'Amarelo (xadrez)' },
  { id: 'verde', nome: 'Verde (liso)' },
];
const THEMES = {
  animais: 'Animais', filhotes: 'Filhotes', comida: 'Comida', lugares: 'Lugares', monumentos: 'Monumentos',
  objetos: 'Objetos do dia a dia', veiculos: 'Veículos', plantas: 'Plantas', jogos: 'Jogos e brinquedos',
  personagens: 'Fantasias e bonecos', desenhos: 'Personagens de desenho e games', turma: 'Personagens brasileiros', memesbr: 'Memes BR', memes: 'Memes gringos', arte: 'Arte famosa', espaco: 'Espaço',
  esportes: 'Esportes', dinossauros: 'Dinossauros', musica: 'Música', profissoes: 'Profissões', surpresa: 'Surpresa',
};
const VARIANTS = {
  classico: { nome: 'Clássico', desc: 'Olha a foto, ela some, cada um desenha a sua parte.' },
  cego: { nome: 'Às cegas', desc: 'Ninguém vê os traços enquanto desenha. Tudo aparece só na revelação.' },
  lanterna: { nome: 'Lanterna', desc: 'Na memorização só aparece um círculo da foto, passeando pela tela feito uma lanterna.' },
  espelho: { nome: 'Espelho', desc: 'A foto aparece espelhada. Desenhe do lado certo!' },
  escondido: { nome: 'Sem a sua', desc: 'Sua parte fica tapada na memorização. Adivinhe pelo que está em volta.' },
  'uma-cor': { nome: 'Uma tinta só', desc: 'Cada um só tem a sua tinta, preto e branco.' },
  relampago: { nome: 'Relâmpago', desc: '2 segundos para olhar e no máximo 30 para desenhar.' },
  'quebra-cabeca': { nome: 'Quebra-cabeça', desc: 'Na memorização os pedaços da foto aparecem trocados de lugar. Descubra qual é o seu.' },
  surpresa: { nome: 'Surpresa', desc: 'Um modo diferente sorteado a cada rodada.' },
};
const PHASE_TEXT = {
  sorteio: 'Sorteando…',
  escolha: 'para escolher a foto',
  memorizacao: 'para memorizar',
  desenho: 'para desenhar',
  revelacao: 'Revelação',
  votacao: 'para votar',
  resultado: 'Próxima rodada já já',
};
const QUICK = ['#000000', '#FFFFFF', '#7A7C76', '#FF48B0', '#0078BF', '#FFE800', '#00A95C', '#E8322C', '#FF8A1F', '#8A5A2B', '#7B3FA0', '#F2C6A0'];

// ---------- estado ----------
const S = {
  me: null, token: null, code: null, st: null, offset: 0,
  phaseKey: '', album: {}, vote: { fiel: null, engracada: null },
  zinePage: 0, preview: null, placement: null, snapshotRound: 0, photoRound: 0, tabReported: false,
};
const tools = {
  tool: 'pincel', shape: 'redonda', size: 12, pencil: 2, opacity: 1, hard: 0.8, stab: 2, tol: 20, fillMode: 'area',
  primary: '#000000', primaryA: 1, secondary: '#FFFFFF', secondaryA: 1, recents: [],
};
const toolView = () => ({
  tool: tools.tool, shape: tools.shape, size: tools.size, pencil: tools.pencil, hard: tools.hard, stab: tools.stab,
  tol: tools.tol, fillMode: tools.fillMode, color: tools.primary,
  alpha: Math.max(0.01, Math.round(tools.opacity * tools.primaryA * 100) / 100),
  fillAlpha: Math.max(0.01, Math.round(tools.primaryA * tools.opacity * 100) / 100),
});

const serverNow = () => Date.now() + S.offset;
const player = (id) => S.st?.players.find((p) => p.id === id);
const nameOf = (id) => player(id)?.name || 'Alguém';
const isHost = () => S.st && S.st.hostId === S.me;
const myStrip = () => S.st?.strips.find((s) => s.pid === S.me);
const isReady = () => (S.st?.ready || []).includes(S.me);
const canDraw = () => S.st?.phase === 'desenho' && !!myStrip() && serverNow() < S.st.phaseEnd && !isReady();

// ---------- perfil e sessão ----------
const perfil = JSON.parse(localStorage.getItem('rabisco:perfil') || '{}');
function savePerfil() { localStorage.setItem('rabisco:perfil', JSON.stringify(perfil)); }
function saveSession() { sessionStorage.setItem('rabisco:sessao', JSON.stringify({ code: S.code, playerId: S.me, token: S.token })); }
function loadSession() { try { return JSON.parse(sessionStorage.getItem('rabisco:sessao') || 'null'); } catch { return null; } }
function clearSession() { sessionStorage.removeItem('rabisco:sessao'); }

// ---------- avisos ----------
function toast(text, ms = 3800) {
  const el = document.createElement('div');
  el.className = 'aviso';
  el.textContent = text;
  $('#avisos').append(el);
  sfx.aviso();
  setTimeout(() => el.remove(), ms);
}

// ---------- telas ----------
function show(id) {
  for (const t of $$('.tela')) t.hidden = t.id !== id;
}

// ---------- quadro ----------
const board = new Board($('#quadro'), {
  myId: () => S.me,
  canDraw,
  tools: toolView,
  isChooser: () => S.st?.phase === 'escolha' && S.st.chooserId === S.me,
  inkOf: (pid) => player(pid)?.ink,
  nameOf,
  send: (m) => queueMsg(m),
  onPick: (hex) => { sfx.conta(); setPrimary(hex, 1); if (tools.tool === 'contagotas') selectTool('pincel'); },
  onCursor: (pos) => socket.volatile.emit('cursor', pos),
  onPlacement: () => updateRuler(),
  onWheelScale: (d) => { const r = $('#in-escala'); r.value = Number(r.value) + d; applyScale(); },
  onStrokeStart: (meta) => {
    if (meta.tool !== 'borracha') addRecent(meta.color);
    const kind = meta.tool === 'pincel' ? (['aquarela', 'giz', 'carvao', 'spray', 'marcatexto'].includes(meta.shape) ? meta.shape : 'pincel') : meta.tool;
    scratchStart(kind);
  },
  onStrokeMove: (dist) => scratchMove(dist),
  onStrokeEnd: () => scratchStop(),
  onFill: () => sfx.balde(),
});

// Traços saem em lotes a cada 50 ms.
let outbox = [];
function queueMsg(m) {
  const last = outbox[outbox.length - 1];
  if (m.k === 'p' && last && last.k === 'p' && last.sid === m.sid) last.pts = last.pts.concat(m.pts);
  else outbox.push({ ...m, pts: m.pts ? m.pts.slice() : undefined });
}
setInterval(() => {
  if (!outbox.length) return;
  const batch = outbox;
  outbox = [];
  socket.emit('traco:enviar', batch);
}, 50);

// ---------- início ----------
function buildInkPicker() {
  const box = $('#tintas-inicio');
  box.innerHTML = INKS.map((i) => `
    <label class="tinta-opcao" title="${i.nome}">
      <input type="radio" name="tinta" value="${i.id}" aria-label="${i.nome}">
      <span class="tinta-${i.id}"></span>
    </label>`).join('');
  const chosen = perfil.ink || 'rosa';
  (box.querySelector(`input[value="${chosen}"]`) || box.querySelector('input')).checked = true;
}

function readInicio() {
  const name = $('#in-nome').value.trim();
  const ink = $('input[name=tinta]:checked')?.value || 'rosa';
  if (!name) {
    $('#erro-inicio').textContent = 'Escreva seu nome primeiro.';
    $('#in-nome').focus();
    return null;
  }
  perfil.name = name;
  perfil.ink = ink;
  savePerfil();
  return { name, ink };
}

function enterRoom(res) {
  if (!res?.ok) {
    $('#erro-inicio').textContent = res?.error || 'Não deu para entrar.';
    return false;
  }
  S.me = res.playerId;
  S.token = res.token;
  S.code = res.code;
  S.album = {};
  saveSession();
  history.replaceState(null, '', `/?sala=${res.code}`);
  $('#erro-inicio').textContent = '';
  // o estado da sala costuma chegar antes desta confirmação
  if (S.st?.code === res.code) render(null);
  return true;
}

$('#form-inicio').addEventListener('submit', (e) => {
  e.preventDefault();
  const p = readInicio();
  if (!p) return;
  socket.emit('sala:criar', p, enterRoom);
});
$('#bt-entrar').addEventListener('click', () => {
  const p = readInicio();
  if (!p) return;
  const code = $('#in-codigo').value.trim().toUpperCase();
  if (code.length !== 4) {
    $('#erro-inicio').textContent = 'O código tem 4 letras.';
    $('#in-codigo').focus();
    return;
  }
  socket.emit('sala:entrar', { ...p, code }, enterRoom);
});

function leaveRoom() {
  socket.emit('sala:sair');
  clearSession();
  S.me = S.token = S.code = S.st = null;
  S.phaseKey = '';
  board.clearPhoto();
  history.replaceState(null, '', '/');
  show('tela-inicio');
}
$$('.bt-sair').forEach((b) => b.addEventListener('click', () => {
  if (S.st && S.st.phase !== 'lobby' && S.st.phase !== 'galeria' && !confirm('Sair da partida?')) return;
  leaveRoom();
}));

// ---------- conexão ----------
socket.on('connect', () => {
  const sess = loadSession();
  if (!sess?.code) return;
  socket.emit('sala:entrar', { code: sess.code, playerId: sess.playerId, token: sess.token, name: perfil.name, ink: perfil.ink }, (res) => {
    if (res?.ok) {
      S.me = res.playerId; S.token = res.token; S.code = res.code;
      saveSession();
      if (S.st?.code === res.code) render(null);
    } else {
      clearSession();
      show('tela-inicio');
      if (res?.error) $('#erro-inicio').textContent = 'A sala anterior não existe mais.';
    }
  });
});
// Se o servidor foi atualizado enquanto a página estava aberta, recarrega para pegar o código novo.
let serverVersion = null;
socket.on('versao', (v) => {
  if (serverVersion && v !== serverVersion) {
    toast('O jogo foi atualizado. Recarregando…');
    setTimeout(() => location.reload(), 800);
  }
  serverVersion = v;
});
socket.on('disconnect', () => { if (S.code) toast('Conexão perdida. Tentando voltar…'); });
socket.on('aviso', (t) => toast(t));

socket.on('sala:estado', (st) => {
  S.offset = st.now - Date.now();
  const prev = S.st;
  S.st = st;
  if (prev && prev.code === st.code && S.me) {
    const was = new Set(prev.players.filter((p) => p.connected).map((p) => p.id));
    const now = new Set(st.players.filter((p) => p.connected).map((p) => p.id));
    if ([...now].some((id) => !was.has(id))) sfx.entra();
    else if ([...was].some((id) => !now.has(id))) sfx.sai();
    if (st.voted.length > prev.voted.length && st.phase === 'votacao') sfx.blip();
  }
  render(prev);
});

socket.on('faixas:snapshot', ({ round, models }) => {
  if (!S.st || round !== S.st.round) return;
  board.setRound(S.st.round, S.st.strips);
  board.loadSnapshot(models);
  if (['revelacao', 'votacao', 'resultado'].includes(S.st.phase)) {
    S.snapshotRound = round;
    tryCapture();
  }
});
socket.on('traco:aplicar', ({ pid, round, msgs }) => {
  if (S.st && round === S.st.round) board.applyRemote(pid, msgs);
});
socket.on('faixa:sync', ({ pid, round, model }) => {
  if (pid === S.me) scratchStop();
  if (S.st && round === S.st.round) board.setModel(pid, model);
});
socket.on('cursor', ({ pid, x, y }) => board.setCursor(pid, x, y));

async function loadImage(url) {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    return await createImageBitmap(await res.blob());
  } catch {
    return null;
  }
}

socket.on('foto:mostrar', async (msg) => {
  const img = await loadImage(msg.url);
  if (!img) return;
  const st = S.st;
  const revealPhases = ['revelacao', 'votacao', 'resultado'];
  const okNow = st && (st.phase === msg.phase || (revealPhases.includes(st.phase) && revealPhases.includes(msg.phase)));
  if (!okNow) { img.close?.(); return; }
  const mode = msg.phase === 'memorizacao' ? 'memo' : msg.phase === 'desenho' ? 'ghost' : 'reveal';
  await board.setPhoto(img, msg.placement, mode, {
    ghost: msg.ghost,
    endsAtLocal: st.phaseEnd - S.offset,
    sweep: msg.phase === 'revelacao',
  });
  if (mode === 'memo') {
    // a foto entra uma tinta de cada vez e desbota no fim
    [0, 300, 600].forEach((d, i) => setTimeout(() => sfx.imprime(i), d));
    const fadeIn = st.phaseEnd - S.offset - Date.now() - 450;
    clearTimeout(S.fadeTimer);
    if (fadeIn > 0) S.fadeTimer = setTimeout(() => { if (S.st?.phase === 'memorizacao') sfx.desbota(); }, fadeIn);
  }
  if (mode === 'reveal') {
    if (msg.phase === 'revelacao') { sfx.cortina(); setTimeout(sfx.tada, 1300); }
    S.photoRound = st.round;
    tryCapture();
  }
});
socket.on('foto:esconder', () => {
  // Saindo da memorização: a foto fica transparente uns 2 s para começar a desenhar por cima.
  if (board.photoMode === 'memo') board.fadeOutPhoto(2000);
  else board.clearPhoto();
});

function tryCapture() {
  const st = S.st;
  if (!st || S.album[st.round]) return;
  if (S.snapshotRound !== st.round || S.photoRound !== st.round) return;
  const photo = board.capturePhoto();
  S.album[st.round] = {
    drawing: board.captureDrawing().toDataURL('image/png'),
    photo: photo ? photo.toDataURL('image/jpeg', 0.9) : null,
  };
}

// ---------- render geral ----------
function render(prev) {
  const st = S.st;
  if (!st || !S.me) return;
  if (st.phase === 'lobby') {
    show('tela-lobby');
    renderLobby();
  } else if (st.phase === 'galeria') {
    if (prev?.phase !== 'galeria') { S.zinePage = 0; sfx.fanfarra(); }
    show('tela-galeria');
    renderGallery();
  } else {
    show('tela-jogo');
    renderGame();
  }
  if (st.phase !== 'galeria' && st.phase !== 'lobby') return;
  S.phaseKey = st.phase;
}

// ---------- lobby ----------
let configBuilt = false;
function buildConfig() {
  const box = $('#lobby-config');
  const range = (k, rotulo, min, max, step, suf) => `
    <div class="ficha ficha-${k}">
      <span class="rotulo">${rotulo}</span>
      <output class="valor-ficha" data-v="${k}"></output>
      <input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" aria-label="${rotulo}" data-suf="${suf}">
      ${k === 'ghost' ? '<span class="selo-treino" data-treino hidden>Modo treino: não conta pontos</span>' : ''}
    </div>`;
  box.innerHTML = `
    <fieldset id="config-campos">
      <div class="ficha ficha-modo">
        <span class="rotulo">Modo da foto</span>
        <div class="opcoes-modo">
          <label class="opcao-modo"><input type="radio" name="modo" value="escolha"><b>Escolha do sorteado</b><small>A cada rodada alguém envia, cola um link ou busca a foto.</small></label>
          <label class="opcao-modo"><input type="radio" name="modo" value="aleatorio"><b>Aleatório</b><small>O jogo sorteia uma foto de um dos temas marcados.</small></label>
        </div>
      </div>
      <div class="ficha ficha-variante">
        <span class="rotulo">Modo de jogo</span>
        <div class="variantes-lista">
          ${Object.entries(VARIANTS).map(([k, v]) => `<label class="variante-chip" title="${v.desc}"><input type="radio" name="variante" value="${k}"><b>${v.nome}</b><small>${v.desc}</small></label>`).join('')}
        </div>
      </div>
      ${range('rounds', 'Rodadas', 3, 10, 1, '')}
      ${range('memo', 'Tempo para memorizar', 3, 15, 1, ' s')}
      ${range('draw', 'Tempo para desenhar', 30, 180, 10, ' s')}
      <label class="ficha ficha-semtempo"><input type="checkbox" data-semtempo>
        <span><b>Sem tempo</b><small>O desenho só termina quando todo mundo apertar <i>Pronto</i>.</small></span></label>
      ${range('ghost', 'Fantasma da foto no desenho', 0, 20, 1, '%')}
      <div class="ficha ficha-temas">
        <span class="rotulo">Temas do modo Aleatório</span>
        <div class="temas-lista">
          ${Object.entries(THEMES).map(([k, v]) => `<label class="tema-chip"><input type="checkbox" value="${k}">${v}</label>`).join('')}
        </div>
      </div>
    </fieldset>`;
  const send = () => {
    const s = {
      mode: $('input[name=modo]:checked', box)?.value,
      variant: $('input[name=variante]:checked', box)?.value,
      untimed: $('[data-semtempo]', box).checked,
      themes: $$('.tema-chip input:checked', box).map((i) => i.value),
    };
    for (const r of $$('input[type=range]', box)) s[r.dataset.k] = Number(r.value);
    socket.emit('sala:config', s);
  };
  box.addEventListener('change', send);
  box.addEventListener('input', (e) => {
    if (e.target.type === 'range') {
      $(`output[data-v="${e.target.dataset.k}"]`, box).textContent = e.target.value + e.target.dataset.suf;
      if (e.target.dataset.k === 'ghost') $('[data-treino]', box).hidden = Number(e.target.value) === 0;
    }
  });
  configBuilt = true;
}

function renderLobby() {
  const st = S.st;
  if (!configBuilt) buildConfig();
  $('#lobby-codigo').textContent = st.code;
  const conn = st.players.filter((p) => p.connected).length;
  $('#lobby-contagem').textContent = `(${st.players.length}/4)`;
  $('#lobby-jogadores').innerHTML = st.players.map((p) => `
    <li class="${p.connected ? '' : 'offline'}">
      <span class="marca tinta-${p.ink}"></span>
      <span>${esc(p.name)}${p.id === S.me ? ' (você)' : ''}</span>
      ${p.id === st.hostId ? '<span class="selo">anfitrião</span>' : ''}
      ${p.connected ? '' : '<span class="selo">reconectando…</span>'}
    </li>`).join('');
  $('#lobby-vazio').textContent = st.players.length < 2 ? 'Mande o código para alguém. O jogo começa com 2 pessoas.' : '';

  // configurações: só o anfitrião mexe; os outros veem os valores
  const box = $('#lobby-config');
  $('#config-campos').disabled = !isHost();
  const s = st.settings;
  const radio = $(`input[name=modo][value="${s.mode}"]`, box);
  if (radio && document.activeElement?.name !== 'modo') radio.checked = true;
  const vr = $(`input[name=variante][value="${s.variant || 'classico'}"]`, box);
  if (vr && document.activeElement?.name !== 'variante') vr.checked = true;
  for (const r of $$('input[type=range]', box)) {
    if (document.activeElement !== r) r.value = s[r.dataset.k];
    $(`output[data-v="${r.dataset.k}"]`, box).textContent = r.value + r.dataset.suf;
  }
  $('[data-treino]', box).hidden = s.ghost === 0;
  $('[data-semtempo]', box).checked = !!s.untimed;
  $('.ficha-draw', box).classList.toggle('apagada', !!s.untimed);
  for (const c of $$('.tema-chip input', box)) c.checked = s.themes.includes(c.value);
  $('.ficha-temas', box).hidden = s.mode !== 'aleatorio';

  const bt = $('#bt-comecar');
  bt.hidden = !isHost();
  bt.disabled = conn < 2;
  $('#lobby-espera').textContent = isHost()
    ? (conn < 2 ? 'Precisa de pelo menos 2 pessoas conectadas.' : '')
    : `Esperando ${nameOf(st.hostId)} começar a partida.`;
}
$('#bt-comecar').addEventListener('click', () => socket.emit('sala:iniciar'));
$('#bt-copiar').addEventListener('click', async () => {
  const link = `${location.origin}/?sala=${S.st?.code}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('Link copiado. Mande para os amigos!');
  } catch {
    prompt('Copie o link de convite:', link);
  }
});

// ---------- jogo ----------
function renderGame() {
  const st = S.st;
  board.setRound(st.round, st.strips);
  board.setVariant(st.variant);
  board.setPhase(st.phase);
  applyInkOnly();
  const key = `${st.round}:${st.phase}`;
  if (key !== S.phaseKey) {
    S.phaseKey = key;
    enterPhase(st.phase);
  }

  // topo
  $('#rodada-info').textContent = `Rodada ${st.round} de ${st.settings.rounds}`;
  $('#rodada-pontos').innerHTML = Array.from({ length: st.settings.rounds }, (_, i) =>
    `<i class="${i + 1 < st.round ? 'feita' : i + 1 === st.round ? 'atual' : ''}"></i>`).join('');
  const treino = st.settings.ghost > 0 ? ' · modo treino' : '';
  $('#tema-info').textContent = (st.settings.mode === 'aleatorio'
    ? `Tema: ${THEMES[st.theme] || '…'}`
    : st.chooserId ? `Foto de ${nameOf(st.chooserId)}` : 'Modo Escolha') + treino +
    (st.variant && st.variant !== 'classico' ? ` · ${VARIANTS[st.variant]?.nome || ''}` : '');

  // botão Pronto e quantos já terminaram
  if (st.phase === 'desenho') {
    const total = st.strips.filter((s) => player(s.pid)?.connected).length;
    const n = (st.ready || []).length;
    const bp = $('#bt-pronto');
    if (bp) {
      bp.textContent = isReady() ? 'Voltar a desenhar' : 'Pronto ✓';
      bp.classList.toggle('ativo', isReady());
    }
    const pi = $('#prontos-info');
    if (pi) pi.textContent = `${n} de ${total} prontos${isReady() && n < total ? ' · esperando os outros' : ''}`;
  }

  // estojo: travado fora da fase de desenho
  const chooser = st.phase === 'escolha' && st.chooserId === S.me;
  $('#painel-foto').hidden = !chooser;
  $('#estojo-ferramentas').hidden = chooser;
  $('#estojo').classList.toggle('travado', !canDraw());
  $('#regua').hidden = !(chooser && S.preview);
  $('#quadro').classList.toggle('desfocado', st.phase === 'escolha' && !chooser);
  $('#bt-confirmar-foto').disabled = !S.preview || st.loading;
  $('#bt-foto-aleatoria').disabled = st.loading;

  renderPlacar();
  renderStripLabels();
  updatePhaseOverlay();
}

function renderPlacar() {
  const st = S.st;
  $('#placar-lista').innerHTML = st.players.map((p) => {
    const det = [];
    if (p.id === st.hostId) det.push('anfitrião');
    if (!p.connected) det.push('saiu, esperando voltar');
    if (st.phase === 'escolha' && p.id === st.chooserId) det.push('escolhendo a foto');
    if (st.phase === 'votacao' && st.voted.includes(p.id)) det.push('votou ✓');
    if (!st.strips.some((s) => s.pid === p.id)) det.push('entra na próxima rodada');
    if (p.tabSwitches) det.push(`trocou de aba ×${p.tabSwitches}`);
    return `<li class="${p.connected ? '' : 'offline'}">
      <span class="marca tinta-${p.ink}"></span>
      <span class="nome">${esc(p.name)}${p.id === S.me ? ' (você)' : ''}</span>
      <span class="pontos">${p.score}</span>
      ${det.length ? `<span class="detalhe">${det.join(' · ')}</span>` : ''}
    </li>`;
  }).join('');
}

function ensureLayers() {
  const ov = $('#sobre-quadro');
  let faixas = $('.ov-faixas', ov);
  let fase = $('.ov-fase', ov);
  if (!faixas) { faixas = document.createElement('div'); faixas.className = 'ov-faixas'; ov.append(faixas); }
  if (!fase) { fase = document.createElement('div'); fase.className = 'ov-fase'; ov.append(fase); }
  return { faixas, fase };
}

function renderStripLabels() {
  const st = S.st;
  const { faixas } = ensureLayers();
  const show = ['sorteio', 'escolha', 'memorizacao', 'desenho'].includes(st.phase);
  if (!show) { faixas.innerHTML = ''; return; }
  faixas.innerHTML = st.strips.map((s) => {
    const p = player(s.pid);
    const left = (s.x / W) * 100;
    const top = (s.y / H) * 100;
    const width = (s.w / W) * 100;
    let notice = '';
    if (st.phase === 'desenho') {
      if (!p) notice = 'Faixa livre: quem desenhava saiu.';
      else if (!p.connected) notice = `${esc(p.name)} saiu. Esperando 30 s para voltar.`;
    }
    return `<div class="etiqueta-faixa" style="left:${left}%;top:calc(${top}% + 8px)"><span class="marca tinta-${p?.ink || 'verde'}"></span>faixa ${esc(p?.name || 'livre')}</div>
      ${notice ? `<div class="aviso-faixa" style="left:${left}%;top:${top + ((s.h / H) * 100) * 0.4}%;width:calc(${width}% - 20px)">${notice}</div>` : ''}`;
  }).join('');
}

function enterPhase(phase) {
  const st = S.st;
  const { fase } = ensureLayers();
  fase.innerHTML = '';
  if (phase === 'sorteio') {
    S.vote = { fiel: null, engracada: null };
    S.preview = null;
    S.tabReported = false;
    board.dim = false;
    $('#foto-ajustes').hidden = true;
    $('#foto-status').textContent = '';
    buildRoulette(fase);
    showVariantCard(fase);
  } else if (phase === 'escolha') {
    if (st.chooserId !== S.me) {
      fase.innerHTML = `<div class="sobre-centro"><div class="escolhendo">${esc(nameOf(st.chooserId))} está escolhendo a foto…</div></div>`;
    } else {
      fase.innerHTML = `<div class="sobre-centro" data-dica-escolha><div class="escolhendo">Escolha uma foto no painel ao lado</div></div>`;
      setTimeout(() => $('#in-busca')?.focus(), 50);
    }
  } else if (phase === 'memorizacao') {
    fase.innerHTML = `
      <div class="faixa-aviso-topo"><span>Só olha agora. Desenha quando a foto sumir.</span>
        <button class="bt bt-pequeno clicavel" id="bt-trocar-foto" type="button">Trocar foto</button></div>
      <div class="contagem" id="contagem" aria-live="assertive"></div>`;
    if (st.variant && st.variant !== 'classico') {
      fase.insertAdjacentHTML('beforeend', `<div class="modo-lembrete"><b>${esc(VARIANTS[st.variant]?.nome || '')}</b> ${esc(VARIANTS[st.variant]?.desc || '')}</div>`);
    }
    $('#bt-trocar-foto').addEventListener('click', () => socket.emit('foto:trocar'));
  } else if (phase === 'desenho') {
    const mine = myStrip();
    fase.innerHTML = `<div class="sobre-centro"><div class="carimbo entra" id="carimbo-valendo">${mine ? 'Desenha!' : 'Assistindo'}</div></div>
      <div class="pronto-caixa">${mine ? '<button class="bt clicavel" id="bt-pronto" type="button">Pronto ✓</button>' : ''}<span id="prontos-info"></span></div>`;
    $('#bt-pronto')?.addEventListener('click', () => {
      const on = !isReady();
      if (on) board.endStroke?.();
      socket.emit('desenho:pronto', on);
      sfx.carimbo();
    });
    setTimeout(() => $('#carimbo-valendo')?.remove(), 1100);
    sfx.carimbo();
    if (mine) setTimeout(sfx.valendo, 120);
  } else if (phase === 'revelacao') {
    fase.innerHTML = `<span class="cortina-rotulo" style="left:10px;top:62px">Foto</span><span class="cortina-rotulo" style="right:10px;top:62px">Desenho</span><span class="credito" data-credito></span>`;
    addCompareControls(fase);
  } else if (phase === 'votacao') {
    fase.innerHTML = `<span class="credito" data-credito></span><div class="votos-colunas">${st.strips.map((s) => {
      const mine = s.pid === S.me;
      return `<div class="voto-coluna" style="${areaStyle(s)}">
        ${mine ? '<span class="sua-faixa">Sua faixa</span>' : `
          <button class="bt clicavel fiel" data-voto="fiel" data-pid="${s.pid}" aria-pressed="false">Mais fiel</button>
          <button class="bt clicavel engracada" data-voto="engracada" data-pid="${s.pid}" aria-pressed="false">Mais engraçada</button>`}
        <span class="etiqueta-faixa" style="position:static;transform:none"><span class="marca tinta-${player(s.pid)?.ink || 'verde'}"></span>${esc(nameOf(s.pid))}</span>
      </div>`;
    }).join('')}</div>`;
    for (const b of $$('[data-voto]', fase)) {
      b.addEventListener('click', () => {
        const k = b.dataset.voto;
        S.vote[k] = S.vote[k] === b.dataset.pid ? null : b.dataset.pid;
        for (const o of $$(`[data-voto="${k}"]`, fase)) o.setAttribute('aria-pressed', String(o.dataset.pid === S.vote[k]));
        sfx.voto();
        if (S.vote.fiel || S.vote.engracada) socket.emit('voto:enviar', S.vote);
      });
    }
    addCompareControls(fase);
  } else if (phase === 'resultado') {
    const t = st.tally || {};
    fase.innerHTML = `<div class="votos-colunas">${st.strips.map((s) => {
      const v = t[s.pid] || { fiel: 0, engracada: 0 };
      return `<div class="voto-coluna voto-resultado" style="${areaStyle(s)}">
        <div class="carimbo fiel entra">★ ${v.fiel} fiel</div>
        <div class="carimbo graca entra" style="animation-delay:.15s">☺ ${v.engracada} engraçada</div>
      </div>`;
    }).join('')}</div>`;
    st.strips.forEach((_, i) => setTimeout(sfx.carimbo, 120 + i * 220));
    addCompareControls(fase);
  }
}

// Comparação: foto transparente por cima do desenho (padrão) ou cortina deslizante.
const cmp = {
  mode: localStorage.getItem('rabisco:comparar') || 'sobrepor',
  transp: Number(localStorage.getItem('rabisco:transparencia') || 70),
};
function applyCompare() {
  board.setCompare(cmp.mode);
  board.setOverlayAlpha(1 - cmp.transp / 100);
  localStorage.setItem('rabisco:comparar', cmp.mode);
  localStorage.setItem('rabisco:transparencia', String(cmp.transp));
  for (const b of $$('[data-comparar]')) b.setAttribute('aria-pressed', String(b.dataset.comparar === cmp.mode));
  for (const l of $$('.cortina-rotulo')) l.hidden = cmp.mode !== 'cortina';
  const aj = $('.comparar-transp');
  if (aj) {
    aj.hidden = cmp.mode !== 'sobrepor';
    $('output', aj).textContent = cmp.transp + '%';
  }
}
function addCompareControls(fase) {
  const box = document.createElement('div');
  box.className = 'comparar clicavel';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Como comparar com a foto');
  box.innerHTML = `
    <button class="bt bt-pequeno" type="button" data-comparar="sobrepor">Sobrepor</button>
    <button class="bt bt-pequeno" type="button" data-comparar="cortina">Cortina</button>
    <label class="comparar-transp">Transparência da foto <output></output>
      <input type="range" min="0" max="95" step="5" value="${cmp.transp}"></label>`;
  fase.append(box);
  for (const b of $$('[data-comparar]', box)) b.addEventListener('click', () => { cmp.mode = b.dataset.comparar; applyCompare(); });
  $('input', box).addEventListener('input', (e) => { cmp.transp = Number(e.target.value); applyCompare(); });
  applyCompare();
}

function updatePhaseOverlay() {
  const st = S.st;
  const cred = $('[data-credito]');
  if (cred) {
    cred.textContent = st.credit || '';
    cred.hidden = !st.credit;
  }
  if (st.phase === 'memorizacao' && st.loading) {
    const c = $('#contagem');
    if (c) c.textContent = '';
    const bt = $('#bt-trocar-foto');
    if (bt) { bt.disabled = true; bt.textContent = 'Trocando foto…'; }
  }
  if (st.phase === 'escolha' && st.chooserId === S.me && S.preview) $('[data-dica-escolha]')?.remove();
}

function showVariantCard(fase) {
  const v = VARIANTS[S.st.variant];
  if (!v || S.st.variant === 'classico') return;
  setTimeout(() => {
    if (S.st?.phase !== 'sorteio') return;
    fase.insertAdjacentHTML('beforeend', `<div class="cartao-modo entra"><span>Modo da rodada</span><b>${esc(v.nome)}</b><small>${esc(v.desc)}</small></div>`);
    sfx.carimbo();
  }, 600);
}

/** Uma tinta só: a paleta vira a tinta do jogador + preto e branco. */
let inkOnlyOn = false;
function applyInkOnly() {
  const on = S.st?.variant === 'uma-cor' && ['desenho', 'memorizacao'].includes(S.st.phase) && !!myStrip();
  $('#estojo').classList.toggle('uma-cor', on);
  if (on) {
    const mine = INK_HEX[player(S.me)?.ink] || '#000000';
    for (const b of $$('#paleta-rapida button')) b.hidden = !['#000000', '#FFFFFF', mine].includes(b.dataset.cor);
    if (!inkOnlyOn) {
      tools.secondary = '#000000';
      setPrimary(mine, 1);
      if (tools.tool === 'contagotas') $('.ferramenta[data-ferramenta=pincel]')?.click();
    }
  } else if (inkOnlyOn) {
    for (const b of $$('#paleta-rapida button')) b.hidden = false;
  }
  inkOnlyOn = on;
}

function buildRoulette(fase) {
  const st = S.st;
  if (st.settings.mode === 'aleatorio') {
    const names = Object.values(THEMES).filter((n) => n !== 'Surpresa');
    fase.innerHTML = `<div class="sobre-centro"><div class="roleta-caixa"><div class="tema-roleta" id="tema-roleta">…</div></div></div>`;
    const el = $('#tema-roleta');
    const final = THEMES[st.theme] || 'Surpresa';
    if (reduceMotion()) { el.textContent = final; return; }
    let i = 0;
    const tick = setInterval(() => { el.textContent = names[i++ % names.length]; sfx.tic(0.7); }, 90);
    setTimeout(() => {
      clearInterval(tick);
      sfx.carimbo();
      el.innerHTML = `<div class="carimbo entra" style="color:var(--azul)">Tema: ${esc(final)}</div>`;
    }, 1900);
    return;
  }
  const ps = st.strips.map((s) => player(s.pid)).filter(Boolean);
  const n = ps.length;
  const seg = 360 / n;
  const grad = ps.map((p, i) => `${INK_HEX[p.ink]} ${i * seg}deg ${(i + 1) * seg}deg`).join(', ');
  const labels = ps.map((p, i) => {
    const a = (i + 0.5) * seg;
    return `<span class="roleta-rotulo" style="transform:translate(-50%,-50%) rotate(${a}deg) translateY(-82px) rotate(${-a}deg)">${esc(p.name)}</span>`;
  }).join('');
  fase.innerHTML = `<div class="sobre-centro"><div class="roleta-caixa"><div class="roleta-seta"></div>
    <div class="roleta" id="roleta" style="background:conic-gradient(${grad})">${labels}</div>
    <div id="roleta-resultado" style="min-height:70px"></div></div></div>`;
  const idx = Math.max(0, ps.findIndex((p) => p.id === st.chooserId));
  const target = 360 * 5 + (360 - (idx + 0.5) * seg);
  const wheel = $('#roleta');
  requestAnimationFrame(() => requestAnimationFrame(() => { wheel.style.transform = `rotate(${target}deg)`; }));
  if (!reduceMotion()) {
    // tique-taque da roleta, desacelerando junto com o giro
    const N = 26;
    for (let k = 1; k < N; k++) setTimeout(() => sfx.tic(0.5 + 0.5 * (k / N)), 2200 * (1 - Math.cbrt(1 - k / N)));
  }
  setTimeout(() => {
    sfx.carimbo();
    const mine = st.chooserId === S.me;
    const out = $('#roleta-resultado');
    if (out) out.innerHTML = `<div class="carimbo entra">${mine ? 'Sua vez!' : `Vez de ${esc(nameOf(st.chooserId))}`}</div>`;
  }, reduceMotion() ? 50 : 2250);
}

// relógio: tira de papel + contagem regressiva
function tick() {
  const st = S.st;
  if (st && st.phase !== 'lobby' && st.phase !== 'galeria') {
    const total = st.phaseEnd - st.phaseStart;
    const left = Math.max(0, st.phaseEnd - serverNow());
    const semTempo = st.untimed && st.phase === 'desenho';
    const k = semTempo ? 1 : total > 0 && st.phaseEnd ? left / total : 0;
    const fill = $('#tira-fill');
    fill.style.transform = `scaleX(${k})`;
    fill.classList.toggle('alerta', st.phase === 'desenho' && left < 10000 && !semTempo);
    const sec = Math.ceil(left / 1000);
    const secKey = `${st.round}:${st.phase}:${sec}`;
    if (st.phaseEnd && !st.loading && !semTempo && S.lastSecKey !== secKey) {
      // a cada segundo novo: bipes da contagem regressiva
      if (S.lastSecKey?.startsWith(`${st.round}:${st.phase}:`)) {
        if (st.phase === 'memorizacao' && sec <= 3 && sec > 0) sfx.bipe(sec === 1);
        if (st.phase === 'desenho' && sec <= 10 && sec > 3) sfx.tic(0.8);
        if (st.phase === 'desenho' && sec <= 3 && sec > 0) sfx.bipe(true);
        if (st.phase === 'desenho' && sec === 0) sfx.acabou();
        if (st.phase === 'escolha' && st.chooserId === S.me && sec <= 5 && sec > 0) sfx.bipe(false);
      }
      S.lastSecKey = secKey;
    }
    let txt = PHASE_TEXT[st.phase] || '';
    if (st.loading) txt = 'Buscando foto…';
    else if (semTempo) {
      const n = (st.ready || []).length;
      const total = st.strips.filter((s) => player(s.pid)?.connected).length;
      txt = `Sem tempo · ${n} de ${total} prontos`;
    }
    else if (st.phaseEnd && ['escolha', 'memorizacao', 'desenho', 'votacao'].includes(st.phase)) {
      const mm = Math.floor(sec / 60);
      const ss = String(sec % 60).padStart(2, '0');
      if (st.phase === 'escolha' && st.chooserId !== S.me) txt = `${nameOf(st.chooserId)} está escolhendo · ${mm}:${ss}`;
      else txt = `${mm}:${ss} ${txt}`;
    }
    const tt = $('#tempo-texto');
    if (tt.textContent !== txt) tt.textContent = txt;
    if (st.phase === 'memorizacao' && !st.loading) {
      const c = $('#contagem');
      if (c && c.textContent !== String(sec)) c.textContent = sec;
    }
    $('#estojo').classList.toggle('travado', !canDraw());
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// mitigação: escurecer a foto e marcar quem trocou de aba durante a memorização
function onHide() {
  if (S.st?.phase !== 'memorizacao') return;
  board.dim = true;
  board.dirty = true;
  if (!S.tabReported) { S.tabReported = true; socket.emit('aba:trocou'); }
}
window.addEventListener('blur', onHide);
document.addEventListener('visibilitychange', () => { if (document.hidden) onHide(); });
window.addEventListener('focus', () => { board.dim = false; board.dirty = true; });

// colar e arrastar arquivos são ignorados durante a partida
for (const ev of ['paste', 'drop', 'dragover']) {
  document.addEventListener(ev, (e) => {
    if (S.st && S.st.phase !== 'lobby' && !(ev === 'paste' && e.target.matches?.('input'))) e.preventDefault();
  });
}

// ---------- escolha da foto ----------
$$('.aba').forEach((aba) => aba.addEventListener('click', () => {
  for (const a of $$('.aba')) a.setAttribute('aria-selected', String(a === aba));
  for (const p of $$('.aba-painel')) p.hidden = p.dataset.painel !== aba.dataset.aba;
}));
$('[data-painel=busca]').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#in-busca').value.trim();
  if (!q) return;
  $('#foto-status').textContent = `Buscando “${q}”…`;
  socket.emit('foto:buscar', q);
});
$('[data-painel=url]').addEventListener('submit', (e) => {
  e.preventDefault();
  const u = $('#in-url').value.trim();
  if (!u) return;
  $('#foto-status').textContent = 'Carregando o link…';
  socket.emit('foto:url', u);
});
$('[data-painel=upload]').addEventListener('submit', (e) => e.preventDefault());
$('#in-arquivo').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) { $('#foto-status').textContent = 'A foto passa de 10 MB. Envie uma menor.'; return; }
  $('#foto-status').textContent = 'Preparando a foto…';
  try {
    // reduz para no máximo 1600 px no lado maior antes de enviar
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const x = c.getContext('2d');
    x.fillStyle = PAPEL;
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    socket.emit('foto:upload', { buf: await blob.arrayBuffer() });
    $('#foto-status').textContent = 'Enviando…';
  } catch {
    $('#foto-status').textContent = 'Não consegui ler essa imagem. Tente outra.';
  }
});
$('#bt-foto-aleatoria').addEventListener('click', () => {
  $('#foto-status').textContent = 'Sorteando uma foto…';
  socket.emit('foto:aleatoria');
});
socket.on('foto:carregando', (on) => { if (on) $('#foto-status').textContent = 'Carregando foto…'; });
socket.on('foto:erro', (msg) => { $('#foto-status').textContent = msg; sfx.erro(); });
socket.on('foto:previa', async ({ url, credit }) => {
  const img = await loadImage(url);
  if (!img || S.st?.phase !== 'escolha') { $('#foto-status').textContent = 'Não consegui mostrar essa foto. Tente outra.'; return; }
  S.preview = img;
  const aspect = img.width / img.height;
  $('#in-escala').value = 80;
  S.placement = { cx: W / 2, cy: 500, w: W * 0.8, rot: 0, aspect };
  board.setPreview(img, S.placement);
  $('#foto-ajustes').hidden = false;
  $('#foto-status').textContent = credit || '';
  renderGame();
  updateRuler();
});

function applyScale() {
  if (!S.placement) return;
  const r = $('#in-escala');
  const v = Math.min(200, Math.max(60, Number(r.value)));
  r.value = v;
  const bboxW = (v / 100) * W;
  const pl = S.placement;
  pl.w = pl.rot % 180 ? bboxW * pl.aspect : bboxW;
  $('output', r.parentElement).textContent = v + '%';
  board.dirty = true;
  updateRuler();
}
$('#in-escala').addEventListener('input', applyScale);
$('#bt-girar').addEventListener('click', () => {
  if (!S.placement) return;
  S.placement.rot = (S.placement.rot + 90) % 360;
  applyScale();
});
$('#bt-confirmar-foto').addEventListener('click', () => {
  if (!S.placement) return;
  const { cx, cy, w, rot, aspect } = S.placement;
  socket.emit('foto:definir', { cx, cy, w, rot, aspect });
});

function areaStyle(s) {
  const pct = (v, t) => (v / t) * 100 + '%';
  return `left:${pct(s.x, W)};top:${pct(s.y, H)};width:${pct(s.w, W)};height:${pct(s.h, H)}${s.h < H ? ';border:2px dashed rgba(0,120,191,.6)' : ''}`;
}

function updateRuler() {
  const st = S.st;
  const pl = S.placement;
  if (!st || !pl) return;
  const box = placedBox(pl, pl.aspect);
  // Quanto da área de cada jogador a foto cobre.
  $('#regua').innerHTML = st.strips.map((s) => {
    const ox = Math.max(0, Math.min(s.x + s.w, box.x + box.w) - Math.max(s.x, box.x));
    const oy = Math.max(0, Math.min(s.y + s.h, box.y + box.h) - Math.max(s.y, box.y));
    const pct = Math.round(((ox * oy) / (s.w * s.h)) * 100);
    const p = player(s.pid);
    return `<div class="regua-seg ${pct < 50 ? 'pouco' : ''}" style="width:${100 / st.strips.length}%">
      <div class="barra tinta-${p?.ink || 'verde'}" style="width:${pct}%"></div>
      <span>${esc(p?.name || '')} ${pct}%</span></div>`;
  }).join('');
}

// ---------- estojo ----------
const TOOL_SVG = {
  pincel: '<path d="M40 4l4 4-17 19-6-6z" fill="#0078BF"/><path d="M21 21l6 6-4 4-6-6z" fill="#DCDED8"/><path d="M17 25l6 6c-2 6-8 11-17 11 0-9 5-15 11-17z" fill="#FF48B0"/>',
  lapis: '<path d="M37 5l6 6-25 25-6-6z" fill="#FFE800"/><path d="M12 30l6 6-10 3z" fill="#DCDED8"/><path d="M8 39l1.4-4.2 2.8 2.8z" fill="#000"/><path d="M33 9l6 6" fill="none"/>',
  balde: '<path d="M9 17h26l-3.5 25h-19z" fill="#0078BF"/><path d="M12 17c0-11 20-11 20 0" fill="none"/><path d="M35 18c6 2 8 9 6 15-1.5-3-3.5-4-6-4z" fill="#FF48B0"/><path d="M9 17h26" fill="none"/>',
  borracha: '<path d="M18 40L6 28 26 8l16 16-16 16z" fill="#FF48B0"/><path d="M6 28l10-10 16 16-6 6h-8z" fill="#DCDED8"/><path d="M14 44h26" fill="none"/>',
  contagotas: '<path d="M32 6a5.5 5.5 0 0 1 10 10l-5 5-10-10z" fill="#00A95C"/><path d="M27 13l8 8-17 17-6 2 2-6z" fill="#DCDED8"/><path d="M14 34l-8 8" fill="none"/><circle cx="6" cy="44" r="2" fill="#00A95C"/>',
};
for (const b of $$('.ferramenta')) {
  b.innerHTML = `<svg viewBox="0 0 48 48" aria-hidden="true"><g stroke="#000" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">${TOOL_SVG[b.dataset.ferramenta]}</g></svg>`;
  b.addEventListener('click', () => selectTool(b.dataset.ferramenta));
}

function buildShapes() {
  const box = $('#formatos');
  box.innerHTML = SHAPES.map((s, i) => `<button class="formato" role="radio" data-formato="${s}" aria-checked="false" aria-label="${SHAPE_INFO[s].nome} (${i + 1})" title="${SHAPE_INFO[s].nome} (${i + 1})"><canvas width="90" height="90"></canvas></button>`).join('');
  for (const b of $$('.formato', box)) {
    const c = $('canvas', b);
    const x = c.getContext('2d');
    const shape = b.dataset.formato;
    const meta = { tool: 'pincel', shape, color: shape === 'marcatexto' ? '#FF48B0' : '#000000', alpha: 1, size: shape === 'spray' || shape === 'aquarela' ? 26 : 16, hard: 0.6 };
    const r = new StrokeRenderer(x, meta, 'amostra-' + shape, 0);
    const pts = [];
    for (let t = 0; t <= 1; t += 0.02) pts.push([12 + t * 66, 45 + Math.sin(t * Math.PI * 2) * 22, 1]);
    r.add(pts);
    b.addEventListener('click', () => selectShape(shape));
  }
}

function selectTool(t) {
  tools.tool = t;
  for (const b of $$('.ferramenta')) b.setAttribute('aria-pressed', String(b.dataset.ferramenta === t));
  const brushLike = t === 'pincel' || t === 'borracha';
  $('#secao-formatos').hidden = !brushLike;
  $('#aj-tamanho').hidden = !(brushLike || t === 'lapis');
  $('#aj-opacidade').hidden = t === 'contagotas';
  $('#aj-dureza').hidden = !(brushLike && tools.shape === 'redonda');
  $('#aj-estab').hidden = !brushLike;
  $('#aj-tolerancia').hidden = t !== 'balde';
  $('#aj-modo-balde').hidden = t !== 'balde';
  const sz = $('#aj-tamanho input');
  sz.max = t === 'lapis' ? 8 : 120;
  sz.value = t === 'lapis' ? tools.pencil : tools.size;
  $('#aj-tamanho output').textContent = sz.value;
  board.dirty = true;
}
function selectShape(s) {
  tools.shape = s;
  for (const b of $$('.formato')) b.setAttribute('aria-checked', String(b.dataset.formato === s));
  if (s === 'marcatexto' && tools.opacity === 1) setOpacity(0.5);
  $('#aj-dureza').hidden = !((tools.tool === 'pincel' || tools.tool === 'borracha') && s === 'redonda');
  board.dirty = true;
}
function setOpacity(v) {
  tools.opacity = v;
  $('#aj-opacidade input').value = Math.round(v * 100);
  $('#aj-opacidade output').textContent = Math.round(v * 100) + '%';
}

function bindRange(id, fn, fmt) {
  const input = $(`#${id} input`);
  const out = $(`#${id} output`);
  input.addEventListener('input', () => { fn(Number(input.value)); out.textContent = fmt(input.value); board.dirty = true; });
}
bindRange('aj-tamanho', (v) => { if (tools.tool === 'lapis') tools.pencil = v; else tools.size = v; }, (v) => v);
bindRange('aj-opacidade', (v) => { tools.opacity = v / 100; }, (v) => v + '%');
bindRange('aj-dureza', (v) => { tools.hard = v / 100; }, (v) => v + '%');
bindRange('aj-estab', (v) => { tools.stab = v; }, (v) => v);
bindRange('aj-tolerancia', (v) => { tools.tol = v; }, (v) => v + '%');
$('#aj-modo-balde input').addEventListener('change', (e) => { tools.fillMode = e.target.checked ? 'cor' : 'area'; });

// cor
function swatchStyle(hex, a) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `background: linear-gradient(rgba(${r},${g},${b},${a}), rgba(${r},${g},${b},${a})), conic-gradient(#bbb 25%, #fff 0 50%, #bbb 0 75%, #fff 0) 0 0 / 10px 10px`;
}
function paintSwatches() {
  $('#cor-primaria').style.cssText = swatchStyle(tools.primary, tools.primaryA);
  $('#cor-secundaria').style.cssText = swatchStyle(tools.secondary, tools.secondaryA);
  $('#cor-primaria').setAttribute('aria-label', `Cor primária ${tools.primary}: abrir seletor`);
}
function setPrimary(hex, a = tools.primaryA) {
  tools.primary = hex.toUpperCase();
  tools.primaryA = a;
  paintSwatches();
  picker.set(tools.primary, tools.primaryA);
}
function swapColors() {
  [tools.primary, tools.secondary] = [tools.secondary, tools.primary];
  [tools.primaryA, tools.secondaryA] = [tools.secondaryA, tools.primaryA];
  paintSwatches();
  picker.set(tools.primary, tools.primaryA);
}
function addRecent(hex) {
  hex = hex.toUpperCase();
  tools.recents = [hex, ...tools.recents.filter((h) => h !== hex)].slice(0, 10);
  $('#paleta-recentes').innerHTML = tools.recents.map((h) => `<button style="background:${h}" data-cor="${h}" aria-label="Cor recente ${h}" title="${h}"></button>`).join('');
}
const picker = new ColorPicker($('#seletor-cor'), (hex, a) => {
  tools.primary = hex;
  tools.primaryA = a;
  paintSwatches();
});
$('#paleta-rapida').innerHTML = QUICK.map((h) => `<button style="background:${h}" data-cor="${h}" aria-label="Cor ${h}" title="${h}"></button>`).join('');
for (const pal of ['#paleta-rapida', '#paleta-recentes']) {
  $(pal).addEventListener('click', (e) => { const c = e.target.dataset?.cor; if (c) setPrimary(c, 1); });
}
$('#cor-primaria').addEventListener('click', () => { if (inkOnlyOn) return toast('Neste modo é só a sua tinta, preto e branco.'); picker.set(tools.primary, tools.primaryA); $('#dlg-cor').showModal(); });
$('#cor-secundaria').addEventListener('click', swapColors);
$('#bt-trocar-cor').addEventListener('click', swapColors);
$('#bt-fechar-cor').addEventListener('click', () => $('#dlg-cor').close());

// histórico
const undo = () => canDraw() && board.localMsg({ k: 'u' }) && sfx.desfaz();
const redo = () => canDraw() && board.localMsg({ k: 'r' }) && sfx.desfaz();
$('#bt-desfazer').addEventListener('click', undo);
$('#bt-refazer').addEventListener('click', redo);
$('#bt-limpar').addEventListener('click', () => canDraw() && $('#dlg-limpar').showModal());
$('#bt-limpar-nao').addEventListener('click', () => $('#dlg-limpar').close());
$('#bt-limpar-sim').addEventListener('click', () => {
  $('#dlg-limpar').close();
  if (canDraw() && board.localMsg({ k: 'c', sid: board.newSid() })) sfx.amassa();
});

// canhotos: estojo à direita
function setLefty(on) {
  $('#tela-jogo').classList.toggle('canhoto', on);
  $('#bt-lado').textContent = on ? 'Estojo à esquerda' : 'Estojo à direita';
  localStorage.setItem('rabisco:canhoto', on ? '1' : '');
}
$('#bt-lado').addEventListener('click', () => setLefty(!$('#tela-jogo').classList.contains('canhoto')));

// atalhos de teclado
document.addEventListener('keydown', (e) => {
  if (!S.st || $('#tela-jogo').hidden) return;
  if (e.target.matches('input, textarea, select') || document.querySelector('dialog[open]')) return;
  if (e.key === 'Alt') e.preventDefault();
  if (S.st.phase === 'memorizacao') {
    // durante a memorização os atalhos são ignorados
    if (e.ctrlKey || e.metaKey) e.preventDefault();
    return;
  }
  if (!canDraw()) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const map = { b: 'pincel', p: 'lapis', g: 'balde', e: 'borracha', i: 'contagotas' };
  if (map[k]) { selectTool(map[k]); return; }
  if (/^[1-9]$/.test(k)) { selectShape(SHAPES[Number(k) - 1]); if (tools.tool !== 'borracha') selectTool('pincel'); return; }
  if (k === 'x') { swapColors(); return; }
  if (k === '[' || k === ']') {
    const input = $('#aj-tamanho input');
    input.value = Number(input.value) + (k === ']' ? 2 : -2);
    input.dispatchEvent(new Event('input'));
  }
});

// ---------- galeria ----------
function renderGallery() {
  const st = S.st;
  const results = st.results || [];
  const n = results.length;
  S.zinePage = Math.min(S.zinePage, Math.max(0, n - 1));
  const page = $('#zine-pagina');
  if (!n) {
    page.innerHTML = '<p>Nenhuma rodada terminou nesta partida.</p>';
  } else {
    const r = results[S.zinePage];
    const alb = S.album[r.round] || {};
    const votos = r.strips.map((s) => {
      const t = r.tally[s.pid] || { fiel: 0, engracada: 0 };
      return `<span class="selo"><span class="marca tinta-${s.ink}" style="display:inline-block;width:10px;height:10px;vertical-align:middle"></span> ${esc(s.name)}: ★${t.fiel} ☺${t.engracada}</span>`;
    }).join('');
    page.innerHTML = `
      <div class="zine-cabeca"><h3>Rodada ${r.round}</h3><div class="zine-votos">${votos}${r.training ? '<span class="selo-treino">modo treino</span>' : ''}</div></div>
      <figure>${alb.drawing ? `<img src="${alb.drawing}" alt="Desenho da rodada ${r.round}">` : '<p>Você não viu esta rodada.</p>'}
        <figcaption>Desenho de ${r.strips.map((s) => esc(s.name)).join(' + ')}</figcaption></figure>
      <figure>${alb.photo ? `<img src="${alb.photo}" alt="Foto original da rodada ${r.round}">` : '<p>Foto indisponível.</p>'}
        <figcaption>Foto original${r.credit ? ` · ${esc(r.credit)}` : ''}</figcaption></figure>`;
  }
  $('#zine-num').textContent = n ? `Página ${S.zinePage + 1} de ${n}` : '';
  $('#bt-zine-ant').disabled = S.zinePage <= 0;
  $('#bt-zine-prox').disabled = S.zinePage >= n - 1;

  const ranked = [...st.players].sort((a, b) => b.score - a.score);
  $('#placar-final').innerHTML = ranked.map((p, i) => `
    <li><span class="marca tinta-${p.ink}"></span><span>${i + 1}º ${esc(p.name)}${p.id === S.me ? ' (você)' : ''}</span><strong style="margin-left:auto">${p.score} pts</strong></li>`).join('');
  $('#bt-de-novo').hidden = !isHost();
  $('#galeria-espera').textContent = isHost() ? 'Jogar de novo volta todo mundo para o lobby.' : `Esperando ${nameOf(st.hostId)} decidir se joga de novo.`;
}
function flip(d) {
  sfx.pagina();
  S.zinePage += d;
  renderGallery();
  const page = $('#zine-pagina');
  page.classList.remove('vira');
  void page.offsetWidth;
  page.classList.add('vira');
}
$('#bt-zine-ant').addEventListener('click', () => flip(-1));
$('#bt-zine-prox').addEventListener('click', () => flip(1));
document.addEventListener('keydown', (e) => {
  if ($('#tela-galeria').hidden || e.target.matches('input')) return;
  if (e.key === 'ArrowLeft' && !$('#bt-zine-ant').disabled) flip(-1);
  if (e.key === 'ArrowRight' && !$('#bt-zine-prox').disabled) flip(1);
});
$('#bt-de-novo').addEventListener('click', () => socket.emit('sala:reiniciar'));

async function loadImg(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

$('#bt-baixar').addEventListener('click', async () => {
  const st = S.st;
  const results = st.results || [];
  await document.fonts.ready;
  const PW = 1700, ROW = 590, TOP = 230;
  const c = document.createElement('canvas');
  c.width = PW;
  c.height = TOP + results.length * ROW + 40;
  const x = c.getContext('2d');
  x.fillStyle = PAPEL;
  x.fillRect(0, 0, c.width, c.height);
  x.font = '96px "Bagel Fat One"';
  x.fillStyle = INK_HEX.rosa;
  x.fillText('Rabisco de Memória', 43, 123);
  x.fillStyle = '#000';
  x.fillText('Rabisco de Memória', 40, 120);
  x.font = '600 28px "Bricolage Grotesque"';
  const ranked = [...st.players].sort((a, b) => b.score - a.score);
  x.fillText(`Sala ${st.code} · ${ranked.map((p) => `${p.name} ${p.score}`).join(' · ')}`, 40, 180);
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const y = TOP + i * ROW;
    const alb = S.album[r.round] || {};
    x.font = '44px "Bagel Fat One"';
    x.fillStyle = '#000';
    x.fillText(`Rodada ${r.round}`, 40, y + 40);
    x.font = '600 22px "Bricolage Grotesque"';
    x.fillText(r.strips.map((s) => `${s.name} ★${r.tally[s.pid]?.fiel || 0} ☺${r.tally[s.pid]?.engracada || 0}`).join('   '), 330, y + 36);
    const slots = [[alb.drawing, 40], [alb.photo, 870]];
    for (const [src, sx] of slots) {
      x.strokeStyle = '#000';
      x.lineWidth = 4;
      x.strokeRect(sx, y + 60, 790, 494);
      if (src) {
        try { x.drawImage(await loadImg(src), sx, y + 60, 790, 494); } catch { /* imagem faltando */ }
      }
    }
    if (r.credit) { x.font = '18px "Bricolage Grotesque"'; x.fillText(r.credit, 870, y + 576); }
  }
  c.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rabisco-de-memoria-${st.code}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, 'image/png');
});

// ---------- partida ----------
drawLogos();
buildInkPicker();
buildShapes();
selectTool('pincel');
selectShape('redonda');
paintSwatches();
picker.set(tools.primary, 1);
setLefty(localStorage.getItem('rabisco:canhoto') === '1');
$('#in-nome').value = perfil.name || '';
const salaUrl = new URLSearchParams(location.search).get('sala');
if (salaUrl) $('#in-codigo').value = salaUrl.toUpperCase().slice(0, 4);
if (!loadSession()) show('tela-inicio');

// ---------- som ----------
function paintSound() {
  for (const b of $$('.bt-som')) {
    b.setAttribute('aria-pressed', String(!isMuted()));
    b.textContent = isMuted() ? 'Som desligado' : 'Som ligado';
    b.title = isMuted() ? 'Ligar os efeitos sonoros' : 'Desligar os efeitos sonoros';
  }
}
$$('.bt-som').forEach((b) => b.addEventListener('click', () => {
  setMuted(!isMuted());
  paintSound();
  sfx.blip();
}));
paintSound();
// o áudio só pode começar depois de um toque ou tecla; botões fazem "clique de papel"
const CLICAVEIS = '.bt:not(.bt-som), .ferramenta, .formato, .aba, .amostra, .paleta button, .tinta-opcao, .opcao-modo, .tema-chip, .bt-icone';
document.addEventListener('pointerdown', (e) => {
  unlock();
  const el = e.target.closest?.(CLICAVEIS);
  if (el && !el.disabled) sfx.click();
}, true);
document.addEventListener('keydown', () => unlock(), true);
