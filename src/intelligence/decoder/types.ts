// src/intelligence/decoder/types.ts
// Shared Decoder types and stem metadata.

export type StemKey = "vocals" | "drums" | "bass" | "guitar" | "piano" | "other";

export type DecodeFormat = "mp3" | "wav";

// Display order + semantic colours (fixed in light and dark mode, same palette as Stems).
export const STEM_ORDER: StemKey[] = ["vocals", "drums", "bass", "guitar", "piano", "other"];

export const STEM_META: Record<StemKey, { label: string; color: string; hint: string }> = {
  vocals: { label: "Vocals", color: "#A78BFA", hint: "Lead and backing vocals" },
  drums:  { label: "Drums",  color: "#F0A500", hint: "Kick, snare, hats, percussion" },
  bass:   { label: "Bass",   color: "#FF6B4A", hint: "Bass guitar, sub, 808" },
  guitar: { label: "Guitar", color: "#14D8C4", hint: "Acoustic and electric guitars" },
  piano:  { label: "Piano",  color: "#00B7FF", hint: "Piano and keys" },
  other:  { label: "Other",  color: "#A1A1AA", hint: "Synths, pads, FX and everything else" },
};

export function isStemKey(value: string): value is StemKey {
  return (STEM_ORDER as string[]).includes(value);
}
