import type { PeakAnalysis } from "./types";
import { TruePeakDetector, linToDb } from "../loudness/bs1770";

/**
 * Aura Ears — peaks. True peak uses our BS.1770 4× polyphase detector over
 * EVERY channel (the old version only looked at the left channel and used a
 * non-causal sinc that under-read inter-sample overs).
 */
export async function detectPeaks(file: File): Promise<PeakAnalysis> {
  try {
    const audioContext = new AudioContext();
    const audioBuffer = await audioContext.decodeAudioData(await file.arrayBuffer());
    audioContext.close();
    let samplePeak = 0, truePeak = 0, peakSum = 0, peakCount = 0;
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      const d = audioBuffer.getChannelData(c);
      const tp = new TruePeakDetector().process(d);
      if (tp > truePeak) truePeak = tp;
      for (let i = 0; i < d.length; i++) {
        const a = Math.abs(d[i]);
        if (a > samplePeak) samplePeak = a;
        if (a > 0.001) { peakSum += a; peakCount++; }
      }
    }
    const toDBFS = (v: number) => (v > 0 ? parseFloat(linToDb(v).toFixed(2)) : null);
    const out = { truePeak: toDBFS(truePeak), samplePeak: toDBFS(samplePeak), averagePeak: toDBFS(peakCount ? peakSum / peakCount : 0) };
    console.log("[Aura Ears] Peaks:", out);
    return out;
  } catch (error) {
    console.error("[Aura Ears] Peak Error:", error);
    return { truePeak: null, samplePeak: null, averagePeak: null };
  }
}
