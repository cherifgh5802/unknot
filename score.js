// Compares what the listener model heard with what the line says.
const VOCAB = ['<pad>', '<s>', '</s>', '<unk>', '|', ...'ETAONIHSRDLUMWCFGYPBVK\'XJQZ'];
const N = VOCAB.length, BLANK = 0, GAP = 4, CODE = Object.fromEntries(VOCAB.map((c, i) => [c, i]));
export const FRAME = 0.02; // seconds per model frame

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ',,twenty,thirty,forty,fifty,sixty,seventy,eighty,ninety'.split(',');
function spell(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[n / 10 | 0] + (n % 10 ? ' ' + ONES[n % 10] : '');
  if (n < 1000) return ONES[n / 100 | 0] + ' hundred' + (n % 100 ? ' ' + spell(n % 100) : '');
  if (n < 1e6) return spell(n / 1000 | 0) + ' thousand' + (n % 1000 ? ' ' + spell(n % 1000) : '');
  return [...String(n)].map((d) => ONES[d]).join(' ');
}
// Splits a line into the words shown on screen and the letters to listen for.
export function parse(text) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’]/g, "'").replace(/(\d),(?=\d{3})/g, '$1')
    .replace(/\d+/g, (d) => spell(+d)).replace(/&/g, ' and ').split(/[\s\u2010-\u2015/-]+/)
    .map((shown) => ({ shown, key: shown.toLowerCase().replace(/[^a-z']/g, '').replace(/^'+|'+$/g, '') })).filter((w) => w.key);
}

const best = (lp, t) => { let b = 0; for (let i = 1; i < N; i++) if (lp[t * N + i] > lp[t * N + b]) b = i; return b; };

const EXTRA = 1.1;  // cost per frame of sound that belongs to no word
const SKIP = 15;    // cost of a word that was never said
// A word clears when its average letter cost stays below these. A changed consonant
// is what listeners trip on; vowel letters vary with spelling, so they get more room.
// The consonant limit is for the whole word, so one wrong letter is not averaged away.
const LIMIT_CONSONANT = 1.2, LIMIT_VOWEL = 1.1;
const SAME = 'sea see,week weak,threw through,hole whole,by buy bye,red read,to two too,flew flu,witch which,sun son,no know,right write,there their,for four fore,won one,ate eight,here hear,meet meat,be bee,our hour,knew new,wear where,wood would,blue blew,road rode,sail sale,tail tale,wait weight,way weigh,piece peace,plane plain,board bored,break brake,cell sell,mail male,pair pear,past passed,rain reign,role roll,son sun,steel steal,wheel weal,maid made,not knot,night knight,buy by'.split(',').map((g) => g.split(' '));
const sameSound = (a, b) => a === b || SAME.some((g) => g.includes(a) && g.includes(b));
const plain = (w) => w.replace(/tch/g, 'ch').replace(/ph/g, 'f').replace(/^wh/, 'w').replace(/^kn/, 'n').replace(/^wr/, 'r').replace(/dge/g, 'j').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c(?!h)/g, 'k').replace(/g(?=[ei])/g, 'j').replace(/z/g, 's').replace(/(.)\1/g, '$1').replace(/[\s']/g, '');
const bones = (w) => plain(w).replace(/[aeiouy]|(?<=[aeiou])[wh]/g, '');

/* Viterbi alignment. States: a rest before each word and after the last, then
   letter / pause-after-letter pairs. The rest soaks up silence, "um"s and repeats. */
export function align(lp, frames, words, partial = false) {
  const S = [], rest = [];
  words.forEach((w, k) => {
    rest.push(S.length); S.push({ rest: true, k });
    [...w.key.toUpperCase()].forEach((c, i) => { S.push({ c: CODE[c], k, i }); S.push({ blank: true, k, i }); });
  });
  rest.push(S.length); S.push({ rest: true, k: words.length });
  const M = S.length, back = new Int16Array(frames * M).fill(-1);
  let prev = new Float64Array(M).fill(-Infinity), cur = new Float64Array(M);
  rest.forEach((s, k) => { prev[s] = -SKIP * k; });
  for (let t = 0; t < frames; t++) {
    const top = lp[t * N + best(lp, t)], quiet = Math.max(lp[t * N + BLANK], lp[t * N + GAP]);
    for (let s = 0; s < M; s++) {
      const st = S[s]; let v = prev[s], from = s;
      const take = (p, cost = 0) => { if (p >= 0 && prev[p] - cost > v) { v = prev[p] - cost; from = p; } };
      if (st.rest) {
        if (st.k) { take(s - 1); take(s - 2); take(rest[st.k - 1], SKIP); }
      } else if (st.blank) take(s - 1);
      else { take(s - 1); if (st.i && S[s - 2].c !== st.c) take(s - 2); }
      const e = st.rest ? Math.max(quiet, top - EXTRA) : st.blank ? lp[t * N + BLANK] : lp[t * N + st.c];
      cur[s] = v + e; back[t * M + s] = from;
    }
    [prev, cur] = [cur, prev];
  }
  let s = M - 1;
  if (partial) { for (let i = 0; i < M; i++) if (prev[i] > prev[s]) s = i; }
  else for (const c of [M - 2, M - 3]) if (prev[c] > prev[s]) s = c;
  const reached = S[s].k, path = new Int16Array(frames);
  for (let t = frames - 1; t >= 0; t--) { path[t] = s; s = back[t * M + s]; }

  const out = words.map((w) => ({ ...w, letters: [...w.key].map(() => 0), from: -1, to: -1, cost: 0, heard: '' }));
  for (let t = 0; t < frames; t++) {
    const st = S[path[t]]; if (st.rest) continue;
    const w = out[st.k]; if (w.from < 0) w.from = t; if (st.c) w.to = t; // trailing blanks are silence
    const c = lp[t * N + best(lp, t)] - lp[t * N + (st.blank ? BLANK : st.c)];
    w.letters[st.i] += c; w.cost += c;
  }
  // What came through: the model's own best letters inside each word's stretch of time.
  out.forEach((w, k) => {
    const skipped = w.from < 0, before = out.slice(0, k).findLast((x) => x.to >= 0), next = out.slice(k + 1).find((x) => x.from >= 0);
    if (skipped && (partial || (k && out[k - 1].from < 0))) { w.status = 'missing'; return; }
    const a = before ? before.to + 1 : skipped ? 0 : Math.max(0, w.from - 8), b = next ? next.from : skipped ? frames : Math.min(frames, w.to + 9);
    let last = -1, text = '';
    for (let t = a; t < b; t++) { const c = best(lp, t); if (c !== last && c !== BLANK) text += VOCAB[c]; last = c; }
    // the stretch may brush a neighbour: keep the piece closest to the word
    const parts = text.split('|').filter(Boolean).map((p) => p.toLowerCase());
    let pick = '', d = Infinity;
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j <= Math.min(parts.length, i + 2); j++) {
      const p = parts.slice(i, j).join(' '), e = distance(p.replace(' ', ''), w.key) + (j - i - 1) * .5; if (e < d) { d = e; pick = p; }
    }
    w.heard = pick; w.cost /= w.key.length;
    // Sound was made where a skipped word belongs: it was said, but unrecognisable.
    if (skipped) { if (pick.length > 1 || pick === w.key) { w.status = 'knot'; w.from = a; w.to = b - 1; w.letters.fill(1); w.sound = soundOf(w); } else { w.heard = ''; w.status = 'missing'; } return; }
    w.status = !pick ? 'missing' : sameSound(pick.replace(' ', ''), w.key) || plain(pick) === plain(w.key) || (bones(pick) === bones(w.key) ? w.cost < LIMIT_VOWEL : w.cost * w.key.length < LIMIT_CONSONANT) ? 'clear' : 'knot';
    w.exact = !!pick && (sameSound(pick.replace(' ', ''), w.key) || bones(pick) === bones(w.key)); // every consonant arrived
    if (w.status === 'knot') w.sound = soundOf(w);
  });
  return { words: out, reached };
}
export function distance(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(row[j] + 1, n[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])); row = n; }
  return row[b.length];
}

// Which sound went wrong: group letters into spellings, find the costliest one.
const SPELL = [['tch', 'ch'], ['dge', 'j'], ['igh', 'i'], ['th', 'th'], ['sh', 'sh'], ['ch', 'ch'], ['ph', 'f'], ['wh', 'w'], ['ck', 'k'], ['qu', 'k'], ['kn', 'n'], ['wr', 'r'], ['ea', 'e'], ['ee', 'e'], ['oo', 'u'], ['ai', 'a'],
  ['ce', 's'], ['ci', 's'], ['cy', 's'], ['ge', 'j'], ['c', 'k'], ['x', 'k'], ['z', 's'], ['y', 'i'], ["'", '']];
export function sounds(key) {
  const out = [];
  for (let i = 0; i < key.length;) {
    const [g, s] = SPELL.find(([g]) => key.startsWith(g, i)) ?? [key[i], key[i]];
    const n = /^[cg][eiy]/.test(g) ? 1 : g.length; // the vowel after a soft c or g is its own sound
    out.push({ s: i === 0 && key[0] === 'y' ? '' : s, i, n }); i += n;
  }
  return out;
}
function soundOf(w) {
  let top = null, max = -1; const hard = w.heard && bones(w.heard) !== bones(w.key);
  for (const { s, i, n } of sounds(w.key)) {
    let c = 0; for (let k = i; k < i + n; k++) c += w.letters[k];
    if (hard && !/^[aeiou]/.test(s)) c *= 2; // a consonant changed, so look there first
    if (s && c > max) { max = c; top = s; }
  }
  return top;
}

// Pace of the words actually said, first to last, pauses included.
export function pace(words) {
  const said = words.filter((w) => w.from >= 0);
  if (said.length < 2) return null;
  const secs = said.at(-1).t1 - said[0].t0;
  return secs > .3 ? { secs, wpm: Math.round(said.length / secs * 60) } : null;
}

/* Shortens long silences, which throw the model off, and evens out the volume.
   real() turns a time in the shortened clip back into a time in the recording. */
export function squeeze(pcm, rate = 16000, keep = .16) {
  const n = rate / 50, count = Math.ceil(pcm.length / n), loud = new Float32Array(count);
  for (let i = 0; i < count; i++) { const f = pcm.subarray(i * n, (i + 1) * n); let s = 0; for (const x of f) s += x * x; loud[i] = Math.sqrt(s / f.length); }
  const sorted = [...loud].sort((a, b) => a - b), floor = sorted[count * .1 | 0], top = sorted[count * .97 | 0], gate = Math.max(floor * 1.8, top * .035);
  const hold = Math.round(keep * 50), use = new Uint8Array(count);
  for (let i = 0; i < count; i++) if (loud[i] > gate) use.fill(1, Math.max(0, i - hold), i + hold + 1);
  const at = []; for (let i = 0; i < count; i++) if (use[i]) at.push(i);
  if (!at.length) return { pcm, real: (t) => t };
  const out = new Float32Array(at.length * n); at.forEach((f, i) => out.set(pcm.subarray(f * n, (f + 1) * n), i * n));
  return { pcm: out, real: (t) => { const i = Math.max(0, Math.min(at.length - 1, Math.floor(t * 50))); return at[i] / 50 + Math.max(0, Math.min(.02, t - i / 50)); } };
}
