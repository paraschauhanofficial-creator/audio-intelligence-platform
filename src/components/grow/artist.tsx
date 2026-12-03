"use client";
// Shared artist pieces for Artist Home (/projects/grow) and other artists' pages.

import { rememberAvatar } from "@/lib/artistAvatar";
import { useEffect, useMemo, useState } from "react";
import { Play, ExternalLink } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Card, Btn, Label, timeAgo } from "@/components/grow/ui";
import { api, cachedApi } from "@/lib/music/client";
import { fmtNum, GENRES, type ArtistMetrics, type Snapshot, type SnapshotMetrics, type TrendingResponse, type MergedTrack } from "@/lib/music/types";
import { coach, genreIdFor, growth, AREA_LABEL, type Step } from "@/intelligence/career/nextSteps";
import { P, BRAND, alpha } from "./theme";

const ACCENT = P.accent;
const C = BRAND;

export interface WatchRow {
  id: string; user_id: string; name: string; is_me: boolean; image: string | null; genre: string | null;
  deezer_id: number | null; itunes_id: number | null; spotify_id: string | null; youtube_channel_id: string | null; lastfm_name: string | null;
  instagram_username: string | null;
}
export const WATCH_COLS = "id,user_id,name,is_me,image,genre,deezer_id,itunes_id,spotify_id,youtube_channel_id,lastfm_name,instagram_username";

export function metricsUrlFor(row: WatchRow) {
  const q = new URLSearchParams({ name: row.name });
  if (row.deezer_id) q.set("deezer", String(row.deezer_id));
  if (row.itunes_id) q.set("itunes", String(row.itunes_id));
  if (row.spotify_id) q.set("spotify", row.spotify_id);
  if (row.youtube_channel_id) q.set("yt", row.youtube_channel_id);
  if (row.lastfm_name) q.set("lastfm", row.lastfm_name);
  if (row.instagram_username) q.set("ig", row.instagram_username);
  if (row.is_me) q.set("me", "1");
  return `/api/music/artist?${q}`;
}

/** Metrics (browser-cached 3 h), daily snapshot, genre trend and coach steps for one artist. */
export function useArtistData(row: WatchRow | null, uid: string, save: boolean) {
  const [m, setM] = useState<ArtistMetrics | null>(null);
  const [snaps, setSnaps] = useState<Snapshot[]>([]);
  const [trend, setTrend] = useState<MergedTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const url = row ? metricsUrlFor(row) : null;

  const saveSnapshot = async (r: WatchRow, data: ArtistMetrics) => {
    const today = new Date().toISOString().slice(0, 10);
    const metrics: SnapshotMetrics = {
      yt_subs: data.youtube?.subscribers ?? null, yt_views: data.youtube?.views ?? null, yt_videos: data.youtube?.videos ?? null,
      dz_fans: data.deezer?.fans ?? null, lfm_listeners: data.lastfm?.listeners ?? null, lfm_plays: data.lastfm?.plays ?? null,
      ig_followers: data.instagram?.followers ?? data.instagramPublic?.followers ?? null, ig_posts: data.instagram?.posts ?? data.instagramPublic?.posts ?? null,
      sp_listeners: data.spotify?.monthlyListeners ?? null,
    };
    const { data: hist } = await supabase.from("artist_snapshots").select("day,metrics").eq("artist_id", r.id).order("day", { ascending: false }).limit(120);
    let list = (hist ?? []) as Snapshot[];
    const hasValues = Object.values(metrics).some(v => v != null);
    if (hasValues && (list[0]?.day !== today || JSON.stringify(list[0].metrics) !== JSON.stringify(metrics))) {
      await supabase.from("artist_snapshots").upsert({ artist_id: r.id, user_id: uid, day: today, metrics }, { onConflict: "artist_id,day" });
      list = [{ day: today, metrics }, ...list.filter(s => s.day !== today)];
    }
    setSnaps(list);
    // Remember ids we discovered so next time is quicker
    const patch: Partial<WatchRow> = {};
    if (!r.deezer_id && data.links.deezerId) patch.deezer_id = data.links.deezerId;
    if (!r.itunes_id && data.links.itunesId) patch.itunes_id = data.links.itunesId;
    if (!r.spotify_id && data.links.spotifyId) patch.spotify_id = data.links.spotifyId;
    // the artist photo: Spotify first, else the best other source (also the site-wide avatar)
    // (the server already ranks data.image: Spotify → YouTube → Deezer/Apple → Instagram)
    const photo = data.spotify?.image ?? data.image ?? null;
    if (photo && photo !== r.image) patch.image = photo;
    if (!r.genre && data.genres[0]) patch.genre = data.genres[0];
    if (Object.keys(patch).length) await supabase.from("artist_watch").update(patch).eq("id", r.id);
    if (r.is_me) rememberAvatar(uid, patch.image ?? r.image ?? null);
  };

  const load = async (force = false) => {
    if (!row || !url) return;
    setLoading(true); setErr("");
    try {
      const data = await cachedApi<ArtistMetrics>(url, 3 * 3600_000, force);
      setM(data);
      if (save) await saveSnapshot(row, data);
    } catch (e) { setErr((e as Error).message); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (url) load(); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  const gid = useMemo(() => m ? genreIdFor([...(m.genres ?? []), row?.genre ?? ""]) : "all", [m, row]);
  useEffect(() => {
    if (!m) return;
    cachedApi<TrendingResponse>(`/api/music/trending?region=world&genre=${gid}`, 3600_000).then(t => setTrend(t.merged.slice(0, 30))).catch(() => setTrend([]));
  }, [gid, m]);
  const steps = useMemo(() => m ? coach({ m, isMe: !!row?.is_me, snapshots: snaps, trending: trend, genreLabel: GENRES.find(g => g.id === gid)?.label }) : [], [m, row, snaps, trend, gid]);

  const delta = (key: keyof SnapshotMetrics, now: number | null | undefined) => {
    const g = growth(snaps, key, now, 7) ?? growth(snaps, key, now, 1);
    return g ? { v: g.abs, label: `${fmtNum(g.abs)} ${growth(snaps, key, now, 7) ? "this week" : "since yesterday"}` } : undefined;
  };
  const series = (key: keyof SnapshotMetrics) => [...snaps].reverse().map(s => s.metrics[key]).filter((v): v is number => v != null);

  return { m, setM, snaps, trend, gid, steps, loading, err, setErr, load, delta, series };
}

/** Link your YouTube channel / Spotify / Instagram / Last.fm to the artist row. */
export async function resolveYoutubeForMe(row: WatchRow): Promise<WatchRow> {
  if (!row.is_me || row.youtube_channel_id) return row;
  try {
    const acc = await api<{ youtube: { connected: boolean; id?: string } }>("/api/social/accounts");
    if (acc.youtube.connected && acc.youtube.id) {
      await supabase.from("artist_watch").update({ youtube_channel_id: acc.youtube.id }).eq("id", row.id);
      return { ...row, youtube_channel_id: acc.youtube.id };
    }
  } catch { /* fine */ }
  return row;
}

export function Steps({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState<string | null>(steps[0]?.id ?? null);
  const groups: [1 | 2 | 3, string, string][] = [[1, "This week", "#f43f5e"], [2, "This month", "#F0A500"], [3, "Keep in mind", "#22c55e"]];
  return (
    <div className="space-y-4">
      {groups.map(([p, label, col]) => {
        const list = steps.filter(s => s.priority === p);
        if (!list.length) return null;
        return (
          <div key={p}>
            <div className="text-[11px] font-bold uppercase tracking-wider mb-1.5" style={{ color: col }}>{label}</div>
            <div className="space-y-2">
              {list.map(s => (
                <div key={s.id} className="rounded-xl border" style={{ borderColor: open === s.id ? alpha(col, 0.47) : "var(--border)" }}>
                  <button onClick={() => setOpen(open === s.id ? null : s.id)} className="w-full text-left px-3 py-2.5 flex items-center gap-2">
                    <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold flex-shrink-0" style={{ backgroundColor: alpha(col, 0.13), color: col }}>{AREA_LABEL[s.area]}</span>
                    <span className="font-semibold text-sm flex-1">{s.title}</span>
                    <span className="text-xs" style={{ color: "var(--text-muted)" }}>{open === s.id ? "−" : "+"}</span>
                  </button>
                  {open === s.id && (
                    <div className="px-3 pb-3 text-sm">
                      <p style={{ color: "var(--text-muted)" }}>{s.why}</p>
                      <ol className="list-decimal ml-5 mt-2 space-y-1">{s.how.map(h => <li key={h}>{h}</li>)}</ol>
                      {s.link && (
                        <a href={s.link.href} target={s.link.href.startsWith("http") ? "_blank" : undefined} rel="noreferrer"
                          className="inline-flex items-center gap-1 mt-2 text-xs font-semibold" style={{ color: ACCENT }}>{s.link.label} →</a>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function YtBars({ videos }: { videos: NonNullable<ArtistMetrics["youtube"]>["recent"] }) {
  const max = Math.max(...videos.map(v => v.views), 1);
  return (
    <div className="space-y-1.5">
      {videos.map(v => (
        <a key={v.id} href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-sm hover:opacity-80">
          <Play size={11} style={{ color: C.yt }} className="flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex justify-between gap-2"><span className="truncate">{v.title}</span><span className="text-xs tabular-nums flex-shrink-0" style={{ color: "var(--text-muted)" }}>{fmtNum(v.views)} · {timeAgo(v.publishedAt)}</span></div>
            <div className="h-1 rounded-full mt-0.5" style={{ backgroundColor: "var(--border)" }}><div className="h-1 rounded-full" style={{ width: `${(v.views / max) * 100}%`, backgroundColor: C.yt }} /></div>
          </div>
        </a>
      ))}
    </div>
  );
}

export function LinkAccounts({ row, onSaved }: { row: WatchRow; onSaved: (r: WatchRow) => void }) {
  const [yt, setYt] = useState(row.youtube_channel_id ?? "");
  const [spot, setSpot] = useState(row.spotify_id ? `https://open.spotify.com/artist/${row.spotify_id}` : "");
  const [lfm, setLfm] = useState(row.lastfm_name ?? "");
  const [igU, setIgU] = useState(row.instagram_username ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const save = async () => {
    setBusy(true); setMsg("");
    try {
      const ig = igU.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/.*$/, "");
      if (ig && !/^[A-Za-z0-9._]{1,30}$/.test(ig)) throw new Error("Instagram username looks wrong");
      const patch: Partial<WatchRow> = { lastfm_name: lfm.trim() || null, instagram_username: ig || null };
      const q = new URLSearchParams();
      if (yt.trim() && yt.trim() !== row.youtube_channel_id) q.set("yt", yt.trim());
      if (spot.trim()) q.set("spotify", spot.trim());
      if ([...q.keys()].length) {
        const r = await api<{ youtube?: { id: string; title: string } | null; spotifyId?: string | null; error?: string }>(`/api/music/resolve?${q}`);
        if (r.error) throw new Error(r.error);
        if (q.has("yt")) { if (!r.youtube) throw new Error("YouTube channel not found — paste the channel link or @handle"); patch.youtube_channel_id = r.youtube.id; setMsg(`YouTube: ${r.youtube.title}`); }
        if (q.has("spotify")) patch.spotify_id = r.spotifyId ?? null;
      }
      if (!yt.trim()) patch.youtube_channel_id = null;
      if (!spot.trim()) patch.spotify_id = null;
      const { error } = await supabase.from("artist_watch").update(patch).eq("id", row.id);
      if (error) throw new Error(error.message);
      onSaved({ ...row, ...patch });
    } catch (e) { setMsg((e as Error).message); }
    finally { setBusy(false); }
  };

  const input = (v: string, set: (s: string) => void, ph: string) => (
    <input value={v} onChange={e => set(e.target.value)} placeholder={ph} className="w-full rounded-lg px-3 py-2 text-sm border outline-none"
      style={{ backgroundColor: "var(--background)", borderColor: "var(--border)", color: "var(--text)" }} />
  );
  return (
    <Card>
      <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Numbers are read from the public pages — no logins or keys needed. Paste links exactly as they appear in the browser.</p>
      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-3">
        <div><Label>Instagram username</Label>{input(igU, setIgU, "@username or instagram.com/…")}</div>
        <div><Label>YouTube channel</Label>{input(yt, setYt, "youtube.com/@handle or channel link")}</div>
        <div><Label>Spotify artist</Label>{input(spot, setSpot, "open.spotify.com/artist/…")}</div>
        <div><Label>Last.fm name (if different)</Label>{input(lfm, setLfm, row.name)}</div>
      </div>
      <div className="flex items-center gap-3 mt-3">
        <Btn color={ACCENT} onClick={save} disabled={busy}>{busy ? "Checking…" : "Save links"}</Btn>
        {msg && <span className="text-xs" style={{ color: "var(--text-muted)" }}>{msg}</span>}
      </div>
    </Card>
  );
}

export function ExtLink({ href, color, children }: { href: string; color: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border hover:opacity-80" style={{ borderColor: alpha(color, 0.33), color }}>{children}<ExternalLink size={10} /></a>;
}

export const srcName = (s: string) => s === "spotify" ? "Spotify" : s === "apple" ? "Apple Music" : "Deezer";
export const srcColor = (s: string) => s === "spotify" ? C.sp : s === "apple" ? C.ap : C.dz;
export const fmtDate = (d: string) => new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
