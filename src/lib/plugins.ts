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
};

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
];

export const INSTALLER_FILE: Record<PluginOS, string> = { windows: "NOKASHI-Link-Windows.exe", mac: "NOKASHI-Link-macOS.pkg" };
export const OS_LABEL: Record<PluginOS, string> = { windows: "Windows", mac: "macOS" };
export const OS_NOTE: Record<PluginOS, string> = {
  windows: "Windows 10 / 11 · 64-bit · VST3, CLAP, AAX",
  mac: "macOS 10.15+ · Apple silicon & Intel · AU, VST3, CLAP, AAX",
};
