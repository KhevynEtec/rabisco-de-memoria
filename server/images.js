// Busca de fotos: banco de fotos por tema (Pexels/Unsplash com chave; loremflickr/picsum sem chave),
// busca por palavra, URL colada e validação de uploads.
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';

export const MAX_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export const THEMES = {
  animais: { en: 'animal', tags: 'animal' },
  comida: { en: 'food', tags: 'food' },
  lugares: { en: 'landscape', tags: 'landscape' },
  objetos: { en: 'everyday object', tags: 'object' },
  arte: { en: 'classic painting', tags: 'painting' },
  veiculos: { en: 'vehicle', tags: 'car' },
  plantas: { en: 'plant', tags: 'plant' },
  surpresa: { en: null, tags: null },
};
export const THEME_KEYS = Object.keys(THEMES);

const UA = 'RabiscoDeMemoria/0.1 (+jogo de desenho)';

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

async function fromPexels(query, used) {
  const key = process.env.PEXELS_API_KEY;
  const page = 1 + rand(5);
  const data = await getJson(
    `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=40&page=${page}`,
    { Authorization: key },
  );
  const fresh = (data.photos || []).filter((p) => !used.has('pexels:' + p.id));
  if (!fresh.length) throw new Error('sem-resultado');
  const p = fresh[rand(fresh.length)];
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
  const p = fresh[rand(fresh.length)];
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

/** Foto aleatória de um tema. Tenta as fontes em ordem e cai para a seguinte se uma falhar. */
export async function randomPhoto(theme, used) {
  let t = THEMES[theme] ? theme : 'surpresa';
  if (t === 'surpresa') t = THEME_KEYS.filter((k) => k !== 'surpresa')[rand(THEME_KEYS.length - 1)];
  const th = THEMES[t];
  const tries = [];
  if (process.env.PEXELS_API_KEY) tries.push(() => fromPexels(th.en, used));
  if (process.env.UNSPLASH_ACCESS_KEY) tries.push(() => fromUnsplash(th.en, used));
  tries.push(() => fromLoremFlickr(th.tags, used));
  tries.push(() => fromPicsum(used));
  let lastErr;
  for (const fn of tries) {
    try { return await fn(); } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('sem-foto');
}

/** Busca por palavra-chave. */
export async function searchPhoto(q, used) {
  const clean = String(q || '').normalize('NFC').replace(/[^\p{L}\p{N} -]/gu, '').trim().slice(0, 40);
  if (!clean) throw new Error('sem-resultado');
  const tries = [];
  if (process.env.PEXELS_API_KEY) tries.push(() => fromPexels(clean, used));
  if (process.env.UNSPLASH_ACCESS_KEY) tries.push(() => fromUnsplash(clean, used));
  tries.push(() => fromLoremFlickr(clean.replace(/\s+/g, ','), used));
  let lastErr;
  for (const fn of tries) {
    try { return await fn(); } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('sem-resultado');
}
