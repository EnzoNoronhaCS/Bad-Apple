const BIN_URL = "../data/badapple.bin";
const HEADER_SIZE = 19;
const SAMPLES = 200;
const MAX_CIRCLES = 40;
const CLEAN_PERIOD = 4;
const TOP_TERMS = 10;
const JUMP = 0.25;
const SPOT_RADIUS = 220;
const STORAGE_KEY = "badapple-fourier-colors";
const TAU = Math.PI * 2;

const PRESETS = [
  { name: "preto e branco", ink: "#0b0b0b", paper: "#f5f5f2" },
  { name: "negativo", ink: "#f5f5f2", paper: "#0b0b0b" },
  { name: "sépia", ink: "#3a2618", paper: "#e9dcc3" },
  { name: "cianotipia", ink: "#f0ead8", paper: "#1f4a7a" },
  { name: "fósforo", ink: "#6cf08f", paper: "#07120a" },
];

const $ = (id) => document.getElementById(id);
const canvas = $("plane");
const ctx = canvas.getContext("2d");
const bar = $("bar");
const seekInput = $("seek");
const calc = $("calc");
const audio = $("audio");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let data, fps, imgW, imgH, total, K, M, duration, offsets, cosT, sinT;
let mode = "clean";
let audioSeen = -1;
let audioSeenAt = 0;
let dragging = false;
let dpr = 1;
const view = { w: 0, h: 0, cx: 0, cy: 0, s: 1 };
let cachedFrame = { index: -1 };
let cachedPath = { index: -1, n: -1 };
let trail = [];
let shownFrame = -1;
let shownN = -1;
const pointer = { x: 0, y: 0, active: false };
const settings = { ink: PRESETS[0].ink, paper: PRESETS[0].paper, n: 1, trailSeconds: 1.5, trailOpacity: 0.9 };
let mid = { r: 128, g: 128, b: 128 };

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
  if (cachedFrame.index === index) return cachedFrame;
  let pos = offsets[index];
  const n = data.getUint16(pos, true);
  pos += 2;
  const contours = [];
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
  }
  cachedFrame = { index, contours };
  return cachedFrame;
}

function silhouette(frame, n) {
  if (cachedPath.index === frame.index && cachedPath.n === n) return cachedPath.path;
  const path = new Path2D();
  for (const { re, im } of frame.contours) {
    for (let s = 0; s < SAMPLES; s++) {
      let x = 0;
      let y = 0;
      const row = s * K;
      for (let j = M - n; j <= M + n; j++) {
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
  cachedPath = { index: frame.index, n, path };
  return path;
}

function* termsInUse(c, n) {
  for (const j of c.order) if (Math.abs(j - M) <= n) yield j;
}

function chain(c, t, n) {
  let x = c.re[M];
  let y = c.im[M];
  const links = [];
  for (const j of termsInUse(c, n)) {
    if (links.length === MAX_CIRCLES) break;
    const a = (j - M) * t;
    const co = Math.cos(a);
    const si = Math.sin(a);
    const nx = x + c.re[j] * co - c.im[j] * si;
    const ny = y + c.re[j] * si + c.im[j] * co;
    links.push({ x, y, r: Math.hypot(c.re[j], c.im[j]), nx, ny });
    x = nx;
    y = ny;
  }
  return { links, pen: { x, y } };
}

const sx = (x) => view.cx + x * view.s;
const sy = (y) => view.cy - y * view.s;
const tone = (a) => `rgba(${mid.r},${mid.g},${mid.b},${a})`;

function resize() {
  dpr = window.devicePixelRatio || 1;
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  canvas.width = Math.round(view.w * dpr);
  canvas.height = Math.round(view.h * dpr);
  view.cx = view.w / 2;
  view.cy = view.h / 2 + 19;
  const aspect = imgW / imgH;
  view.s = Math.min((view.w - 48) / (2 * aspect), (view.h - 86) / 2);
}

function drawGrid() {
  const left = -view.cx / view.s;
  const right = (view.w - view.cx) / view.s;
  const top = view.cy / view.s;
  const bottom = -(view.h - view.cy) / view.s;
  const step = 0.25;
  const isMajor = (v) => Math.abs(v / 0.5 - Math.round(v / 0.5)) < 1e-6;

  ctx.lineWidth = 1;
  const minor = new Path2D();
  const major = new Path2D();
  for (let v = Math.ceil(left / step) * step; v <= right; v += step) {
    const px = Math.round(sx(v)) + 0.5;
    const p = isMajor(v) ? major : minor;
    p.moveTo(px, 0);
    p.lineTo(px, view.h);
  }
  for (let v = Math.ceil(bottom / step) * step; v <= top; v += step) {
    const py = Math.round(sy(v)) + 0.5;
    const p = isMajor(v) ? major : minor;
    p.moveTo(0, py);
    p.lineTo(view.w, py);
  }
  ctx.strokeStyle = tone(0.16);
  ctx.stroke(minor);
  ctx.strokeStyle = tone(0.32);
  ctx.stroke(major);

  ctx.strokeStyle = tone(0.75);
  ctx.beginPath();
  ctx.moveTo(0, Math.round(sy(0)) + 0.5);
  ctx.lineTo(view.w, Math.round(sy(0)) + 0.5);
  ctx.moveTo(Math.round(sx(0)) + 0.5, 0);
  ctx.lineTo(Math.round(sx(0)) + 0.5, view.h);
  ctx.stroke();

  const aspect = imgW / imgH;
  ctx.strokeStyle = tone(0.45);
  ctx.strokeRect(Math.round(sx(-aspect)) + 0.5, Math.round(sy(1)) + 0.5, Math.round(2 * aspect * view.s), Math.round(2 * view.s));

  ctx.fillStyle = tone(0.9);
  ctx.font = "10px 'IBM Plex Mono', ui-monospace, monospace";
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

function drawSpotlight() {
  if (!pointer.active || bar.classList.contains("idle")) return;
  const g = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, SPOT_RADIUS);
  g.addColorStop(0, tone(0.13));
  g.addColorStop(1, tone(0));
  ctx.fillStyle = g;
  ctx.fillRect(pointer.x - SPOT_RADIUS, pointer.y - SPOT_RADIUS, SPOT_RADIUS * 2, SPOT_RADIUS * 2);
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
  ctx.lineWidth = 1;
  ctx.strokeStyle = tone(circleAlpha);
  ctx.stroke(circles);
  ctx.strokeStyle = tone(armAlpha);
  ctx.stroke(arms);
}

function drawTrail(time) {
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  for (let i = 1; i < trail.length; i++) {
    const fade = 1 - (time - trail[i].t) / settings.trailSeconds;
    ctx.strokeStyle = tone(Math.max(0, fade) * settings.trailOpacity);
    ctx.beginPath();
    ctx.moveTo(sx(trail[i - 1].x), sy(trail[i - 1].y));
    ctx.lineTo(sx(trail[i].x), sy(trail[i].y));
    ctx.stroke();
  }
}

function drawPen(pen) {
  ctx.fillStyle = "#d8432a";
  ctx.beginPath();
  ctx.arc(sx(pen.x), sy(pen.y), 3.5, 0, TAU);
  ctx.fill();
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

const hexToRgb = (hex) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });
const isHex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

function setColors(ink, paper, save = true) {
  if (!isHex(ink) || !isHex(paper)) return;
  settings.ink = ink;
  settings.paper = paper;
  const a = hexToRgb(ink);
  const b = hexToRgb(paper);
  mid = { r: Math.round((a.r + b.r) / 2), g: Math.round((a.g + b.g) / 2), b: Math.round((a.b + b.b) / 2) };
  document.documentElement.style.setProperty("--ink", ink);
  document.documentElement.style.setProperty("--paper", paper);
  $("ink").value = ink;
  $("paper").value = paper;
  if (!save) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ink, paper }));
  } catch {}
}

function loadColors() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved) return setColors(saved.ink, saved.paper, false);
  } catch {}
  setColors(settings.ink, settings.paper, false);
}

const clockText = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const signed = (v, digits, width) => ((v < 0 ? "−" : "+") + Math.abs(v).toFixed(digits)).padStart(width);

function updateCalc(frame, time, index, pen) {
  $("s-frame").textContent = `${String(index).padStart(4)} / ${total - 1}`;
  $("s-time").textContent = `${time.toFixed(2).padStart(6)} s`;
  $("s-contours").textContent = String(frame.contours.length).padStart(3);
  $("s-harm").textContent = `${String(settings.n).padStart(2)} de ${M}  (${String(2 * settings.n + 1).padStart(2)} termos)`;
  $("s-pen").textContent = pen ? `x ${signed(pen.x, 4, 8)}  y ${signed(pen.y, 4, 8)}` : "—";

  if (index === shownFrame && settings.n === shownN) return;
  shownFrame = index;
  shownN = settings.n;
  const body = $("terms");
  body.replaceChildren();
  const c = frame.contours[0];
  if (!c) return;
  let count = 0;
  for (const j of termsInUse(c, settings.n)) {
    if (count++ === TOP_TERMS) break;
    const r = Math.hypot(c.re[j], c.im[j]);
    const phase = (Math.atan2(c.im[j], c.re[j]) * 180) / Math.PI;
    const row = body.insertRow();
    row.insertCell().textContent = signed(j - M, 0, 4);
    row.insertCell().textContent = r.toFixed(5);
    row.insertCell().textContent = `${signed(phase, 1, 7)}°`;
  }
}

function draw() {
  const time = smoothTime();
  const index = Math.min(Math.floor(audio.currentTime * fps), total - 1);
  const frame = frameAt(index);
  const n = settings.n;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = settings.paper;
  ctx.fillRect(0, 0, view.w, view.h);
  drawSpotlight();

  ctx.setTransform(dpr * view.s, 0, 0, -dpr * view.s, dpr * view.cx, dpr * view.cy);
  ctx.fillStyle = settings.ink;
  ctx.fill(silhouette(frame, n), "evenodd");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  drawGrid();

  let pen = null;
  if (mode === "clean" && frame.contours.length) {
    const result = chain(frame.contours[0], (TAU * time) / CLEAN_PERIOD, n);
    pen = result.pen;
    const last = trail[trail.length - 1];
    if (last && Math.hypot(pen.x - last.x, pen.y - last.y) > JUMP) trail = [];
    if (!trail.length || time > trail[trail.length - 1].t) trail.push({ x: pen.x, y: pen.y, t: time });
    while (trail.length && time - trail[0].t > settings.trailSeconds) trail.shift();
    drawChain(result.links, 0.55, 0.85);
    drawTrail(time);
    drawPen(pen);
  } else if (mode === "chaos") {
    const t = TAU * time * fps;
    frame.contours.forEach((c, i) => {
      const result = chain(c, t, n);
      if (i === 0) pen = result.pen;
      drawChain(result.links, 0.3, 0.5);
    });
  }

  $("time").textContent = clockText(time);
  if (!dragging) seekInput.value = time;
  if (!calc.classList.contains("closed")) updateCalc(frame, time, index, pen);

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
  calc.classList.toggle("closed", !open);
  $("calc-toggle").setAttribute("aria-pressed", String(open));
  shownFrame = -1;
}

function showPane(name) {
  $("pane-math").hidden = name !== "math";
  $("pane-settings").hidden = name !== "settings";
  $("tab-math").setAttribute("aria-pressed", String(name === "math"));
  $("tab-settings").setAttribute("aria-pressed", String(name === "settings"));
  shownFrame = -1;
}

function bindRange(id, format, apply) {
  const input = $(id);
  const out = $(`${id}-out`);
  const update = () => {
    apply(Number(input.value));
    out.textContent = format(Number(input.value));
  };
  input.addEventListener("input", update);
  update();
}

function bindSettings() {
  const harmonics = $("harmonics");
  harmonics.max = M;
  harmonics.value = M;
  bindRange("harmonics", (v) => `${String(v).padStart(2)}/${M}`, (v) => {
    settings.n = v;
    trail = [];
  });
  bindRange("trail-length", (v) => `${v.toFixed(1)} s`, (v) => (settings.trailSeconds = v));
  bindRange("trail-opacity", (v) => `${Math.round(v * 100)}%`, (v) => (settings.trailOpacity = v));

  $("ink").addEventListener("input", (e) => setColors(e.target.value, settings.paper));
  $("paper").addEventListener("input", (e) => setColors(settings.ink, e.target.value));

  for (const p of PRESETS) {
    const button = document.createElement("button");
    button.type = "button";
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = `linear-gradient(135deg, ${p.ink} 50%, ${p.paper} 50%)`;
    button.append(swatch, p.name);
    button.addEventListener("click", () => setColors(p.ink, p.paper));
    $("presets").append(button);
  }
}

function bindMagnetic() {
  if (reducedMotion) return;
  for (const el of document.querySelectorAll(".magnetic")) {
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = `translate(${(x * 8).toFixed(1)}px, ${(y * 5).toFixed(1)}px)`;
    });
    el.addEventListener("pointerleave", () => (el.style.transform = ""));
  }
}

function bindUi() {
  $("play").addEventListener("click", () => setPlaying(audio.paused));
  for (const type of ["play", "pause", "ended"]) audio.addEventListener(type, showPlayState);
  $("mode-clean").addEventListener("click", () => setMode("clean"));
  $("mode-chaos").addEventListener("click", () => setMode("chaos"));
  $("calc-toggle").addEventListener("click", () => toggleCalc(calc.classList.contains("closed")));
  $("calc-close").addEventListener("click", () => toggleCalc(false));
  $("tab-math").addEventListener("click", () => showPane("math"));
  $("tab-settings").addEventListener("click", () => showPane("settings"));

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
  window.addEventListener("pointermove", (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    wake();
  });
  document.documentElement.addEventListener("pointerleave", () => (pointer.active = false));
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
    calc.style.left = `${Math.min(Math.max(e.clientX - grab.dx, 0), window.innerWidth - box.width)}px`;
    calc.style.top = `${Math.min(Math.max(e.clientY - grab.dy, 0), window.innerHeight - 40)}px`;
    calc.style.right = "auto";
  });
  head.addEventListener("pointerup", () => (grab = null));

  bindSettings();
  bindMagnetic();
}

loadColors();
load()
  .then(() => {
    resize();
    bindUi();
    wake();
    $("loading").classList.add("done");
    requestAnimationFrame(draw);
  })
  .catch((err) => {
    $("loading").classList.add("error");
    $("loading-text").textContent = `não consegui carregar os dados: ${err.message}. Rode converter/convert.py e sirva a raiz do projeto com python -m http.server 8000.`;
  });
