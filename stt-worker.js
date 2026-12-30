// Turns a recording into letters over time, on this device. Audio is never uploaded.
import { AutoModelForCTC, AutoProcessor, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
env.allowLocalModels = false;
const ID = 'Xenova/wav2vec2-base-960h', SIZE = 95e6;
let loading;
const load = () => (loading ??= Promise.all([
  AutoModelForCTC.from_pretrained(ID, { dtype: 'q8', device: 'wasm', progress_callback: (p) => {
    if (p.status === 'progress' && p.file?.endsWith('.onnx')) postMessage({ progress: Math.min(1, p.loaded / (p.total || SIZE)) });
  } }),
  AutoProcessor.from_pretrained(ID),
]).then((m) => { postMessage({ ready: true }); return m; }).catch((e) => { loading = null; throw e; }));

let queue = Promise.resolve();
onmessage = ({ data: { id, pcm } }) => {
  queue = queue.then(async () => {
    try {
      const [model, processor] = await load();
      if (!pcm) return;
      const { logits } = await model(await processor(pcm));
      const [, frames, letters] = logits.dims, logp = new Float32Array(logits.data);
      for (let t = 0; t < frames; t++) {
        const row = logp.subarray(t * letters, (t + 1) * letters);
        let sum = 0; for (const v of row) sum += Math.exp(v);
        const z = Math.log(sum); for (let i = 0; i < letters; i++) row[i] -= z;
      }
      postMessage({ id, logp, frames }, [logp.buffer]);
    } catch (e) { postMessage({ id, error: String(e?.message ?? e) }); }
  });
};
