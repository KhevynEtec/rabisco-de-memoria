// Acervo de fotos. Fontes gratuitas e sem chave: Wikimedia Commons (fotos livres),
// Imgflip (memes), Art Institute of Chicago (arte em domínio público), NASA (espaço),
// loremflickr e picsum como reserva. Pexels/Unsplash entram se houver chave.
// Também: busca por palavra, URL colada e validação de uploads.
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';

export const MAX_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

// Cada tema tem uma fonte principal e uma lista de buscas para variar bastante.
export const THEMES = {
  animais: { src: 'commons', q: ['cat', 'dog', 'owl', 'red fox', 'elephant', 'giraffe', 'penguin', 'parrot', 'tree frog', 'horse', 'lion', 'octopus', 'capybara', 'sloth', 'hedgehog', 'toucan', 'chameleon', 'jellyfish', 'kangaroo', 'panda', 'flamingo', 'cow', 'goat', 'turtle'] },
  filhotes: { src: 'commons', q: ['puppy', 'kitten', 'duckling', 'piglet', 'baby goat', 'lamb', 'foal', 'bunny'] },
  comida: { src: 'commons', q: ['pizza', 'hamburger', 'sushi', 'birthday cake', 'ice cream cone', 'tacos', 'fruit bowl', 'feijoada', 'pastel food', 'donut', 'coxinha', 'brigadeiro', 'pancakes', 'hot dog', 'ramen', 'watermelon', 'acai bowl', 'croissant'] },
  lugares: { src: 'commons', q: ['lighthouse', 'waterfall', 'mountain lake', 'desert dunes', 'old town street', 'tropical beach', 'volcano', 'canyon', 'rice terraces', 'snowy village', 'Lençóis Maranhenses', 'Pantanal', 'Amazon river'] },
  monumentos: { src: 'commons', q: ['Eiffel Tower', 'Christ the Redeemer', 'Statue of Liberty', 'Taj Mahal', 'Colosseum', 'Big Ben', 'Sydney Opera House', 'Great Wall of China', 'Pyramids of Giza', 'Leaning Tower of Pisa', 'Sugarloaf Mountain', 'Machu Picchu', 'Sagrada Familia', 'Stonehenge', 'Burj Khalifa'] },
  objetos: { src: 'commons', q: ['teapot', 'bicycle', 'typewriter', 'umbrella', 'sneakers', 'alarm clock', 'vintage camera', 'desk lamp', 'scissors', 'rotary telephone', 'cassette tape', 'roller skates', 'backpack', 'hourglass', 'rubber duck', 'gramophone'] },
  veiculos: { src: 'commons', q: ['tractor', 'motorcycle', 'vintage car', 'double-decker bus', 'sailboat', 'helicopter', 'steam locomotive', 'hot air balloon', 'food truck', 'Volkswagen Beetle', 'fire truck', 'submarine', 'monster truck', 'tuk-tuk'] },
  plantas: { src: 'commons', q: ['cactus', 'sunflower', 'bonsai', 'monstera', 'orchid', 'mushroom', 'palm tree', 'lotus flower', 'baobab', 'tulip field', 'venus flytrap'] },
  jogos: { src: 'commons', q: ['arcade cabinet', 'video game console', 'game controller', 'board game', 'chess pieces', 'playing cards', 'Rubik cube', 'pinball machine', 'dice', 'Game Boy', 'Tetris', 'dominoes', 'foosball table', 'jigsaw puzzle'] },
  personagens: { src: 'commons', q: ['cosplay', 'mascot costume', 'action figure', 'plush toy', 'LEGO minifigure', 'puppet', 'garden gnome', 'snowman', 'scarecrow', 'robot toy', 'Santa Claus', 'clown', 'pirate costume', 'superhero costume', 'teddy bear', 'carnival costume'] },
  memes: { src: 'imgflip' },
  arte: { src: 'commons', q: ['Mona Lisa', 'The Starry Night', 'The Scream Munch', 'Girl with a Pearl Earring', 'The Great Wave off Kanagawa', 'The Birth of Venus Botticelli', 'American Gothic', 'Van Gogh Sunflowers', 'The Persistence of Memory', 'Las Meninas', 'Water Lilies Monet', 'The Kiss Klimt', 'Self-portrait Van Gogh', 'Bal du moulin de la Galette', 'The Night Watch Rembrandt', 'Liberty Leading the People', 'The Garden of Earthly Delights', 'Napoleon Crossing the Alps', 'A Sunday on La Grande Jatte', 'Independência ou Morte Pedro Américo'] },
  espaco: { src: 'nasa', q: ['nebula', 'astronaut spacewalk', 'galaxy', 'Mars rover', 'Saturn', 'rocket launch', 'Earth from space', 'Moon surface', 'Jupiter', 'space station'] },
  esportes: { src: 'commons', q: ['skateboarding', 'surfing', 'football match', 'basketball dunk', 'capoeira', 'gymnastics', 'boxing', 'ballet dancer', 'volleyball', 'rock climbing', 'skiing', 'BMX'] },
  dinossauros: { src: 'commons', q: ['dinosaur skeleton', 'Tyrannosaurus', 'Triceratops', 'dinosaur statue', 'Stegosaurus', 'Brachiosaurus'] },
  musica: { src: 'commons', q: ['electric guitar', 'drum kit', 'accordion', 'saxophone', 'grand piano', 'DJ turntable', 'violin', 'pandeiro', 'berimbau', 'tuba', 'concert crowd'] },
  profissoes: { src: 'commons', q: ['firefighter', 'chef cooking', 'astronaut', 'doctor', 'construction worker', 'barber', 'baker', 'fisherman', 'painter artist', 'scientist laboratory'] },
  surpresa: { src: null },
};
export const THEME_KEYS = Object.keys(THEMES);

const UA = 'RabiscoDeMemoria/0.2 (jogo de desenho; https://github.com/KhevynEtec/rabisco-de-memoria)';

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function assertPublicUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('url-invalida'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('url-invalida');
  const { address } = await dns.lookup(url.hostname);
  if (isPrivateIp(address)) throw new Error('url-invalida');
  return url;
}

export function sniffMime(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Baixa uma imagem de uma URL pública, seguindo redirecionamentos com checagem a cada salto. */
export async function fetchImage(raw) {
  let current = raw;
  for (let hop = 0; hop < 5; hop++) {
    const url = await assertPublicUrl(current);
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': UA, Accept: 'image/*' },
    });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      current = new URL(loc, url).href;
      continue;
    }
    if (!res.ok) throw new Error('http-' + res.status);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_BYTES) throw new Error('grande');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error('grande');
    const mime = sniffMime(buf);
    if (!mime) throw new Error('nao-imagem');
    return { buf, mime, finalUrl: url.href };
  }
  throw new Error('redirecionamentos');
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('api-' + res.status);
  return res.json();
}

const rand = (n) => crypto.randomInt(n);
const pick = (a) => a[rand(a.length)];
const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const short = (s, n = 50) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// ---------- fontes ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const commonsCache = new Map(); // busca -> { at, pages }

async function commonsSearch(query) {
  const hit = commonsCache.get(query);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.pages;
  const params = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrlimit: '20',
    gsrsearch: `${query} filemime:image/jpeg`,
    prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '1280', iiextmetadatafilter: 'Artist|LicenseShortName',
  });
  // A busca do Wikimedia às vezes responde "ocupada": tenta de novo com espera.
  for (let i = 0; i < 3; i++) {
    const data = await getJson(`https://commons.wikimedia.org/w/api.php?${params}`);
    if (data.query?.pages) {
      const pages = Object.values(data.query.pages);
      commonsCache.set(query, { at: Date.now(), pages });
      if (commonsCache.size > 300) commonsCache.delete(commonsCache.keys().next().value);
      return pages;
    }
    if (data.error?.code !== 'cirrussearch-too-busy-error' && !data.error?.code?.includes('ratelimit')) return [];
    await sleep(700 * (i + 1));
  }
  throw new Error('commons-ocupado');
}

async function fromCommons(query, used) {
  // Wikimedia Commons: fotos com licença livre. Só JPEG, para vir foto e não diagrama.
  const all = await commonsSearch(query);
  const pages = all.filter((p) => {
    const ii = p.imageinfo?.[0];
    return ii && ii.thumburl && ii.width >= 700 && ii.height >= 450 && ii.width / ii.height < 3 && ii.height / ii.width < 2.2 &&
      !used.has('commons:' + p.title);
  });
  if (!pages.length) throw new Error('sem-resultado');
  const p = pick(pages);
  const ii = p.imageinfo[0];
  const img = await fetchImage(ii.thumburl);
  const autor = short(stripHtml(ii.extmetadata?.Artist?.value) || 'autor desconhecido', 40);
  const lic = stripHtml(ii.extmetadata?.LicenseShortName?.value) || 'licença livre';
  return { ...img, key: 'commons:' + p.title, credit: `Foto: ${autor} · ${lic} · Wikimedia Commons` };
}

let memeCache = { at: 0, list: [] };
async function fromImgflip(used) {
  // Os 100 modelos de meme mais usados no Imgflip.
  if (Date.now() - memeCache.at > 3600e3 || !memeCache.list.length) {
    const data = await getJson('https://api.imgflip.com/get_memes');
    memeCache = { at: Date.now(), list: (data.data?.memes || []).filter((m) => m.width >= 300 && m.height >= 250) };
  }
  const fresh = memeCache.list.filter((m) => !used.has('imgflip:' + m.id));
  if (!fresh.length) throw new Error('sem-resultado');
  const m = pick(fresh);
  const img = await fetchImage(m.url);
  return { ...img, key: 'imgflip:' + m.id, credit: `Meme: ${short(m.name, 45)} (imgflip.com)` };
}

async function fromArtInstitute(used) {
  // Art Institute of Chicago: pinturas em domínio público.
  const page = 1 + rand(40);
  const params = new URLSearchParams({
    'query[term][is_public_domain]': 'true', q: pick(['painting', 'portrait', 'landscape painting', 'still life', 'impressionism']),
    fields: 'id,title,artist_title,image_id', limit: '40', page: String(page),
  });
  const data = await getJson(`https://api.artic.edu/api/v1/artworks/search?${params}`, { 'AIC-User-Agent': UA });
  const fresh = (data.data || []).filter((a) => a.image_id && !used.has('aic:' + a.id));
  if (!fresh.length) throw new Error('sem-resultado');
  const a = pick(fresh);
  const img = await fetchImage(`https://www.artic.edu/iiif/2/${a.image_id}/full/1200,/0/default.jpg`);
  return { ...img, key: 'aic:' + a.id, credit: `${short(a.title, 40)} — ${short(a.artist_title || 'autor desconhecido', 30)} · Art Institute of Chicago (domínio público)` };
}

async function fromNasa(query, used) {
  const data = await getJson(`https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image&page=${1 + rand(3)}`);
  const items = (data.collection?.items || []).filter((it) => it.links?.[0]?.href && !used.has('nasa:' + it.data?.[0]?.nasa_id));
  if (!items.length) throw new Error('sem-resultado');
  const it = pick(items);
  const href = it.links[0].href;
  let img;
  try { img = await fetchImage(href.replace('~thumb', '~medium')); } catch { img = await fetchImage(href); }
  return { ...img, key: 'nasa:' + it.data[0].nasa_id, credit: `Imagem: NASA · ${short(it.data[0].title || '', 45)}` };
}

async function fromPexels(query, used) {
  const key = process.env.PEXELS_API_KEY;
  const page = 1 + rand(5);
  const data = await getJson(
    `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=40&page=${page}`,
    { Authorization: key },
  );
  const fresh = (data.photos || []).filter((p) => !used.has('pexels:' + p.id));
  if (!fresh.length) throw new Error('sem-resultado');
  const p = pick(fresh);
  const img = await fetchImage(p.src.large2x || p.src.large);
  return { ...img, key: 'pexels:' + p.id, credit: `Foto: ${p.photographer} / Pexels` };
}

async function fromUnsplash(query, used) {
  const key = process.env.UNSPLASH_ACCESS_KEY;
  const q = query ? `&query=${encodeURIComponent(query)}` : '';
  const data = await getJson(`https://api.unsplash.com/photos/random?content_filter=high&count=10${q}`, {
    Authorization: `Client-ID ${key}`,
  });
  const fresh = (Array.isArray(data) ? data : [data]).filter((p) => !used.has('unsplash:' + p.id));
  if (!fresh.length) throw new Error('sem-resultado');
  const p = pick(fresh);
  const img = await fetchImage(p.urls.regular);
  return { ...img, key: 'unsplash:' + p.id, credit: `Foto: ${p.user?.name || 'autor'} / Unsplash` };
}

async function fromLoremFlickr(tags, used) {
  for (let i = 0; i < 4; i++) {
    const img = await fetchImage(`https://loremflickr.com/1200/800/${encodeURIComponent(tags)}?lock=${rand(1e6)}`);
    if (used.has(img.finalUrl)) continue;
    return { ...img, key: img.finalUrl, credit: 'Foto: Flickr (via loremflickr.com)' };
  }
  throw new Error('repetida');
}

async function fromPicsum(used) {
  for (let i = 0; i < 4; i++) {
    const img = await fetchImage(`https://picsum.photos/1200/800?random=${rand(1e6)}`);
    if (used.has(img.finalUrl)) continue;
    return { ...img, key: img.finalUrl, credit: 'Foto: Lorem Picsum (Unsplash)' };
  }
  throw new Error('repetida');
}

async function firstOk(tries) {
  let lastErr;
  for (const fn of tries) {
    try { return await fn(); } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('sem-foto');
}

/** Foto aleatória de um tema. Tenta as fontes em ordem e cai para a seguinte se uma falhar. */
export async function randomPhoto(theme, used) {
  let t = THEMES[theme] ? theme : 'surpresa';
  if (t === 'surpresa') t = pick(THEME_KEYS.filter((k) => k !== 'surpresa'));
  const th = THEMES[t];
  const q = th.q ? pick(th.q) : null;
  const tries = [];
  if (th.src === 'imgflip') tries.push(() => fromImgflip(used));
  if (th.src === 'aic') tries.push(() => fromArtInstitute(used), () => fromCommons('oil painting museum', used));
  if (th.src === 'nasa') tries.push(() => fromNasa(q, used), () => fromCommons(q, used));
  if (th.src === 'commons') {
    if (process.env.PEXELS_API_KEY) tries.push(() => fromPexels(q, used));
    tries.push(() => fromCommons(q, used), () => fromCommons(pick(th.q), used));
    if (process.env.UNSPLASH_ACCESS_KEY) tries.push(() => fromUnsplash(q, used));
  }
  tries.push(() => fromLoremFlickr((q || t).split(' ')[0], used), () => fromPicsum(used));
  const img = await firstOk(tries);
  return { ...img, theme: t };
}

/** Busca por palavra-chave. */
export async function searchPhoto(q, used) {
  const clean = String(q || '').normalize('NFC').replace(/[^\p{L}\p{N} -]/gu, '').trim().slice(0, 40);
  if (!clean) throw new Error('sem-resultado');
  const tries = [];
  if (process.env.PEXELS_API_KEY) tries.push(() => fromPexels(clean, used));
  if (process.env.UNSPLASH_ACCESS_KEY) tries.push(() => fromUnsplash(clean, used));
  tries.push(() => fromCommons(clean, used));
  tries.push(() => fromLoremFlickr(clean.replace(/\s+/g, ','), used));
  return firstOk(tries);
}
