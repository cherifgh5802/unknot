import { LINES, SOUNDS } from './content.js';
import { TIMES } from './voice-times.js';
import { parse, align, pace, sounds, squeeze, FRAME } from './score.js';
import { twine } from './twine.js';
import * as ears from './ears.js';
const { cue, hush, model, audio } = ears;

const $ = (s) => document.querySelector(s);
const stage = $('#stage'), lineEl = $('#line'), where = $('#where'), statusEl = $('#status'), actions = $('#actions'), bench = $('#bench');
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null && k !== false)); return n; };
const button = (text, onclick, cls = 'link') => el('button', { type: 'button', textContent: text, className: cls, onclick });
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('unknot-' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('unknot-' + k, JSON.stringify(v)); } catch {} } };
const bare = (w) => w.shown.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const PER_ROUND = 3, MAX_SECONDS = 40, OWN_WORDS = 40;

const string = twine($('#twine'), { below: '#223f9c', onPick: (i) => openKnot(i) });

/* ---------- what is on stage ---------- */
let mode = 'everyday', kind = 'lines'; // kind: lines | own | drill
let round = [], current, state = 'ready', knots = [], drillSound = null, picked = -1;
const seen = {};
function nextLine() {
  const all = LINES[mode], used = (seen[mode] ??= []);
  if (used.length >= all.length) used.splice(0, used.length - 1);
  const free = all.filter(([id]) => !used.includes(id)), [id, text] = free[Math.random() * free.length | 0];
  used.push(id); return { id, text, words: parse(text) };
}
function set(s) { state = s; stage.dataset.state = s; }
const say = (html) => { statusEl.innerHTML = html; };
const showActions = (...b) => actions.replaceChildren(...b.filter(Boolean));

function drawLine(item = current, results) {
  lineEl.className = 'line' + (item.words.length > 14 ? ' long' : '');
  let k = 0;
  lineEl.replaceChildren(...item.words.map((w, i) => {
    const r = results?.[i], bad = r && r.status !== 'clear';
    const n = el(bad ? 'button' : 'span', { className: 'w' + (r ? ' ' + r.status : ''), textContent: w.shown });
    if (bad) { const at = k++; n.type = 'button'; n.ariaExpanded = 'false'; n.dataset.knot = at; n.ariaLabel = `${w.shown}, ${r.status === 'missing' ? 'not heard' : `heard as ${r.heard}`}`; n.onclick = () => openKnot(at); }
    return n;
  }));
}
// Sets each word as wide as the time it was given, compared with the speaker's own average.
function stretch(results) {
  const said = results.filter((r) => r.from >= 0 && r.to > r.from); if (said.length < 3) return;
  const per = (r) => (r.t1 - r.t0) / (r.key.length + 1), mean = said.reduce((s, r) => s + per(r), 0) / said.length;
  requestAnimationFrame(() => requestAnimationFrame(() => results.forEach((r, i) => { if (r.from >= 0) lineEl.children[i]?.style.setProperty('--wide', Math.round(Math.max(68, Math.min(140, 100 + (per(r) / mean - 1) * 62))) + '%'); })));
}

function ready() {
  stop(); set('ready'); string.knots([]); bench.replaceChildren(); picked = -1;
  if (kind === 'own' && !current) return askOwn();
  if (!current) current = nextLine();
  drawLine();
  where.textContent = kind === 'drill' ? 'Eight words. Leave a short gap between them.' : round.length ? `Line ${round.length + 1} of ${PER_ROUND}` : '';
  say(!round.length && kind !== 'drill' ? 'Your browser will ask for the microphone. Nothing you say leaves this device.' : kind === 'drill' ? SOUNDS[drillSound][1] : 'Read it at your normal pace.');
  showActions(button(kind === 'drill' ? 'Read the words' : 'Start reading', start, 'go'), hearButton(),
    kind === 'lines' ? button('Another line', another) : kind === 'own' ? button('Change the words', () => { current = null; ready(); }) : button('Back to lines', () => pickMode('everyday')));
}
function another() { if (kind !== 'lines') return; cue('tap'); current = nextLine(); ready(); string.nudge(); }
function askOwn() {
  where.textContent = ''; const box = el('textarea', { className: 'own', maxLength: 400, placeholder: 'Type or paste something you need to say', value: store.get('own', '') }); box.ariaLabel = 'Your own words';
  lineEl.className = 'line'; lineEl.replaceChildren(box);
  const use = button('Use these words', () => { const words = parse(box.value); if (words.length < 2) { say('Write at least two English words first.'); box.focus(); return; } store.set('own', box.value); current = { id: null, text: words.map((w) => w.shown).join(' '), words }; round = []; ready(); }, 'go');
  const count = () => { const n = parse(box.value).length; say(n > OWN_WORDS ? `That’s ${n} words. Keep it to ${OWN_WORDS} so you can read it in one go.` : `Up to ${OWN_WORDS} words. ${n ? `You have ${n}.` : ''}`); use.disabled = n > OWN_WORDS; };
  box.oninput = count; count(); showActions(use); box.focus({ preventScroll: true });
}
function pickMode(m) {
  mode = m; kind = m === 'own' ? 'own' : 'lines'; round = []; current = null; drillSound = null;
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === m)); ready();
}
document.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { cue('tap'); pickMode(b.dataset.mode); }; });

/* ---------- hearing a good reading ---------- */
function hearButton() {
  if (!current.id && kind !== 'drill' && !ears.canSpeak()) return null;
  let halt = false;
  const b = button('Hear it first', async () => {
    if (b.dataset.on) { halt = true; return hush(); }
    halt = false; b.dataset.on = 1; b.textContent = 'Stop';
    const words = [...lineEl.children], light = (i) => words.forEach((w, j) => w.classList.toggle('on', i === j));
    try {
      if (kind === 'drill') { for (let i = 0; i < words.length && !halt && b.isConnected; i++) { light(i); await ears.playClip('word-' + current.words[i].key); } }
      else if (current.id) await ears.playClip(current.id, 0, undefined, (t) => light(TIMES[current.id].findIndex(([a, z]) => t >= a && t < z + .08)));
      else await ears.speak(current.text);
    } catch { say('That voice clip did not load. Check your connection and try again.'); }
    if (b.isConnected) light(-1); delete b.dataset.on; b.textContent = 'Hear it first';
  });
  return b;
}
function hearWord(item, i) {
  const key = item.words[i].key, t = item.id && TIMES[item.id]?.[i];
  if (t) return ears.playClip(item.id, t[0] - .04, t[1] + .06);
  if (kind === 'drill' || Object.values(SOUNDS).some((s) => s[2].includes(key))) return ears.playClip('word-' + key);
  return ears.speak(item.words[i].shown);
}
const canHear = (item, i) => !!item.id || ears.canSpeak() || Object.values(SOUNDS).some((s) => s[2].includes(item.words[i].key));

/* ---------- listening ---------- */
let mic, turn = 0, timer;
function stop() { turn++; clearInterval(timer); mic?.close(); mic = null; hush(); string.listen(false); }

/* Records until the speaker finishes. Resolves with the recording, or null when cancelled. */
async function listen(words, { onStart, onWords, quietAfter = 2600, giveUp = 12000 }) {
  stop(); const me = turn; audio();
  const now = () => performance.now(); let began, spokeAt = 0, lastVoice = 0, voiced = 0, finish, lost = false;
  const opened = await ears.openMic({
    onLevel(l, isVoice) { string.level(Math.min(1, l * 7)); if (isVoice && began && now() - began > 180) { voiced++; lastVoice = now(); if (voiced > 1) spokeAt ||= lastVoice; } },
    onLost() { lost = true; finish?.(); },
  });
  if (me !== turn) { opened.close(); return null; }
  mic = opened; began = lastVoice = now(); string.listen(true); onStart?.();
  const done = new Promise((r) => { finish = r; }); listen.finish = finish;
  // Each stretch of speech is checked once, in the pause after it, and the results are joined.
  const chunks = []; let reached = false, busy = null, checked = 0, upTo = 0, upToAt = 0;
  const look = (t, commit) => {
    const pcm = mic.pcm(), from = upTo; checked = t; if (commit) { upTo = pcm.length; upToAt = t; }
    busy = analyse(pcm.subarray(from), from).then((h) => {
      if (me !== turn) return; if (commit) chunks.push(h);
      const all = join(commit ? chunks : [...chunks, h]), a = align(all.logp, all.frames, words, true);
      reached = a.reached >= words.length || (a.reached === words.length - 1 && a.words.at(-1).status === 'clear'); if (mic) onWords?.(a.words, a.reached);
    }).catch(() => { failed = true; }).finally(() => { busy = null; });
  };
  let failed = false;
  timer = setInterval(() => {
    const t = now(), secs = (t - began) / 1000; listen.onClock?.(secs, !!spokeAt);
    if (secs > MAX_SECONDS || (!spokeAt && t - began > giveUp) || (spokeAt && t - lastVoice > (reached ? 700 : quietAfter))) return finish();
    if (!model.ready || busy || !spokeAt || lastVoice < upToAt) return;
    if (t - lastVoice > 340 && t - Math.max(began, upToAt) > 1000) look(t, true);
    else if (t - checked > 700 && (t - Math.max(spokeAt, upToAt)) / 1000 * costPerSecond < 1500) look(t, false); // mid-sentence, only when quick here
  }, 80);
  await done; if (me !== turn) return null;
  clearInterval(timer); const pcm = mic.pcm(); mic.close(); mic = null; string.listen(false); cue('stop');
  const heard = async () => {
    await busy; if (failed || !chunks.length) return null;
    if (lastVoice > upToAt - 100) chunks.push(await analyse(pcm.subarray(upTo), upTo));
    return join(chunks);
  };
  return { pcm, heard, spoke: !!spokeAt, lost };
}
const PAD = .2; // a little silence on both sides helps with the first and last sound
let costPerSecond = 700; // ms of work per second of speech, measured as we go
function join(parts) {
  if (parts.length === 1) return parts[0];
  const logp = new Float32Array(parts.reduce((n, p) => n + p.logp.length, 0)); let o = 0, f = 0;
  const starts = parts.map((p) => { logp.set(p.logp, o); o += p.logp.length; f += p.frames; return f - p.frames; });
  return { logp, frames: f, parts: parts.length, when: (x) => { let i = parts.length - 1; while (i && x < starts[i]) i--; return parts[i].when(x - starts[i]); } };
}
async function analyse(pcm, offset = 0) {
  const { pcm: tight, real } = squeeze(pcm), padded = new Float32Array(tight.length + PAD * 32000), t = performance.now(), warm = model.ready; padded.set(tight, PAD * 16000);
  const { logp, frames } = await ears.hear(padded);
  if (warm) costPerSecond = costPerSecond * .5 + (performance.now() - t) / (padded.length / 16000) * .5;
  return { logp, frames, when: (f) => offset / 16000 + real(f * FRAME - PAD) }; // frame number → seconds in the recording
}
async function judge(take, words) {
  const quick = await take.heard?.(); let h = quick ?? await analyse(take.pcm), a = align(h.logp, h.frames, words);
  // Short chunks lack context. Before calling anything a knot, listen to the whole reading in one go.
  if (quick?.parts > 1 && a.words.some((w) => w.status !== 'clear')) { say('Listening again to the tricky words.'); h = await analyse(take.pcm); a = align(h.logp, h.frames, words); }
  const { when } = h;
  a.words.forEach((w) => { if (w.from >= 0) { w.t0 = when(w.from); w.t1 = when(w.to) + FRAME; w.start = Math.max(0, w.t0 - .06); w.end = w.t1 + .1; } });
  return a.words;
}
function waiting(text) {
  model.onChange = () => {
    if (state !== 'working' && !bench.dataset.busy) return;
    say(model.ready ? text : model.progress >= 1 ? 'Setting up the listening model. This only takes a moment.' : `Your reading is safe. Downloading the listening model, once only (95 MB): ${Math.round(model.progress * 100)}%<span class="bar"><i style="transform:scaleX(${model.progress})"></i></span>`);
  }; model.onChange();
}

async function start() {
  if (state === 'asking' || state === 'listening' || state === 'working') return;
  hush(); set('asking'); bench.replaceChildren(); picked = -1; string.knots([]); drawLine(); ears.warm();
  say('Allow the microphone when your browser asks.'); showActions(button('Cancel', ready));
  scrollTo({ top: 0 });
  let take;
  try {
    take = await listen(current.words, {
      onStart() {
        cue('start'); set('listening');
        const go = button('I’m done', () => listen.finish(), 'go live'); showActions(go, button('Start over', ready)); go.focus({ preventScroll: true });
        let shown = ''; listen.onClock = (secs, spoke) => { const t = spoke ? `Listening. ${Math.floor(secs)} s` : secs > 5 ? 'Nothing heard yet. Move closer, or check that the right microphone is on.' : 'Go ahead, read it out loud.'; if (t !== shown) say(shown = t); };
      },
      onWords(ws, reached) { ws.forEach((w, i) => lineEl.children[i]?.classList.toggle('on', i < reached || (i === reached && w.status === 'clear'))); },
      quietAfter: kind === 'drill' ? 4000 : 2600,
    });
  } catch (e) { return micProblem(e); }
  if (!take) return;
  if (take.lost) return problem('The microphone was disconnected', 'Plug it back in, then read the line again.');
  if (!take.spoke) return problem('No voice reached the microphone', 'Check that it isn’t muted and that your computer or phone is using the right one. Then move closer and try again.');
  check(take);
}
async function check(take) {
  const me = turn; set('working'); waiting('Checking what came through.'); showActions(button('Cancel', ready));
  let words;
  try { words = await judge(take, current.words); } catch (e) {
    if (me !== turn) return; console.error(e);
    return problem(navigator.onLine === false ? 'You’re offline' : 'The listening model did not load', 'Your reading is still here. Check your connection, then check it again.', 'Check my reading again', () => check({ pcm: take.pcm }));
  }
  if (me !== turn) return;
  const share = words.filter((w) => w.status === 'clear').length / words.length;
  if (share === 0 || (kind !== 'drill' && words.length > 4 && share <= .2)) return problem('That didn’t sound like this line', 'We heard a voice, but almost none of these words. Read the line on the screen, a little slower.');
  result({ item: current, words, pcm: take.pcm });
}

function problem(title, text, action = 'Try again', run = start, extra) {
  stop(); set('error'); drawLine(); string.knots([]);
  say(`<b>${title}</b>`); showActions(); bench.replaceChildren(el('div', { className: 'full' }, el('p', { textContent: text }), extra, el('div', { className: 'actions' }, button(action, run, 'go'), button('Back', ready))));
}
function micProblem(e) {
  const list = (...s) => el('ol', { className: 'steps' }, ...s.map((t) => el('li', { textContent: t })));
  if (e.name === 'Insecure') return problem('This address can’t use a microphone', 'Browsers only allow it on secure pages. Open the site with https, or on localhost.');
  if (e.name === 'NotAllowedError' || e.name === 'SecurityError') return problem('The microphone is blocked', 'Unknot can’t hear you until you allow it:', 'Try again', start, list('Select the icon to the left of the address bar.', 'Find Microphone and choose Allow.', 'Come back here and try again.'));
  if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return problem('No microphone found', 'Connect one, or switch one on in your sound settings, then try again.');
  if (e.name === 'NotReadableError' || e.name === 'AbortError') return problem('Another app is using the microphone', 'Close calls or recorders that may be holding it, then try again.');
  console.error(e); return problem('The microphone did not start', 'Reload the page and try again. If it keeps happening, try another browser.');
}

/* ---------- one result ---------- */
function tie(list) { // [{ take, i }] → knots spread along the string where they happened
  knots = list; const n = list.length;
  const xs = list.map(({ take, i }, k) => take.at ? take.at(i) : (k + 1) / (n + 1));
  const gap = Math.min(.9 / Math.max(1, n), .16); let last = -1;
  xs.forEach((x, k) => { x = Math.max(.09, Math.min(.91, x)); xs[k] = last = Math.max(x, last + gap); });
  const over = (xs.at(-1) ?? 0) - .91; if (over > 0) for (let k = n - 1, cap = .91; k >= 0; k--, cap -= gap) xs[k] = Math.min(xs[k], cap);
  string.knots(xs.map((x, k) => ({ x, tied: !list[k].untied }))); list.forEach((_, k) => k < 6 && cue('knot', .1 + k * .07));
}
const badOf = (take) => take.words.map((w, i) => ({ take, i })).filter(({ i }) => take.words[i].status !== 'clear');
function headline(words) {
  const ok = words.filter((w) => w.status === 'clear').length, bad = words.length - ok, p = pace(words);
  return `<b>${bad ? `${ok} of ${words.length} words came through.` : 'Every word came through.'}</b>${p ? ` ${p.wpm} words a minute.` : ''}${bad ? ' Choose a red word to untie it.' : ''}`;
}
function result(take) {
  const total = take.words.at(-1); take.at = (i) => { const w = take.words[i], end = total.end ?? take.pcm.length / 16000; return w.from >= 0 ? .06 + .88 * w.start / Math.max(end, 1) : (i + .5) / take.words.length; };
  set('result'); round.push(take); drawLine(take.item, take.words); stretch(take.words); tie(badOf(take)); say(headline(take.words));
  if (kind === 'drill') return drillResult(take);
  const last = kind === 'own' || round.length >= PER_ROUND;
  showActions(button(last ? 'See what to practise' : `Next line (${round.length + 1} of ${PER_ROUND})`, last ? report : () => { current = null; ready(); }, 'go'), playBack(take), button('Read it again', () => { round.pop(); ready(); }));
  $('.go').focus({ preventScroll: true });
}
const playBack = (take) => button('Hear yourself', () => ears.playPcm(take.pcm));

/* ---------- untying one word ---------- */
function markOpen(i) { picked = i; string.point(i); document.querySelectorAll('[data-knot]').forEach((n) => { n.ariaExpanded = String(+n.dataset.knot === i); }); }
function openKnot(i) {
  if (!['result', 'report'].includes(state) || !knots[i] || bench.dataset.busy) return;
  hush(); cue('tap'); markOpen(i);
  const { take, i: at, untied } = knots[i], w = take.words[at], word = bare(take.item.words[at]);
  const tip = SOUNDS[w.sound], note = el('p', { className: 'tip' });
  note.textContent = untied ? 'You untied this one.' : tip ? `The ${tip[0]} sound is the likely cause. ${tip[1]}` : w.status === 'missing' ? 'It may have been skipped, or swallowed by the word before it.' : 'Say it slowly, one part at a time.';
  const again = button(untied ? 'Say it again' : 'Say this word', () => retry(i, note, again), 'go small');
  bench.replaceChildren(
    el('div', { className: 'came' }, el('span', { textContent: `You read “${word}”. ${untied || w.heard ? 'This came through:' : ''}` }), el('strong', { textContent: untied || w.heard || 'Nothing came through' })),
    el('div', {}, note, el('div', { className: 'actions' }, again, w.from >= 0 && button('Hear yourself', () => ears.playPcm(take.pcm, w.start, w.end)), canHear(take.item, at) && button('Hear it said', () => hearWord(take.item, at).catch(() => { note.textContent = 'That voice clip did not load. Check your connection.'; })))));
  if (bench.getBoundingClientRect().bottom > innerHeight) bench.scrollIntoView({ block: 'end', behavior: 'smooth' });
}
async function retry(i, note, b) {
  if (bench.dataset.busy) return listen.finish?.();
  const { take, i: at } = knots[i], target = [take.item.words[at]], home = statusEl.innerHTML; bench.dataset.busy = 1;
  const lock = (on) => actions.querySelectorAll('button').forEach((x) => { x.disabled = on; }); lock(true);
  const end = () => { delete bench.dataset.busy; lock(false); say(home); if (b.isConnected) { b.disabled = false; b.textContent = 'Say it again'; b.classList.remove('live'); } };
  const layout = string.keep(), restore = () => string.knots(layout);
  try {
    const got = await listen(target, { onStart() { cue('start'); b.textContent = 'Done'; b.classList.add('live'); note.textContent = 'Say just the word.'; listen.onClock = null; }, quietAfter: 650, giveUp: 6000 });
    restore(); if (!got) return end();
    const me = turn; if (!got.spoke) { note.textContent = 'Nothing was heard. Move closer and say it again.'; markOpen(i); return end(); }
    b.classList.remove('live'); b.textContent = 'Checking'; b.disabled = true; waiting(home);
    const [w] = await judge(got, target); if (me !== turn) return end();
    end();
    if (w.status === 'clear' && w.exact) {
      knots[i].untied = w.heard; bench.querySelector('strong').textContent = w.heard; string.untie(i); layout[i].tied = false; cue('untie'); note.textContent = 'That came through. Knot untied.'; b.textContent = 'Say it once more';
      document.querySelectorAll(`[data-knot="${i}"]`).forEach((n) => { n.classList.remove('knot', 'missing'); n.classList.add('untied'); n.closest('li')?.classList.add('done'); });
    } else { if (w.heard) bench.querySelector('strong').textContent = w.heard; note.textContent = w.heard ? `Still tied: “${w.heard}” came through. ${SOUNDS[take.words[at].sound ?? w.sound]?.[1] ?? 'Try it slower.'}` : 'It was too faint to make out. Say it louder.'; markOpen(i); }
  } catch (e) { restore(); end(); if (/^(NotAllowed|NotFound|NotReadable|Security)/.test(e.name)) note.textContent = 'The microphone isn’t available any more. Allow it in your browser, then try again.'; else { console.error(e); note.textContent = 'That check did not work. Try again.'; } }
}

/* ---------- the round ---------- */
function tally(takes) { // how often each sound was tried, and how often it went wrong
  const t = {};
  for (const { words } of takes) for (const w of words) for (const s of new Set(sounds(w.key).map((x) => x.s).filter((s) => SOUNDS[s]))) { (t[s] ??= [0, 0])[1]++; if (w.sound === s) t[s][0]++; }
  return t;
}
function report() {
  stop(); set('report'); bench.replaceChildren(); picked = -1; where.textContent = '';
  const all = round.flatMap((t) => t.words), ok = all.filter((w) => w.status === 'clear').length, list = round.flatMap(badOf), t = tally(round);
  const paces = round.map((r) => pace(r.words)).filter(Boolean), wpm = paces.length ? Math.round(paces.reduce((s, p) => s + p.wpm * p.secs, 0) / paces.reduce((s, p) => s + p.secs, 0)) : null;
  const worst = Object.entries(t).filter(([, [m]]) => m).sort(([, a], [, b]) => b[0] - a[0] || b[0] / b[1] - a[0] / a[1])[0];
  if (!round.saved) {
    round.saved = true; const past = store.get('rounds', []); past.push({ at: Date.now(), ok, of: all.length, wpm }); store.set('rounds', past.slice(-12));
    const s = store.get('sounds', {}); for (const [k, [m, n]] of Object.entries(t)) { s[k] = [(s[k]?.[0] ?? 0) + m, (s[k]?.[1] ?? 0) + n]; } store.set('sounds', s); drawPast();
  }
  const h = el('h2', { className: 'statement', tabIndex: -1, textContent: list.length ? `${ok} of ${all.length} words came through` : 'Not a single knot' });
  lineEl.className = 'report'; lineEl.replaceChildren(h); h.focus({ preventScroll: true }); tie(list);
  const quick = wpm > 180 ? 'That’s fast. Slowing down gives each sound more room.' : wpm && wpm < 100 ? 'That’s slow and careful. Try your normal pace next.' : 'That’s a comfortable speaking pace.';
  say(`${wpm ? `You read at ${wpm} words a minute. ${quick}` : ''} ${worst ? `The <b>${worst[0]}</b> sound tied the most knots: ${worst[1][0]} of the ${plural(worst[1][1], 'word')} that use it.` : ''}`);
  const fresh = button(worst ? 'New round' : 'Start a new round', () => { round = []; current = null; ready(); }, worst ? 'link' : 'go');
  showActions(worst && button(`Practise ${worst[0]}`, () => drill(worst[0]), 'go'), fresh);
  if (list.length) bench.replaceChildren(knotList(list)); scrollTo({ top: 0, behavior: 'smooth' });
}
const knotList = (list) => el('ul', { className: 'knots full' }, ...list.map(({ take, i }, k) => {
  const w = take.words[i], b = el('button', { type: 'button', onclick: () => { openKnot(k); if (k === picked) bench.append(knotListAgain()); } }, el('b', { textContent: bare(take.item.words[i]) }), el('span', { textContent: w.heard ? ` came through as “${w.heard}”` : ' was not heard' }));
  b.dataset.knot = k; b.ariaExpanded = 'false'; return el('li', { className: knots[k]?.untied ? 'done' : '' }, b);
}));
const knotListAgain = () => { const l = knotList(knots); queueMicrotask(() => markOpen(picked)); return l; };

/* ---------- drills ---------- */
function drill(s) {
  kind = 'drill'; drillSound = s; round = []; document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', false));
  current = { id: null, text: SOUNDS[s][2].join(' '), words: SOUNDS[s][2].map((w) => ({ shown: w, key: w })) };
  cue('tap'); ready(); scrollTo({ top: 0, behavior: 'smooth' });
}
function drillResult(take) {
  const ok = take.words.filter((w) => w.status === 'clear').length, scores = store.get('drills', {}), before = scores[drillSound]; scores[drillSound] = ok; store.set('drills', scores);
  round = []; say(`<b>${ok} of 8 came through${before === undefined ? '' : `, ${before} of 8 last time`}.</b> ${ok >= 7 ? `Your ${drillSound} is getting across.` : 'Choose a red word to untie it, then read all eight again.'}`);
  showActions(button(ok >= 7 ? 'Back to lines' : 'Read them again', ok >= 7 ? () => pickMode('everyday') : ready, 'go'), playBack(take), ok >= 7 ? button('Read them again', ready) : button('Back to lines', () => pickMode('everyday'))); drawPast();
}

/* ---------- lower page ---------- */
function drawPast() {
  const s = store.get('sounds', {}), d = store.get('drills', {}), rounds = store.get('rounds', []);
  $('#grid').replaceChildren(...Object.keys(SOUNDS).map((k) => { const [m] = s[k] ?? [0], b = el('button', { type: 'button', onclick: () => drill(k), className: m && !(d[k] >= 7) ? 'tied' : '' }, k, el('small', { textContent: d[k] !== undefined ? `${d[k]} of 8` : m ? plural(m, 'knot') : '' })); b.ariaLabel = `Practise ${k}${m ? `, ${plural(m, 'knot')} so far` : ''}`; return b; }));
  $('#past').replaceChildren(...(rounds.length ? [el('h3', { textContent: 'Your last rounds' }), el('table', {}, el('thead', {}, el('tr', {}, ...['When', 'Came through', 'Words a minute'].map((x) => el('th', { textContent: x })))), el('tbody', {}, ...rounds.slice(-6).reverse().map((r) => el('tr', {}, el('td', { textContent: new Date(r.at).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) }), el('td', { textContent: `${r.ok} of ${r.of}` }), el('td', { textContent: r.wpm ?? 'Not measured' }))))), button('Clear my history', () => { ['rounds', 'sounds', 'drills'].forEach((k) => localStorage.removeItem('unknot-' + k)); drawPast(); })] : []));
}

/* ---------- keys, clicks toggle, first load ---------- */
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.closest('textarea, input, summary, a')) return;
  if (e.key === 'Escape' && ['asking', 'listening', 'working'].includes(state)) return ready();
  if (e.key === ' ' && !e.target.closest('button') && scrollY < innerHeight * .6) { const go = actions.querySelector('.go'); if (go) { e.preventDefault(); go.click(); } }
  if ((e.key === 'n' || e.key === 'N') && state === 'ready') another();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'listening') { ready(); say('Recording stopped because you left this page. Start again when you’re ready.'); } });
const clickBtn = $('.sound'), drawClicks = () => { clickBtn.ariaPressed = String(ears.clicksOn()); clickBtn.textContent = ears.clicksOn() ? 'Clicks on' : 'Clicks off'; };
clickBtn.onclick = () => { ears.toggleClicks(); drawClicks(); cue('tap'); }; drawClicks();
drawPast(); ready(); setTimeout(() => string.nudge(), 500);
ears.isKept().then((k) => k && ears.warm()); // already downloaded on an earlier visit
