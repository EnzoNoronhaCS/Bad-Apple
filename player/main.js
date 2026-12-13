const BIN_URL = "../data/badapple.bin";
const HEADER_SIZE = 19;
const SAMPLES = 200;
const MAX_CIRCLES = 40;
const CLEAN_PERIOD = 4;
const TRAIL_SECONDS = 1.5;
const TOP_TERMS = 10;
const JUMP = 0.25;
const PAPER = "#f5f5f2";
const INK = "#0b0b0b";
const TAU = Math.PI * 2;

const $ = (id) => document.getElementById(id);
const canvas = $("plane");
const ctx = canvas.getContext("2d");
const bar = $("bar");
const seekInput = $("seek");
const calc = $("calc");
const audio = $("audio");

let data, fps, imgW, imgH, total, K, M, duration, offsets, cosT, sinT;
let mode = "clean";
let audioSeen = -1;
let audioSeenAt = 0;
let dragging = false;
let dpr = 1;
const view = { w: 0, h: 0, cx: 0, cy: 0, s: 1 };
let cached = { index: -1 };
let trail = [];
let shownFrame = -1;

function audioReady() {
  if (audio.readyState >= 1) return Promise.resolve();
  return new Promise((ok, fail) => {
    audio.addEventListener("loadedmetadata", ok, { once: true });
    audio.addEventListener("error", () => fail(new Error(`${audio.getAttribute("src")}: não carregou`)), { once: true });
  });
}

async function load() {
  const ready = audioReady();
  const res = await fetch(BIN_URL);
  if (!res.ok) throw new Error(`${BIN_URL}: HTTP ${res.status}`);
  data = new DataView(await res.arrayBuffer());
  const magic = String.fromCharCode(data.getUint8(0), data.getUint8(1), data.getUint8(2), data.getUint8(3));
  if (magic !== "BAFX" || data.getUint8(4) !== 1) throw new Error("o arquivo não é BAFX v1");
  fps = data.getFloat32(5, true);
  imgW = data.getUint16(9, true);
  imgH = data.getUint16(11, true);
  total = data.getUint32(13, true);
  K = data.getUint16(17, true);
  M = (K - 1) / 2;
  duration = total / fps;

  offsets = new Uint32Array(total);
  let pos = HEADER_SIZE;
  for (let i = 0; i < total; i++) {
    offsets[i] = pos;
    pos += 2 + data.getUint16(pos, true) * (1 + 8 * K);
  }
  if (pos !== data.byteLength) throw new Error("o tamanho do arquivo não bate com o índice de quadros");

  cosT = new Float64Array(SAMPLES * K);
  sinT = new Float64Array(SAMPLES * K);
  for (let s = 0; s < SAMPLES; s++) {
    for (let j = 0; j < K; j++) {
      const a = ((j - M) * TAU * s) / SAMPLES;
      cosT[s * K + j] = Math.cos(a);
      sinT[s * K + j] = Math.sin(a);
    }
  }
  await ready;
}

function frameAt(index) {
  if (cached.index === index) return cached;
  let pos = offsets[index];
  const n = data.getUint16(pos, true);
  pos += 2;
  const contours = [];
  const path = new Path2D();
  for (let c = 0; c < n; c++) {
    const hole = data.getUint8(pos) & 1;
    pos += 1;
    const re = new Float64Array(K);
    const im = new Float64Array(K);
    for (let j = 0; j < K; j++) {
      re[j] = data.getFloat32(pos, true);
      im[j] = data.getFloat32(pos + 4, true);
      pos += 8;
    }
    const order = [];
    for (let j = 0; j < K; j++) if (j !== M) order.push(j);
    order.sort((a, b) => Math.hypot(re[b], im[b]) - Math.hypot(re[a], im[a]));
    contours.push({ hole, re, im, order });

    for (let s = 0; s < SAMPLES; s++) {
      let x = 0;
      let y = 0;
      const row = s * K;
      for (let j = 0; j < K; j++) {
        const co = cosT[row + j];
        const si = sinT[row + j];
        x += re[j] * co - im[j] * si;
        y += re[j] * si + im[j] * co;
      }
      if (s === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
  }
  cached = { index, contours, path };
  return cached;
}

function chain(c, t) {
  let x = c.re[M];
  let y = c.im[M];
  const links = [];
  const count = Math.min(MAX_CIRCLES, c.order.length);
  for (let i = 0; i < count; i++) {
    const j = c.order[i];
    const a = (j - M) * t;
    const co = Math.cos(a);
    const si = Math.sin(a);
    const r = Math.hypot(c.re[j], c.im[j]);
    const nx = x + c.re[j] * co - c.im[j] * si;
    const ny = y + c.re[j] * si + c.im[j] * co;
    links.push({ x, y, r, nx, ny });
    x = nx;
    y = ny;
  }
  return { links, pen: { x, y } };
}

const sx = (x) => view.cx + x * view.s;
const sy = (y) => view.cy - y * view.s;

function resize() {
  dpr = window.devicePixelRatio || 1;
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  canvas.width = Math.round(view.w * dpr);
  canvas.height = Math.round(view.h * dpr);
  view.cx = view.w / 2;
  view.cy = view.h / 2 + 20;
  const aspect = imgW / imgH;
  view.s = Math.min((view.w - 48) / (2 * aspect), (view.h - 88) / 2);
}

function drawGrid() {
  const left = -view.cx / view.s;
  const right = (view.w - view.cx) / view.s;
  const top = view.cy / view.s;
  const bottom = -(view.h - view.cy) / view.s;
  const step = 0.25;

  ctx.lineWidth = 1;
  for (let v = Math.ceil(left / step) * step; v <= right; v += step) {
    const major = Math.abs(v / 0.5 - Math.round(v / 0.5)) < 1e-6;
    ctx.strokeStyle = `rgba(255,255,255,${major ? 0.16 : 0.07})`;
    const px = Math.round(sx(v)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, view.h);
    ctx.stroke();
  }
  for (let v = Math.ceil(bottom / step) * step; v <= top; v += step) {
    const major = Math.abs(v / 0.5 - Math.round(v / 0.5)) < 1e-6;
    ctx.strokeStyle = `rgba(255,255,255,${major ? 0.16 : 0.07})`;
    const py = Math.round(sy(v)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(view.w, py);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.beginPath();
  ctx.moveTo(0, Math.round(sy(0)) + 0.5);
  ctx.lineTo(view.w, Math.round(sy(0)) + 0.5);
  ctx.moveTo(Math.round(sx(0)) + 0.5, 0);
  ctx.lineTo(Math.round(sx(0)) + 0.5, view.h);
  ctx.stroke();

  const aspect = imgW / imgH;
  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.strokeRect(Math.round(sx(-aspect)) + 0.5, Math.round(sy(1)) + 0.5, Math.round(2 * aspect * view.s), Math.round(2 * view.s));

  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.font = "10px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (let v = Math.ceil(left / 0.5) * 0.5; v <= right; v += 0.5) {
    if (Math.abs(v) > 1e-6) ctx.fillText(v.toFixed(1), sx(v), sy(0) + 4);
  }
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let v = Math.ceil(bottom / 0.5) * 0.5; v <= top; v += 0.5) {
    if (Math.abs(v) > 1e-6) ctx.fillText(v.toFixed(1), sx(0) - 5, sy(v));
  }
}

function drawChain(links, circleAlpha, armAlpha) {
  const circles = new Path2D();
  const arms = new Path2D();
  for (const l of links) {
    const r = l.r * view.s;
    circles.moveTo(sx(l.x) + r, sy(l.y));
    circles.arc(sx(l.x), sy(l.y), r, 0, TAU);
    arms.moveTo(sx(l.x), sy(l.y));
    arms.lineTo(sx(l.nx), sy(l.ny));
  }
  ctx.strokeStyle = `rgba(255,255,255,${circleAlpha})`;
  ctx.stroke(circles);
  ctx.strokeStyle = `rgba(255,255,255,${armAlpha})`;
  ctx.stroke(arms);
}

function drawTrail(time) {
  for (let i = 1; i < trail.length; i++) {
    const age = time - trail[i].t;
    ctx.strokeStyle = `rgba(255,255,255,${Math.max(0, 1 - age / TRAIL_SECONDS)})`;
    ctx.beginPath();
    ctx.moveTo(sx(trail[i - 1].x), sy(trail[i - 1].y));
    ctx.lineTo(sx(trail[i].x), sy(trail[i].y));
    ctx.stroke();
  }
}

function smoothTime() {
  const t = audio.currentTime;
  if (audio.paused) return t;
  const now = performance.now();
  if (t !== audioSeen) {
    audioSeen = t;
    audioSeenAt = now;
  }
  return t + Math.min((now - audioSeenAt) / 1000, 0.25);
}

function setPlaying(on) {
  if (!on) return audio.pause();
  if (audio.ended) audio.currentTime = 0;
  audio.play().catch((err) => console.warn("o navegador recusou tocar o áudio:", err.name));
}

function showPlayState() {
  const on = !audio.paused;
  $("play").textContent = on ? "❚❚" : "▶";
  $("play").setAttribute("aria-label", on ? "Pausar" : "Tocar");
}

function seek(t) {
  audio.currentTime = Math.min(Math.max(t, 0), duration);
  audioSeen = -1;
  trail = [];
}

function setMode(next) {
  mode = next;
  $("mode-clean").setAttribute("aria-pressed", String(mode === "clean"));
  $("mode-chaos").setAttribute("aria-pressed", String(mode === "chaos"));
  trail = [];
}

const clockText = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const signed = (v, digits, width) => ((v < 0 ? "−" : "+") + Math.abs(v).toFixed(digits)).padStart(width);

function updateCalc(frame, time, index, pen) {
  $("s-frame").textContent = `${String(index).padStart(4)} / ${total - 1}`;
  $("s-time").textContent = `${time.toFixed(2).padStart(6)} s`;
  $("s-contours").textContent = String(frame.contours.length).padStart(3);
  $("s-harm").textContent = `${M}  (${K} termos)`;
  $("s-pen").textContent = pen ? `x ${signed(pen.x, 4, 8)}  y ${signed(pen.y, 4, 8)}` : "—";

  if (index === shownFrame) return;
  shownFrame = index;
  const rows = [];
  const c = frame.contours[0];
  if (c) {
    for (const j of c.order.slice(0, TOP_TERMS)) {
      const r = Math.hypot(c.re[j], c.im[j]);
      const phase = (Math.atan2(c.im[j], c.re[j]) * 180) / Math.PI;
      rows.push(`<tr><td>${signed(j - M, 0, 4)}</td><td>${r.toFixed(5)}</td><td>${signed(phase, 1, 7)}°</td></tr>`);
    }
  }
  $("terms").innerHTML = rows.join("");
}

function draw() {
  const time = smoothTime();
  const index = Math.min(Math.floor(audio.currentTime * fps), total - 1);
  const frame = frameAt(index);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, view.w, view.h);

  ctx.setTransform(dpr * view.s, 0, 0, -dpr * view.s, dpr * view.cx, dpr * view.cy);
  ctx.fillStyle = INK;
  ctx.fill(frame.path, "evenodd");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.globalCompositeOperation = "difference";
  drawGrid();

  let pen = null;
  ctx.lineWidth = 1;
  if (mode === "clean" && frame.contours.length) {
    const result = chain(frame.contours[0], (TAU * time) / CLEAN_PERIOD);
    pen = result.pen;
    const last = trail[trail.length - 1];
    if (last && Math.hypot(pen.x - last.x, pen.y - last.y) > JUMP) trail = [];
    if (!trail.length || time > trail[trail.length - 1].t) trail.push({ x: pen.x, y: pen.y, t: time });
    while (trail.length && time - trail[0].t > TRAIL_SECONDS) trail.shift();
    drawChain(result.links, 0.3, 0.55);
    ctx.lineWidth = 2;
    drawTrail(time);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(sx(pen.x), sy(pen.y), 3, 0, TAU);
    ctx.fill();
  } else if (mode === "chaos") {
    const t = TAU * time * fps;
    frame.contours.forEach((c, i) => {
      const result = chain(c, t);
      if (i === 0) pen = result.pen;
      drawChain(result.links, 0.14, 0.3);
    });
  }
  ctx.globalCompositeOperation = "source-over";

  $("time").textContent = clockText(time);
  if (!dragging) seekInput.value = time;
  if (!calc.hidden) updateCalc(frame, time, index, pen);

  requestAnimationFrame(draw);
}

let idleTimer;
function wake() {
  bar.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!bar.matches(":hover") && !dragging) bar.classList.add("idle");
  }, 2500);
}

function toggleCalc(open) {
  calc.hidden = !open;
  $("calc-toggle").setAttribute("aria-pressed", String(open));
  shownFrame = -1;
}

function bindUi() {
  $("play").addEventListener("click", () => setPlaying(audio.paused));
  for (const type of ["play", "pause", "ended"]) audio.addEventListener(type, showPlayState);
  $("mode-clean").addEventListener("click", () => setMode("clean"));
  $("mode-chaos").addEventListener("click", () => setMode("chaos"));
  $("calc-toggle").addEventListener("click", () => toggleCalc(calc.hidden));
  $("calc-close").addEventListener("click", () => toggleCalc(false));

  document.addEventListener("mousedown", (e) => {
    if (e.target.closest("button")) e.preventDefault();
  });

  seekInput.max = duration;
  $("duration").textContent = clockText(duration);
  seekInput.addEventListener("pointerdown", () => (dragging = true));
  seekInput.addEventListener("input", () => seek(Number(seekInput.value)));
  window.addEventListener("pointerup", () => (dragging = false));

  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.code === "Space" && !e.target.closest("button")) {
      e.preventDefault();
      setPlaying(audio.paused);
    } else if (e.key === "c" || e.key === "C") {
      setMode(mode === "clean" ? "chaos" : "clean");
    }
    wake();
  });
  window.addEventListener("mousemove", wake);
  window.addEventListener("resize", resize);

  const head = $("calc-head");
  let grab = null;
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const box = calc.getBoundingClientRect();
    grab = { dx: e.clientX - box.left, dy: e.clientY - box.top };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", (e) => {
    if (!grab) return;
    const box = calc.getBoundingClientRect();
    const left = Math.min(Math.max(e.clientX - grab.dx, 0), window.innerWidth - box.width);
    const top = Math.min(Math.max(e.clientY - grab.dy, 0), window.innerHeight - 40);
    calc.style.left = `${left}px`;
    calc.style.top = `${top}px`;
    calc.style.right = "auto";
  });
  head.addEventListener("pointerup", () => (grab = null));
}

load()
  .then(() => {
    resize();
    bindUi();
    wake();
    $("loading").classList.add("done");
    requestAnimationFrame(draw);
  })
  .catch((err) => {
    const box = $("loading");
    box.classList.add("error");
    $("loading-text").textContent = `não consegui carregar os dados: ${err.message}. Rode converter/convert.py e sirva a raiz do projeto com python -m http.server 8000.`;
  });
