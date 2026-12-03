// src/intelligence/decoder/client.ts
// Small browser helpers for the Decoder: file names, saving to disk, formatting.

import { STEM_META, type DecodeFormat, type StemKey } from "./types";

/** "My Song.wav" → "My Song" */
export function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").trim() || "track";
}

export function stemFileName(trackName: string, key: StemKey, format: DecodeFormat): string {
  return `${baseName(trackName)} - ${STEM_META[key].label}.${format}`;
}

/** Save a blob that's already in the browser to the user's computer (no network). */
export function saveBlobAs(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // iPhone/iPad (and Firefox) read the link after a "Download?" prompt, so keep it alive a minute
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${mb.toFixed(mb < 10 ? 1 : 0)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}
