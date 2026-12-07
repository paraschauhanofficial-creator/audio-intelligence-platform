// src/lib/plugins.ts — the NOKASHI plugin catalogue shown on /projects/plugins (every signed-in user sees it).
// Add a plugin here and it appears on the page; `price: 0` = free, otherwise the price in ₹ (paid plugins
// show "Coming soon" until `downloads` are added). Version numbers come from src/lib/versions.ts.

export type PluginOS = "windows" | "mac";
export type PluginFormat = "VST3" | "AU" | "AAX" | "CLAP";
export type Plugin = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  color: string;
  price: number;                      // 0 = free
  formats: PluginFormat[];
  os: PluginOS[];
  daws: string[];
  features: string[];
  downloadable: boolean;              // installers published (see /api/plugins/download)
  opens?: { label: string; href: string };
  image?: string;                     // the plugin window (public/plugins/*.png, captured from the real build)
};

const FX_FORMATS: PluginFormat[] = ["VST3", "AU", "AAX", "CLAP"];
const FX_DAWS = ["Pro Tools", "Logic Pro", "Ableton Live", "FL Studio", "Cubase", "Studio One", "REAPER", "Bitwig", "Reason", "GarageBand"];

export const PLUGINS: Plugin[] = [
  {
    id: "link",
    name: "NOKASHI Link",
    tagline: "Your DAW's master, live in Mix Doctor",
    description: "Put it last on your master. Your mix streams straight into Mix Doctor Live with the session name, tempo, playhead and loop from your DAW — scores, song map and loop focus update as you play. Audio passes through untouched and nothing is uploaded.",
    color: "#2DD4BF",
    price: 0,
    formats: ["VST3", "AU", "AAX", "CLAP"],
    os: ["windows", "mac"],
    daws: ["Pro Tools", "Logic Pro", "Ableton Live", "FL Studio", "Cubase", "Nuendo", "Studio One", "REAPER", "Bitwig", "Reason", "GarageBand", "Cakewalk", "Digital Performer", "Luna"],
    features: ["Auto-connects — no setup", "Session, tempo & playhead from your DAW", "Mono, stereo & surround masters", "44.1 – 192 kHz, any buffer size", "Zero latency, audio untouched"],
    downloadable: true,
    opens: { label: "Open Mix Doctor Live", href: "/projects/compare?live=1" },
  },
  {
    id: "eq", name: "NOKASHI EQ", tagline: "The DAW's graphical EQ, in your DAW", color: "#00B7FF", price: 0,
    description: "Low cut, low shelf, two bells, high shelf and high cut, with a live response curve and numbered points — the same EQ as the NOKASHI DAW.",
    formats: FX_FORMATS, os: ["windows", "mac"], daws: FX_DAWS, features: ["6 bands + low / high cut", "Live curve", "Zero latency"], downloadable: true, image: "/plugins/nokashi-eq.png",
  },
  {
    id: "comp", name: "NOKASHI Comp", tagline: "Clean, fast compressor with parallel mix", color: "#F0A500", price: 0,
    description: "Soft-knee compressor with transfer curve, gain-reduction meter, parallel mix and a sidechain high-pass — the DAW's channel compressor.",
    formats: FX_FORMATS, os: ["windows", "mac"], daws: FX_DAWS, features: ["Soft knee", "Parallel mix", "Sidechain HPF"], downloadable: true, image: "/plugins/nokashi-comp.png",
  },
  {
    id: "space", name: "NOKASHI Space", tagline: "Six reverbs from room to cosmic", color: "#A78BFA", price: 0,
    description: "Room, Chamber, Plate, Hall, Airy and Cosmic — size, decay, damping, diffusion, early reflections, width and movement — the DAW's reverb.",
    formats: FX_FORMATS, os: ["windows", "mac"], daws: FX_DAWS, features: ["6 modes", "Pre-delay + cuts", "Up to 12 s tails"], downloadable: true, image: "/plugins/nokashi-space.png",
  },
  {
    id: "echo", name: "NOKASHI Echo", tagline: "Tempo-synced delay with warmth", color: "#2DD4BF", price: 0,
    description: "Synced to your DAW's tempo with straight, dotted and triplet notes, ping-pong, filters and analog warmth in the feedback — the DAW's delay.",
    formats: FX_FORMATS, os: ["windows", "mac"], daws: FX_DAWS, features: ["Tempo sync · D / T", "Ping-pong", "Warmth + movement"], downloadable: true, image: "/plugins/nokashi-echo.png",
  },
];

/** Every plugin has its own installer (made by plugins/nokashi-link/build-installer-windows.bat → public/downloads). */
const SLUG: Record<string, string> = { link: "Link", eq: "EQ", comp: "Comp", space: "Space", echo: "Echo" };
export function installerFile(id: string, os: PluginOS): string | null {
  const s = SLUG[id];
  if (!s) return null;
  return os === "windows" ? `NOKASHI-${s}-Windows.exe` : `NOKASHI-${s}-macOS.pkg`;
}
/** Older all-in-one installer, still used as a fallback where a single-plugin one isn't published. */
export const INSTALLER_FILE: Record<PluginOS, string> = { windows: "NOKASHI-Plugins-Windows.exe", mac: "NOKASHI-Plugins-macOS.pkg" };
export const OS_LABEL: Record<PluginOS, string> = { windows: "Windows", mac: "macOS" };
export const OS_NOTE: Record<PluginOS, string> = {
  windows: "Windows 10 / 11 · 64-bit · VST3, CLAP, AAX",
  mac: "macOS 10.15+ · Apple silicon & Intel · AU, VST3, CLAP, AAX",
};
