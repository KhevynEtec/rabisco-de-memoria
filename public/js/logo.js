// O logo é um rabisco que se redesenha sozinho a cada visita, nunca igual.

function scribble(seedRand) {
  const R = seedRand;
  const pts = [];
  let x = 20 + R() * 30;
  let y = 30 + R() * 50;
  pts.push(`M${x.toFixed(1)} ${y.toFixed(1)}`);
  const n = 6 + Math.floor(R() * 3);
  for (let i = 0; i < n; i++) {
    const nx = 20 + ((i + 1) / n) * 170 + (R() - 0.5) * 20;
    const ny = 18 + R() * 74;
    const c1x = x + (R() - 0.3) * 70;
    const c1y = y + (R() - 0.5) * 90;
    const c2x = nx - (R() - 0.3) * 70;
    const c2y = ny + (R() - 0.5) * 90;
    pts.push(`C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${nx.toFixed(1)} ${ny.toFixed(1)}`);
    x = nx;
    y = ny;
  }
  return pts.join(' ');
}

export function drawLogos() {
  const d = scribble(Math.random);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('.logo-rabisco').forEach((svg, i) => {
    svg.innerHTML = `<path class="l-rosa" d="${d}" transform="translate(4 3)"/><path d="${d}"/>`;
    if (reduce || i > 0) return;
    svg.querySelectorAll('path').forEach((p, j) => {
      const len = p.getTotalLength();
      p.style.strokeDasharray = len;
      p.style.strokeDashoffset = len;
      p.style.animationDelay = j ? '0s' : '.15s';
      p.classList.add('desenhando');
    });
  });
}
