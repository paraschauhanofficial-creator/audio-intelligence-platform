// src/intelligence/decoder/engine.ts
// Nokashi's own stem-separation engine — runs 100% in the user's browser.
// No server, no API key, no per-song cost, and zero egress: the song is
// separated from the copy already in the browser.
//
// The heavy lifting happens in /public/decoder-worker.js (a background
// thread, so the page stays responsive). The model (HT-Demucs v4, 6 stems,
// MIT licence) downloads once (~136 MB) and is then kept in the browser cache.
//
// Fast mode uses every CPU core. If the engine fails to start or crashes in
// fast mode, it restarts once in safe mode (one core) and tries again.

import type { DecodeFormat, StemKey } from "./types";
import { isStemKey } from "./types";
import { trackEngine } from "@/lib/engineTelemetry";

// A stem whose loudest sample is below this is treated as "not in the track".
const SILENCE_THRESHOLD = Math.pow(10, -45 / 20); // -45 dBFS
const SAMPLE_RATE = 44100;

export interface EngineProgress {
  stage: "model" | "ready" | "separate";
  done: number;
  total: number;
  cached?: boolean;
  threads?: number;
}

export interface EngineStem {
  key: StemKey;
  blob: Blob;
  peak: number;
  silent: boolean;
}

let worker: Worker | null = null;
let safeMode = false;

function getWorker(): Worker {
  if (!worker) worker = new Worker(safeMode ? "/decoder-worker.js?single=1" : "/decoder-worker.js");
  return worker;
}

/** Stop any running separation and free the engine's memory. */
export function stopEngine(): void {
  worker?.terminate();
  worker = null;
}

/** Start downloading/loading the model early (e.g. when a file is picked). */
export function warmUpEngine(): void {
  getWorker().postMessage({ type: "warmup" });
}

/** Turn any audio file into 44.1 kHz stereo sample arrays for the model. */
export async function decodeForEngine(file: Blob): Promise<{ left: Float32Array; right: Float32Array; duration: number }> {
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    const left = new Float32Array(buffer.getChannelData(0));
    const right = buffer.numberOfChannels > 1 ? new Float32Array(buffer.getChannelData(1)) : new Float32Array(left);
    return { left, right, duration: buffer.duration };
  } catch {
    throw new Error("This audio file couldn't be read. Try WAV or MP3.");
  } finally {
    ctx.close();
  }
}

class EngineCrash extends Error {}

function runOnce(
  left: Float32Array,
  right: Float32Array,
  format: DecodeFormat,
  onProgress: (p: EngineProgress) => void,
): Promise<EngineStem[]> {
  const w = getWorker();

  return new Promise((resolve, reject) => {
    const cleanup = () => { w.removeEventListener("message", onMessage); w.removeEventListener("error", onError); };

    const onMessage = (e: MessageEvent) => {
      const m = e.data;
      if (m?.type === "progress") {
        onProgress({ stage: m.stage, done: m.done, total: m.total, cached: m.cached, threads: m.threads });
      } else if (m?.type === "done") {
        cleanup();
        const stems: EngineStem[] = (m.stems as { key: string; data: ArrayBuffer; mime: string; peak: number }[])
          .filter(s => isStemKey(s.key))
          .map(s => ({
            key: s.key as StemKey,
            blob: new Blob([s.data], { type: s.mime }),
            peak: s.peak,
            silent: s.peak < SILENCE_THRESHOLD,
          }));
        resolve(stems);
      } else if (m?.type === "error") {
        cleanup();
        const msg = String(m.message);
        if (msg.includes("bad_alloc")) reject(new Error("Not enough memory on this device to decode. Close other tabs and try again."));
        else reject(new EngineCrash(msg));
      }
    };

    const onError = (e: ErrorEvent) => {
      e.preventDefault();
      cleanup();
      stopEngine(); // a crashed worker can't be reused
      reject(new EngineCrash(e.message || "the engine stopped unexpectedly"));
    };

    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    // Send copies so the originals stay available for a safe-mode retry.
    const l = left.slice();
    const r = right.slice();
    w.postMessage({ type: "separate", left: l, right: r, format }, [l.buffer, r.buffer]);
  });
}

/** Split a track into stems inside the browser (telemetry: engine "demixer"). */
export function separateInBrowser(
  left: Float32Array,
  right: Float32Array,
  format: DecodeFormat,
  onProgress: (p: EngineProgress) => void,
): Promise<EngineStem[]> {
  return trackEngine("demixer", run => separateImpl(left, right, format, p => { if (p.threads) run.setThreads(p.threads); onProgress(p); }), { audioSec: left.length / SAMPLE_RATE });
}

async function separateImpl(
  left: Float32Array,
  right: Float32Array,
  format: DecodeFormat,
  onProgress: (p: EngineProgress) => void,
): Promise<EngineStem[]> {
  try {
    return await runOnce(left, right, format, onProgress);
  } catch (err) {
    if (!(err instanceof EngineCrash) || safeMode) {
      throw err instanceof EngineCrash ? new Error(`Decoding failed: ${err.message}`) : err;
    }
    console.warn("[Decoder] fast mode failed, retrying in safe mode:", err.message);
    stopEngine();
    safeMode = true; // stays on for this page session
    try {
      return await runOnce(left, right, format, onProgress);
    } catch (err2) {
      throw err2 instanceof EngineCrash ? new Error(`Decoding failed: ${err2.message}`) : err2;
    }
  }
}
