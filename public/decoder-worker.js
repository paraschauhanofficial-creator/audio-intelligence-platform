/* public/decoder-worker.js
 * Nokashi Decoder engine — runs entirely in the user's browser.
 *
 * Model : HT-Demucs v4, 6 stems (drums, bass, other, vocals, guitar, piano),
 *         ONNX export, MIT licence. Downloaded once, then kept in the browser
 *         cache ("nokashi-models-v1") — never re-downloaded on this device.
 * Runtime: onnxruntime-web (MIT) + lamejs (LGPL) for MP3, both from jsDelivr.
 *
 * Messages in : { type: "separate", left: Float32Array, right: Float32Array, format: "mp3" | "wav" }
 *               { type: "warmup" }  — download + cache the model only
 * Messages out: { type: "progress", stage: "model" | "ready" | "separate", done, total }
 *               { type: "done", stems: [{ key, data: ArrayBuffer, mime, peak }] }
 *               { type: "error", message }
 */

/* global ort, lamejs */

const ORT_VERSION = "1.31.1";
const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@" + ORT_VERSION + "/dist/";
const LAME_URL = "https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js";
const MODEL_URL = "https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/main/htdemucs_6s_fp16weights.onnx";
const MODEL_CACHE = "nokashi-models-v1";

const SR = 44100;
const SEG = 343980;                 // 7.8 s — fixed by the model graph
const OVL = Math.floor(SEG / 4);    // overlap between chunks
const HOP = SEG - OVL;
const STEMS = ["drums", "bass", "other", "vocals", "guitar", "piano"]; // model output row order
const MP3_KBPS = 320;

let sessionPromise = null;
let libsLoaded = false;

function post(msg, transfer) { self.postMessage(msg, transfer || []); }

function loadLibs() {
  if (libsLoaded) return;
  importScripts(ORT_BASE + "ort.wasm.min.js", LAME_URL);
  ort.env.wasm.wasmPaths = ORT_BASE;
  ort.env.wasm.proxy = false;
  libsLoaded = true;
}

// ── Model bytes: browser cache first, network only once per device ──────────
async function getModelBytes() {
  const cache = await caches.open(MODEL_CACHE);
  const hit = await cache.match(MODEL_URL);
  if (hit) {
    const buf = new Uint8Array(await hit.arrayBuffer());
    post({ type: "progress", stage: "model", done: buf.length, total: buf.length, cached: true });
    return buf;
  }

  const res = await fetch(MODEL_URL);
  if (!res.ok || !res.body) throw new Error("Could not download the separation model (HTTP " + res.status + ")");
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const parts = [];
  let done = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    parts.push(r.value);
    done += r.value.length;
    post({ type: "progress", stage: "model", done, total });
  }
  const buf = new Uint8Array(done);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.length; }

  try {
    await cache.put(MODEL_URL, new Response(buf, { headers: { "Content-Type": "application/octet-stream" } }));
  } catch (e) {
    // Storage full or private mode — still works, just downloads again next time.
  }
  return buf;
}

// One shared load, even if "warmup" and "separate" arrive close together.
function getSession() {
  if (!sessionPromise) {
    sessionPromise = createSession().catch((e) => { sessionPromise = null; throw e; });
  }
  return sessionPromise;
}

async function createSession() {
  let session;
  loadLibs();
  const bytes = await getModelBytes();
  // "?single=1" = safe mode (one core), used automatically after a crash.
  const forceSingle = /[?&]single=1/.test(self.location.search);
  const threads = !forceSingle && self.crossOriginIsolated ? Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 8)) : 1;
  ort.env.wasm.numThreads = threads;
  // Graph optimisation must stay "disabled": with it on, this model runs out
  // of WebAssembly memory while loading (tested). Output is identical.
  const opts = { executionProviders: ["wasm"], graphOptimizationLevel: "disabled", enableCpuMemArena: false };
  try {
    session = await ort.InferenceSession.create(bytes, opts);
  } catch (e) {
    if (threads === 1) throw e;
    ort.env.wasm.numThreads = 1; // multi-threading unavailable — fall back
    session = await ort.InferenceSession.create(bytes, opts);
  }
  post({ type: "progress", stage: "ready", done: 1, total: 1, threads: ort.env.wasm.numThreads });
  return session;
}

// ── Output writers ──────────────────────────────────────────────────────────
function makeWavWriter(totalFrames) {
  const buffer = new ArrayBuffer(44 + totalFrames * 4);
  const view = new DataView(buffer);
  const pcm = new Int16Array(buffer, 44);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); view.setUint32(4, 36 + totalFrames * 4, true); str(8, "WAVE");
  str(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
  view.setUint32(24, SR, true); view.setUint32(28, SR * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true);
  str(36, "data"); view.setUint32(40, totalFrames * 4, true);
  return {
    write(at, L, R) { for (let i = 0; i < L.length; i++) { pcm[(at + i) * 2] = L[i]; pcm[(at + i) * 2 + 1] = R[i]; } },
    finish() { return { data: buffer, mime: "audio/wav" }; },
  };
}

function makeMp3Writer() {
  const enc = new lamejs.Mp3Encoder(2, SR, MP3_KBPS);
  const chunks = [];
  let size = 0;
  const BLOCK = 1152;
  return {
    write(_at, L, R) {
      for (let i = 0; i < L.length; i += BLOCK) {
        const out = enc.encodeBuffer(L.subarray(i, i + BLOCK), R.subarray(i, i + BLOCK));
        if (out.length) { chunks.push(new Uint8Array(out)); size += out.length; }
      }
    },
    finish() {
      const end = enc.flush();
      if (end.length) { chunks.push(new Uint8Array(end)); size += end.length; }
      const all = new Uint8Array(size);
      let off = 0;
      for (const c of chunks) { all.set(c, off); off += c.length; }
      return { data: all.buffer, mime: "audio/mpeg" };
    },
  };
}

// ── Separation: chunked overlap-add, finalised and encoded as it goes ───────
async function separate(left, right, format) {
  const sess = await getSession();
  const total = left.length;
  const chunks = total <= SEG ? 1 : 1 + Math.ceil((total - SEG) / HOP);

  const writers = STEMS.map(() => (format === "wav" ? makeWavWriter(total) : makeMp3Writer()));
  const peaks = STEMS.map(() => 0);
  const acc = STEMS.map(() => [new Float32Array(SEG), new Float32Array(SEG)]);
  const norm = new Float32Array(SEG);
  const input = new Float32Array(2 * SEG);
  const win = new Float32Array(SEG);

  post({ type: "progress", stage: "separate", done: 0, total: chunks });

  for (let k = 0, start = 0; k < chunks; k++, start += HOP) {
    const len = Math.min(SEG, total - start);
    const last = k === chunks - 1;

    input.fill(0);
    input.set(left.subarray(start, start + len), 0);
    input.set(right.subarray(start, start + len), SEG);

    // Linear cross-fade where chunks overlap; flat elsewhere (fades sum to 1).
    win.fill(1);
    if (k > 0) for (let i = 0; i < OVL; i++) win[i] = (i + 1) / (OVL + 1);
    if (!last) for (let i = 0; i < OVL; i++) win[SEG - 1 - i] = (i + 1) / (OVL + 1);

    const result = await sess.run({ mix: new ort.Tensor("float32", input, [1, 2, SEG]) });
    const out = result[sess.outputNames[0]].data;

    for (let i = 0; i < len; i++) norm[i] += win[i];
    for (let r = 0; r < STEMS.length; r++) {
      for (let c = 0; c < 2; c++) {
        const base = (r * 2 + c) * SEG;
        const a = acc[r][c];
        for (let i = 0; i < len; i++) a[i] += out[base + i] * win[i];
      }
    }

    // Everything before the next chunk's start is final — encode it now.
    const ready = last ? len : HOP;
    for (let r = 0; r < STEMS.length; r++) {
      const L16 = new Int16Array(ready);
      const R16 = new Int16Array(ready);
      const [aL, aR] = acc[r];
      let peak = peaks[r];
      for (let i = 0; i < ready; i++) {
        const n = norm[i] > 1e-8 ? norm[i] : 1;
        let l = aL[i] / n, rr = aR[i] / n;
        const m = Math.max(Math.abs(l), Math.abs(rr));
        if (m > peak) peak = m;
        l = l > 1 ? 1 : l < -1 ? -1 : l;
        rr = rr > 1 ? 1 : rr < -1 ? -1 : rr;
        L16[i] = l < 0 ? l * 0x8000 : l * 0x7fff;
        R16[i] = rr < 0 ? rr * 0x8000 : rr * 0x7fff;
      }
      peaks[r] = peak;
      writers[r].write(start, L16, R16);
    }

    if (!last) {
      for (let r = 0; r < STEMS.length; r++) {
        for (let c = 0; c < 2; c++) { acc[r][c].copyWithin(0, HOP); acc[r][c].fill(0, SEG - HOP); }
      }
      norm.copyWithin(0, HOP);
      norm.fill(0, SEG - HOP);
    }

    post({ type: "progress", stage: "separate", done: k + 1, total: chunks });
  }

  const stems = STEMS.map((key, r) => {
    const f = writers[r].finish();
    return { key, data: f.data, mime: f.mime, peak: peaks[r] };
  });
  post({ type: "done", stems }, stems.map(s => s.data));
}

// Report anything that escapes the handlers instead of dying silently.
self.addEventListener("unhandledrejection", (e) => {
  post({ type: "error", message: (e.reason && e.reason.message) || String(e.reason) });
});

self.onmessage = async (e) => {
  const msg = e.data || {};
  try {
    if (msg.type === "warmup") { await getSession(); post({ type: "ready" }); return; }
    if (msg.type === "separate") { await separate(msg.left, msg.right, msg.format === "wav" ? "wav" : "mp3"); return; }
  } catch (err) {
    post({ type: "error", message: (err && err.message) || String(err) });
  }
};
