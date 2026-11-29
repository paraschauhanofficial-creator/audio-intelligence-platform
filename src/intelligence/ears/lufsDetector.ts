import type { LoudnessAnalysis } from "./types";
import { measureLoudness } from "../loudness/bs1770";

/**
 * Aura Ears — loudness (ITU-R BS.1770-4 / EBU R128).
 * Delegates to our loudness engine (src/intelligence/loudness/bs1770.ts):
 * exact K-weighting, channels SUMMED (not averaged), single −0.691 offset,
 * absolute + relative gating. The old "+3.8 LU calibration" is gone — it was
 * compensating for those bugs and made mono files read ~3 LU too loud.
 */
export async function detectLUFS(file: File): Promise<LoudnessAnalysis> {
  try {
    const audioContext = new AudioContext();
    const audioBuffer = await audioContext.decodeAudioData(await file.arrayBuffer());
    audioContext.close();
    const channels: Float32Array[] = [];
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) channels.push(audioBuffer.getChannelData(c));
    const r = measureLoudness(channels, audioBuffer.sampleRate, false);
    const fix = (v: number | null) => (v != null && Number.isFinite(v) ? parseFloat(v.toFixed(2)) : null);
    console.log("[Aura Ears] LUFS:", { integrated: fix(r.integrated), shortTermMax: fix(r.shortTermMax), momentaryMax: fix(r.momentaryMax), lra: fix(r.lra) });
    return {
      integratedLUFS: fix(r.integrated),
      shortTermLUFS: fix(r.shortTermMax),
      momentaryLUFS: fix(r.momentaryMax),
      loudnessRange: fix(r.lra),
    };
  } catch (error) {
    console.error("[Aura Ears] LUFS Error:", error);
    return { integratedLUFS: null, shortTermLUFS: null, momentaryLUFS: null, loudnessRange: null };
  }
}
