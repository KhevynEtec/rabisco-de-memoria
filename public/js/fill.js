// Balde de tinta: lê e pinta só pixels da camada do dono. A borda da camada é parede,
// então a tinta nunca vaza para a faixa vizinha.

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * @param ctx contexto da camada (tamanho da faixa)
 * @param x,y ponto local
 * @param color '#rrggbb'
 * @param alpha 0..1
 * @param tol 0..100
 * @param mode 'area' (contígua) | 'cor' (toda cor semelhante)
 */
export function floodFill(ctx, x, y, color, alpha, tol, mode) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const i0 = (y * w + x) * 4;
  const sr = d[i0], sg = d[i0 + 1], sb = d[i0 + 2], sa = d[i0 + 3];
  const [fr, fg, fb] = hexToRgb(color);
  const fa = Math.round(alpha * 255);
  const t = Math.round(tol * 2.55);

  const match = (i) => {
    const a = d[i + 3];
    // Pixels transparentes valem pela transparência, não pela cor guardada.
    if (sa === 0 && a === 0) return true;
    return Math.abs(d[i] - sr) <= t && Math.abs(d[i + 1] - sg) <= t &&
      Math.abs(d[i + 2] - sb) <= t && Math.abs(a - sa) <= t;
  };

  const mask = new Uint8Array(w * h);
  if (mode === 'cor') {
    for (let p = 0, i = 0; p < w * h; p++, i += 4) if (match(i)) mask[p] = 1;
  } else {
    const stack = [x, y];
    while (stack.length) {
      const cy = stack.pop();
      let cx = stack.pop();
      let p = cy * w + cx;
      while (cx >= 0 && !mask[p] && match(p * 4)) { cx--; p--; }
      cx++; p++;
      let up = false, down = false;
      while (cx < w && !mask[p] && match(p * 4)) {
        mask[p] = 1;
        if (cy > 0) {
          const q = p - w;
          if (!mask[q] && match(q * 4)) { if (!up) { stack.push(cx, cy - 1); up = true; } } else up = false;
        }
        if (cy < h - 1) {
          const q = p + w;
          if (!mask[q] && match(q * 4)) { if (!down) { stack.push(cx, cy + 1); down = true; } } else down = false;
        }
        cx++; p++;
      }
    }
  }

  // Pinta a área e avança 1 px por baixo das bordas suavizadas, para não sobrar halo.
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (mask[p] === 1) {
      d[i] = fr; d[i + 1] = fg; d[i + 2] = fb; d[i + 3] = fa;
      continue;
    }
    const px = p % w;
    const near = (px > 0 && mask[p - 1] === 1) || (px < w - 1 && mask[p + 1] === 1) ||
      (p >= w && mask[p - w] === 1) || (p < w * (h - 1) && mask[p + w] === 1);
    if (!near) continue;
    // pixel existente por cima da tinta nova
    const a1 = d[i + 3] / 255;
    const a2 = fa / 255;
    const ao = a1 + a2 * (1 - a1);
    if (ao <= 0) continue;
    d[i] = Math.round((d[i] * a1 + fr * a2 * (1 - a1)) / ao);
    d[i + 1] = Math.round((d[i + 1] * a1 + fg * a2 * (1 - a1)) / ao);
    d[i + 2] = Math.round((d[i + 2] * a1 + fb * a2 * (1 - a1)) / ao);
    d[i + 3] = Math.round(ao * 255);
  }
  ctx.putImageData(img, 0, 0);
}
