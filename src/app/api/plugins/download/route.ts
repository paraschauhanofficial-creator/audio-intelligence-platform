// /api/plugins/download?id=link|eq|comp|space|echo&os=windows|mac — sends the visitor to that plugin's own installer.
// Tries, in order: an explicit URL (env NOKASHI_LINK_WINDOWS_URL / NOKASHI_LINK_MAC_URL), the file in
// public/downloads (put there by build-installer-windows.bat), then the latest GitHub Release
// (env NOKASHI_RELEASES_REPO, default the app's repo). Nothing found → back to the page with "coming soon".
// The file itself is served by Vercel / GitHub (no Supabase egress).
import { NextResponse } from "next/server";
import { INSTALLER_FILE, PLUGINS, installerFile, type PluginOS } from "@/lib/plugins";

const REPO = process.env.NOKASHI_RELEASES_REPO || "paraschauhanofficial-creator/audio-intelligence-platform";
const found = new Map<string, { url: string | null; at: number }>();   // per server instance, 10 min

async function reachable(url: string) {
  try {
    const r = await fetch(url, { method: "HEAD", redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(6000) });
    return r.ok;
  } catch { return false; }
}

export async function GET(req: Request) {
  const u = new URL(req.url);
  const id = u.searchParams.get("id") ?? "link", os = (u.searchParams.get("os") ?? "") as PluginOS;
  const back = (why: string) => NextResponse.redirect(new URL(`/projects/plugins?${why}=${encodeURIComponent(os)}`, u.origin), 302);
  const plugin = PLUGINS.find(p => p.id === id);
  if (!plugin || !plugin.downloadable || !plugin.os.includes(os) || !INSTALLER_FILE[os]) return back("unavailable");

  const key = `${id}:${os}`, hit = found.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.url ? NextResponse.redirect(hit.url, 302) : back("soon");

  // this plugin's own installer first, then the older all-in-one installer
  const files = [installerFile(id, os), INSTALLER_FILE[os]].filter(Boolean) as string[];
  const envUrl = id === "link" ? (os === "windows" ? process.env.NOKASHI_LINK_WINDOWS_URL : process.env.NOKASHI_LINK_MAC_URL) : undefined;
  const candidates = [envUrl, ...files.map(f => new URL(`/downloads/${f}`, u.origin).toString()), ...files.map(f => `https://github.com/${REPO}/releases/latest/download/${f}`)].filter(Boolean) as string[];
  let url: string | null = null;
  for (const c of candidates) if (await reachable(c)) { url = c; break; }
  found.set(key, { url, at: Date.now() });
  return url ? NextResponse.redirect(url, 302) : back("soon");
}
