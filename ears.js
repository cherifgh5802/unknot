// Microphone, playback and the listening model.
let ctx;
export const audio = () => { ctx ??= new AudioContext(); if (ctx.state === 'suspended') ctx.resume(); return ctx; };
export const RATE = 16000;

/* ---------- small dry clicks, nothing melodic ---------- */
let clicks = localStorage.getItem('unknot-clicks') !== 'off';
export const clicksOn = () => clicks;
export const toggleClicks = () => { clicks = !clicks; localStorage.setItem('unknot-clicks', clicks ? 'on' : 'off'); };
const CUES = { tap: [900, .02, .1], start: [520, .05, .16], stop: [360, .05, .16], knot: [170, .07, .28], untie: [700, .045, .18] };
export function cue(name, delay = 0) {
  if (!clicks) return;
  const c = audio(), [f, len, vol] = CUES[name], n = Math.ceil(c.sampleRate * len * 2), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * len * .3));
  const s = c.createBufferSource(), q = c.createBiquadFilter(), a = c.createGain(); s.buffer = b; q.type = 'lowpass'; q.frequency.value = f * 1.6; a.gain.value = vol;
  s.connect(q).connect(a).connect(c.destination); s.start(c.currentTime + delay);
}

/* ---------- playback ---------- */
let playing;
export function hush() { const p = playing; playing = null; if (p) { try { p.src?.stop(); } catch {} if (p.speech) speechSynthesis.cancel(); p.end(); } }
function run(buffer, from = 0, to = buffer.duration, onTime) {
  hush();
  return new Promise((end) => {
    const c = audio(), src = c.createBufferSource(), g = c.createGain(), t0 = c.currentTime + .03, len = Math.max(.05, to - from), me = playing = { src, end };
    src.buffer = buffer; src.connect(g).connect(c.destination);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(1, t0 + .012); g.gain.setValueAtTime(1, t0 + len - .012); g.gain.linearRampToValueAtTime(0, t0 + len);
    src.start(t0, Math.max(0, from), len); src.onended = () => { if (playing === me) { playing = null; end(); } };
    if (onTime) { const f = () => { if (playing === me) { onTime(from + c.currentTime - t0); requestAnimationFrame(f); } }; f(); }
  });
}
const cache = new Map();
export async function playClip(name, from, to, onTime) {
  if (!cache.has(name)) {
    const r = await fetch(`audio/${name}.mp3`); if (!r.ok) throw new Error('clip');
    cache.set(name, await audio().decodeAudioData(await r.arrayBuffer()));
  }
  return run(cache.get(name), from, to, onTime);
}
export function playPcm(pcm, from, to) {
  const b = audio().createBuffer(1, pcm.length, RATE); let top = 0; for (const s of pcm) top = Math.max(top, Math.abs(s));
  const k = Math.min(8, .85 / (top || 1)); b.copyToChannel(pcm.map((s) => s * k), 0);
  return run(b, from, Math.min(to ?? b.duration, b.duration));
}
const englishVoice = () => globalThis.speechSynthesis?.getVoices().find((v) => /^en/i.test(v.lang));
globalThis.speechSynthesis?.getVoices();
export const canSpeak = () => !!englishVoice();
export function speak(text) {
  hush();
  return new Promise((end) => { const u = new SpeechSynthesisUtterance(text), me = playing = { speech: true, end }; u.voice = englishVoice(); u.lang = u.voice.lang; u.rate = .92; u.onend = u.onerror = () => { if (playing === me) { playing = null; end(); } }; speechSynthesis.speak(u); });
}

/* ---------- microphone ---------- */
const TAP = URL.createObjectURL(new Blob([`registerProcessor('tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(2048); this.n = 0; }
  process([i]) { if (i[0]) for (const s of i[0]) { this.b[this.n++] = s; if (this.n === 2048) { this.port.postMessage(this.b.slice()); this.n = 0; } } return true; } })`], { type: 'text/javascript' }));
let tapReady;
// Averages neighbouring samples on the way down to 16 kHz, so high hiss does not fold into the voice.
function shrink(chunks, rate) {
  const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0)); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  if (rate === RATE) return all;
  const k = rate / RATE, out = new Float32Array(all.length / k | 0);
  for (let i = 0; i < out.length; i++) { const a = i * k, b = Math.min(all.length, a + Math.max(1, k)); let s = 0, w = 0; for (let j = a | 0; j < b; j++) { const p = Math.min(j + 1, b) - Math.max(j, a); s += all[j] * p; w += p; } out[i] = s / w; }
  return out;
}
export async function openMic({ onLevel, onLost }) {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('insecure'), { name: 'Insecure' });
  const c = audio();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  try { await (tapReady ??= c.audioWorklet.addModule(TAP)); } catch (e) { tapReady = null; stream.getTracks().forEach((t) => t.stop()); throw e; }
  const src = c.createMediaStreamSource(stream), tap = new AudioWorkletNode(c, 'tap'), mute = c.createGain(); mute.gain.value = 0;
  src.connect(tap).connect(mute).connect(c.destination);
  const chunks = []; let open = true, floor = .006;
  tap.port.onmessage = ({ data }) => {
    if (!open) return; chunks.push(data);
    let s = 0; for (const x of data) s += x * x; const rms = Math.sqrt(s / data.length);
    floor = Math.min(.03, rms < floor ? floor * .8 + rms * .2 : floor * 1.004); // the room's own noise
    onLevel(rms, rms > Math.max(.009, floor * 2.6));
  };
  stream.getAudioTracks()[0].onended = () => open && onLost();
  return {
    pcm: () => shrink(chunks, c.sampleRate),
    close() { open = false; tap.port.onmessage = null; src.disconnect(); tap.disconnect(); stream.getTracks().forEach((t) => { t.onended = null; t.stop(); }); },
  };
}

/* ---------- the listening model ---------- */
let worker, jobs = new Map(), id = 0;
export const model = { ready: false, progress: 0, onChange() {} };
function boot() {
  if (worker) return worker;
  worker = new Worker('stt-worker.js', { type: 'module' });
  worker.onerror = () => { jobs.forEach((j) => j.reject(new Error('worker'))); jobs.clear(); worker.terminate(); worker = null; model.ready = false; };
  worker.onmessage = ({ data }) => {
    if (data.progress) { model.progress = data.progress; model.onChange(); }
    if (data.ready) { model.ready = true; model.onChange(); }
    const j = jobs.get(data.id); if (!j) return;
    jobs.delete(data.id); data.error ? j.reject(new Error(data.error)) : j.resolve(data);
  };
  return worker;
}
export const warm = () => boot().postMessage({});
export const hear = (pcm) => new Promise((resolve, reject) => { const w = boot(); jobs.set(++id, { resolve, reject }); w.postMessage({ id, pcm }); });
export const isKept = async () => { try { const c = await caches.open('transformers-cache'); return (await c.keys()).some((r) => r.url.includes('wav2vec2') && r.url.endsWith('.onnx')); } catch { return false; } };
