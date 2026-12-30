// The baker's twine: a real wave runs along it, and knots can be tied into it and undone.
const still = matchMedia('(prefers-reduced-motion: reduce)');
export function twine(canvas, { above, below, onPick }) {
  const g = canvas.getContext('2d'), N = 160, y = new Float32Array(N), v = new Float32Array(N);
  let W = 0, H = 0, thick = 11, knots = [], level = 0, phase = 0, live = false, frame = 0, last = 0, hover = -1;
  const size = () => {
    const r = canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height; thick = W < 720 ? 8 : 11; canvas.width = W * d; canvas.height = H * d; g.setTransform(d, 0, 0, d, 0, 0); draw(); wake();
  };
  const mid = () => H / 2;
  const at = (x) => { const p = Math.max(0, Math.min(N - 1.001, x / W * (N - 1))), i = p | 0; return y[i] + (y[i + 1] - y[i]) * (p - i); };
  const spread = () => Math.min(H * .15, W / (knots.length + 1) / 3.1, 30);

  // One line through every knot. Each knot is a loop up followed by a loop down.
  function route() {
    const pts = [], R0 = spread(); let x = -20;
    const flat = (to) => { for (; x < to; x += 4) pts.push([x, mid() + at(x)]); };
    for (const k of knots) {
      const R = R0 * k.size, w = R * 1.5, c = k.x * W; flat(c - w / 2);
      if (R > thick * .95) for (let i = 0; i <= 72; i++) {
        const f = i / 72, a = f * 4 * Math.PI, dir = f < .5 ? -1 : 1;
        pts.push([c + (f - .5) * w + R * Math.sin(a), mid() + at(c) + dir * R * (1 - Math.cos(a)) * .86]);
      }
      x = Math.max(x, c + w / 2);
    }
    flat(W + 24); return pts;
  }
  function draw() {
    if (!W) return;
    g.clearRect(0, 0, W, H);
    g.fillStyle = below; g.beginPath(); g.moveTo(0, H + 1);
    for (let x = 0; x <= W + 6; x += 6) g.lineTo(x, mid() + at(x));
    g.lineTo(W + 6, H + 1); g.fill();
    // even steps along the path, drawn in order so later strands cross over earlier ones
    const raw = route(), step = thick * .92, pts = [raw[0]]; let need = step;
    for (let i = 1; i < raw.length; i++) {
      let [ax, ay] = raw[i - 1]; const [bx, by] = raw[i]; let d = Math.hypot(bx - ax, by - ay);
      while (d >= need) { ax += (bx - ax) * need / d; ay += (by - ay) * need / d; pts.push([ax, ay]); d = Math.hypot(bx - ax, by - ay); need = step; }
      need -= d;
    }
    for (let i = 1; i < pts.length - 2; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], [cx, cy] = pts[i + 2], d = Math.hypot(bx - ax, by - ay) || 1, tx = (bx - ax) / d, ty = (by - ay) / d;
      const stroke = (c, w, o) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(ax - tx * o, ay - ty * o); g.lineTo(bx, by); g.lineTo(bx + (cx - bx) * .12, by + (cy - by) * .12); g.stroke(); };
      stroke('#17233f', thick + 5, 0); stroke('#fff', thick, 1.5);
      const h = thick / 2, s = thick * .3; g.strokeStyle = '#d32438'; g.lineWidth = thick * .42; g.beginPath();
      g.moveTo(ax - ty * h - tx * s, ay + tx * h - ty * s); g.lineTo(ax + ty * h + tx * s, ay - tx * h + ty * s); g.stroke();
    }
    knots.forEach((k, i) => { if (k.on || i === hover) {
      const px = k.x * W, py = mid() + at(px) + spread() * 2 + 14; g.fillStyle = '#fff'; g.beginPath(); g.moveTo(px, py); g.lineTo(px - 8, py + 11); g.lineTo(px + 8, py + 11); g.fill();
    } });
  }
  function tick(now) {
    const dt = Math.min(2.2, (now - last) / 16.7 || 1); last = now;
    phase += .2 * dt;
    let energy = 0; const calm = still.matches;
    for (let s = 0; s < 3; s++) {
      if (live) y[0] = calm ? 0 : Math.sin(phase + s * .11) * level * H * .3; else y[0] *= .8;
      for (let i = 1; i < N - 1; i++) v[i] = (v[i] + (y[i - 1] + y[i + 1] - 2 * y[i]) * .3) * (live ? .9985 : .985);
      for (let i = 1; i < N - 1; i++) y[i] = Math.max(-H * .36, Math.min(H * .36, y[i] + v[i]));
      y[N - 1] = y[N - 2] * .5;
    }
    for (const a of y) energy = Math.max(energy, Math.abs(a));
    let moving = false;
    for (const k of knots) { const d = k.goal - k.size; if (Math.abs(d) > .004) { k.size += calm ? d : d * Math.min(1, .11 * dt); moving = true; } else k.size = k.goal; }
    draw();
    frame = live || moving || energy > .25 ? requestAnimationFrame(tick) : 0;
  }
  const wake = () => { if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } };
  const hit = (e) => { const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, reach = Math.max(24, spread() * 1.8); return knots.findIndex((k) => k.goal && Math.abs(k.x * W - x) < reach); };
  let px = 0, py = 0;
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, yy = e.clientY - r.top, h = hit(e);
    if (h !== hover) { hover = h; canvas.style.cursor = h >= 0 ? 'pointer' : ''; wake(); }
    // brushing across the string plucks it
    if (!live && !still.matches && (py - mid()) * (yy - mid()) < 0 && Math.abs(x - px) < 200) { const i = Math.round(x / W * (N - 1)), f = Math.max(-26, Math.min(26, (yy - py) * 1.2)); for (let j = -6; j <= 6; j++) if (y[i + j] !== undefined) y[i + j] += f * Math.cos(j / 7 * Math.PI / 2); wake(); }
    px = x; py = yy;
  });
  canvas.addEventListener('pointerleave', () => { hover = -1; canvas.style.cursor = ''; wake(); });
  canvas.addEventListener('click', (e) => { const i = hit(e); if (i >= 0) onPick?.(i); });
  new ResizeObserver(size).observe(canvas); size();
  return {
    listen(on) { live = on; level = 0; if (on) knots = []; wake(); },
    level(l) { level = l; },
    knots(list) { knots = list.map((k) => ({ x: k.x, size: 0, goal: k.tied ? 1 : 0, on: false })); wake(); },
    keep: () => knots.map((k) => ({ x: k.x, tied: !!k.goal })),
    untie(i) { if (knots[i]) { knots[i].goal = 0; knots[i].on = false; wake(); } },
    point(i) { knots.forEach((k, j) => { k.on = i === j; }); wake(); },
    nudge() { if (still.matches) return; for (let i = 1; i < 30; i++) y[i] += Math.sin(i / 30 * Math.PI) * 24; wake(); },
  };
}
