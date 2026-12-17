// src/lib/versions.ts — one place for every engine's version label.
// Minor upgrade → +0.1 (1.0 → 1.1), major upgrade → +1.0 (1.4 → 2.0). Change the number here only:
// the home cards, each engine's page and the menu read it from here.
export const ENGINE_VERSIONS = {
  ai: "1.0",           // You Handle It
  producer: "1.0",     // Take Control
  decoder: "1.0",      // DeMixer (DeMix a Track)
  compare: "1.0",      // Mix Doctor
  live: "1.2",         // Mix Doctor Live (1.1: 3D Space tab; 1.2: each part gets its own light)
  vocal: "1.0",        // Vocal Surgeon
  instruments: "1.0",  // Generate Instruments
  daw: "1.0",          // NOKASHI DAW
  studio: "1.0",       // Studio Session
  grow: "1.0",         // Grow
  eq: "1.0",           // NOKASHI EQ plugin
  comp: "1.0",         // NOKASHI Comp plugin
  space: "1.0",        // NOKASHI Space plugin (reverb)
  echo: "1.0",         // NOKASHI Echo plugin (delay)
  link: "1.0",         // NOKASHI Link plugin (keep in step with plugins/nokashi-link/CMakeLists.txt "project(… VERSION 1.0.0)")
} as const;
export type EngineId = keyof typeof ENGINE_VERSIONS;
export const versionOf = (id: string) => (ENGINE_VERSIONS as Record<string, string>)[id];
/** "v1.0" */
export const vLabel = (id: string) => { const v = versionOf(id); return v ? `v${v}` : ""; };
