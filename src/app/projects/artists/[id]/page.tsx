"use client";
// /projects/artists/[id] — one artist: numbers, growth, latest releases, what to do next.
//   [id] = a row in artist_watch (tracked: growth is saved daily)
//   [id] = "view" with ?name=&deezer=&itunes= (just looking, nothing saved)

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { RefreshCw, Star, Plus, Link2, ExternalLink, ArrowLeft, Play, Heart, MessageCircle, Sparkles } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { GrowShell, Card, Btn, Empty, Notice, Label, Stat, Sparkline, Avatar, timeAgo } from "@/components/grow/ui";
import { api, cachedApi } from "@/lib/music/client";
import { fmtNum, GENRES, type ArtistMetrics, type Snapshot, type SnapshotMetrics, type TrendingResponse, type MergedTrack } from "@/lib/music/types";
import { coach, genreIdFor, growth, AREA_LABEL, type Step } from "@/intelligence/career/nextSteps";

const ACCENT = "#F472B6";
const C = { yt: "#FF3B3B", ig: "#E1306C", dz: "#A238FF", lfm: "#D51007", sp: "#1DB954", ap: "#FA57C1" };

interface WatchRow {
  id: string; user_id: string; name: string; is_me: boolean; image: string | null; genre: string | null;
  deezer_id: number | null; itunes_id: number | null; spotify_id: string | null; youtube_channel_id: string | null; lastfm_name: string | null;
  instagram_username: string | null;
}

export default function ArtistPage() {
  return (
    <Suspense fallback={null}>
      <GrowShell accent={ACCENT} title="Artist" wide>
        {uid => <Artist uid={uid} />}
      </GrowShell>
    </Suspense>
  );
}

function Artist({ uid }: { uid: string }) {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const sp = useSearchParams();
  const id = params.id;
  const adhoc = id === "view";

  const [row, setRow] = useState<WatchRow | null>(null);
  const [m, setM] = useState<ArtistMetrics | null>(null);
  const [snaps, setSnaps] = useState<Snapshot[]>([]);
  const [trend, setTrend] = useState<MergedTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [showLinks, setShowLinks] = useState(false);

  // 1. Who is it?
  useEffect(() => {
    (async () => {
      if (adhoc) {
        const name = sp.get("name") ?? "";
        setRow({ id: "view", user_id: uid, name, is_me: false, image: null, genre: null,
          deezer_id: sp.get("deezer") ? Number(sp.get("deezer")) : null, itunes_id: sp.get("itunes") ? Number(sp.get("itunes")) : null,
          spotify_id: null, youtube_channel_id: null, lastfm_name: null, instagram_username: null });
        return;
      }
      const { data, error } = await supabase.from("artist_watch")
        .select("id,user_id,name,is_me,image,genre,deezer_id,itunes_id,spotify_id,youtube_channel_id,lastfm_name,instagram_username").eq("id", id).single();
      if (error || !data) { setErr("Artist not found."); setLoading(false); return; }
      const r = data as WatchRow;
      // Your own channel: use the YouTube account connected on Publish
      if (r.is_me && !r.youtube_channel_id) {
        try {
          const acc = await api<{ youtube: { connected: boolean; id?: string } }>("/api/social/accounts");
          if (acc.youtube.connected && acc.youtube.id) {
            r.youtube_channel_id = acc.youtube.id;
            await supabase.from("artist_watch").update({ youtube_channel_id: acc.youtube.id }).eq("id", r.id);
          }
        } catch { /* fine */ }
      }
      setRow(r);
    })();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const metricsUrl = row ? (() => {
    const q = new URLSearchParams({ name: row.name });
    if (row.deezer_id) q.set("deezer", String(row.deezer_id));
    if (row.itunes_id) q.set("itunes", String(row.itunes_id));
    if (row.spotify_id) q.set("spotify", row.spotify_id);
    if (row.youtube_channel_id) q.set("yt", row.youtube_channel_id);
    if (row.lastfm_name) q.set("lastfm", row.lastfm_name);
    if (row.instagram_username) q.set("ig", row.instagram_username);
    if (row.is_me) q.set("me", "1");
    return `/api/music/artist?${q}`;
  })() : null;

  // 2. Numbers (browser-cached 3 h) + growth history
  const load = async (force = false) => {
    if (!row || !metricsUrl) return;
    setLoading(true); setErr("");
    try {
      const data = await cachedApi<ArtistMetrics>(metricsUrl, 3 * 3600_000, force);
      setM(data);
      if (!adhoc) await saveSnapshot(row, data);
    } catch (e) { setErr((e as Error).message); }
    finally { setLoading(false); }
  };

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
    if (!r.image && data.image) patch.image = data.image;
    if (!r.genre && data.genres[0]) patch.genre = data.genres[0];
    if (Object.keys(patch).length) await supabase.from("artist_watch").update(patch).eq("id", r.id);
  };

  useEffect(() => { load(); }, [metricsUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3. What's trending in their genre (shares the Trending page's cache)
  const gid = useMemo(() => m ? genreIdFor([...(m.genres ?? []), row?.genre ?? ""]) : "all", [m, row]);
  useEffect(() => {
    if (!m) return;
    cachedApi<TrendingResponse>(`/api/music/trending?region=world&genre=${gid}`, 3600_000).then(t => setTrend(t.merged.slice(0, 30))).catch(() => setTrend([]));
  }, [gid, m]);

  const steps = useMemo(() => m ? coach({ m, isMe: !!row?.is_me, snapshots: snaps, trending: trend, genreLabel: GENRES.find(g => g.id === gid)?.label }) : [], [m, row, snaps, trend, gid]);

  const track = async (asMe: boolean) => {
    if (!row || !m) return;
    if (asMe) await supabase.from("artist_watch").update({ is_me: false }).eq("user_id", uid).eq("is_me", true);
    const { data, error } = await supabase.from("artist_watch").insert({
      user_id: uid, name: row.name, is_me: asMe, image: m.image ?? null, genre: m.genres[0] ?? null,
      deezer_id: m.links.deezerId ?? null, itunes_id: m.links.itunesId ?? null, spotify_id: m.links.spotifyId ?? null,
    }).select("id").single();
    if (error) { setErr(/relation|schema cache/.test(error.message) ? "Run supabase/grow-module.sql in Supabase first." : error.message); return; }
    router.replace(`/projects/artists/${data.id}`);
  };

  if (err && !m) return <Notice color="#f43f5e">{err}</Notice>;
  if (!row || (!m && loading)) return <Empty>Gathering {row?.name ?? "the artist"}&apos;s numbers…</Empty>;
  if (!m) return <Empty>Nothing found.</Empty>;

  const latest = m.releases[0];
  const isMe = row.is_me;
  const delta = (key: keyof SnapshotMetrics, now: number | null | undefined) => {
    const g = growth(snaps, key, now, 7) ?? growth(snaps, key, now, 1);
    return g ? { v: g.abs, label: `${fmtNum(g.abs)} ${growth(snaps, key, now, 7) ? "this week" : "since yesterday"}` } : undefined;
  };
  const series = (key: keyof SnapshotMetrics) => [...snaps].reverse().map(s => s.metrics[key]).filter((v): v is number => v != null);

  return (
    <div className="space-y-4">
      <button onClick={() => router.push("/projects/artists")} className="text-xs inline-flex items-center gap-1" style={{ color: "var(--text-muted)" }}>
        <ArrowLeft size={12} /> All artists
      </button>

      {/* Header */}
      <Card className="flex flex-wrap items-center gap-4">
        <Avatar src={m.image} size={88} />
        <div className="flex-1 min-w-[200px]">
          <div className="flex items-center gap-2">
            <h2 className="text-3xl font-bold">{m.name}</h2>
            {isMe && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor: "#FBBF2422", color: "#FBBF24" }}>YOU</span>}
          </div>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {m.genres.slice(0, 5).map(g => <span key={g} className="text-[11px] px-2 py-0.5 rounded-full border" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>{g}</span>)}
          </div>
          <div className="flex flex-wrap gap-2 mt-2 text-xs">
            {m.spotify && <ExtLink href={m.spotify.url} color={C.sp}>Spotify</ExtLink>}
            {m.youtube && row.youtube_channel_id && <ExtLink href={`https://www.youtube.com/channel/${row.youtube_channel_id}`} color={C.yt}>YouTube</ExtLink>}
            {(m.instagram || m.instagramPublic) && <ExtLink href={`https://instagram.com/${m.instagram?.username ?? m.instagramPublic?.username}`} color={C.ig}>Instagram</ExtLink>}
            {m.deezer && <ExtLink href={m.deezer.url} color={C.dz}>Deezer</ExtLink>}
            {m.lastfm && <ExtLink href={m.lastfm.url} color={C.lfm}>Last.fm</ExtLink>}
            {m.links.itunesId && <ExtLink href={`https://music.apple.com/artist/${m.links.itunesId}`} color={C.ap}>Apple Music</ExtLink>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {adhoc ? (
            <>
              <Btn color={ACCENT} onClick={() => track(false)}><Plus size={14} /> Track growth</Btn>
              <Btn ghost color="#FBBF24" onClick={() => track(true)}><Star size={14} /> This is me</Btn>
            </>
          ) : (
            <Btn ghost small color={ACCENT} onClick={() => setShowLinks(v => !v)}><Link2 size={13} /> Link accounts</Btn>
          )}
          <Btn ghost small color={ACCENT} onClick={() => load(true)} disabled={loading} title="Fetch fresh numbers"><RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh</Btn>
        </div>
      </Card>

      {showLinks && !adhoc && <LinkAccounts row={row} onSaved={r => { setRow(r); setShowLinks(false); }} />}
      {m.notes.length > 0 && <Notice>{m.notes.map(n => <div key={n}>{n}</div>)}</Notice>}
      {err && <Notice color="#f43f5e">{err}</Notice>}

      {/* Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <Stat label="YouTube subscribers" color={C.yt} value={m.youtube ? (m.youtube.subscribers == null ? "hidden" : (m.youtube.approx ? "≈" : "") + fmtNum(m.youtube.subscribers)) : "—"}
          sub={!row.youtube_channel_id ? "Link the channel" : m.youtube ? `${fmtNum(m.youtube.videos)} videos` : undefined} delta={delta("yt_subs", m.youtube?.subscribers)} />
        <Stat label={m.youtube?.views != null ? "YouTube views" : "Views · last uploads"} color={C.yt}
          value={m.youtube?.views != null ? fmtNum(m.youtube.views) : m.youtube?.recent.length ? fmtNum(m.youtube.recent.reduce((a, v) => a + v.views, 0)) : "—"}
          sub={m.youtube?.views == null && m.youtube?.recent.length ? `${m.youtube.recent.length} latest videos` : undefined} delta={delta("yt_views", m.youtube?.views)} />
        <Stat label="Instagram followers" color={C.ig}
          value={m.instagram ? fmtNum(m.instagram.followers) : m.instagramPublic?.followers != null ? fmtNum(m.instagramPublic.followers) : "—"}
          sub={m.instagram ? (m.instagram.engagementRate != null ? `${m.instagram.engagementRate}% engagement` : `${m.instagram.posts} posts`)
            : m.instagramPublic ? `${fmtNum(m.instagramPublic.posts)} posts` : "Add the username in Link accounts"}
          delta={delta("ig_followers", m.instagram?.followers ?? m.instagramPublic?.followers)} />
        <Stat label="Spotify monthly listeners" color={C.sp} value={m.spotify?.monthlyListeners != null ? fmtNum(m.spotify.monthlyListeners) : "—"}
          sub={!m.links.spotifyId ? "Paste the Spotify link in Link accounts" : m.spotify?.monthlyListeners == null ? <a href="https://artists.spotify.com" target="_blank" rel="noreferrer" className="underline">See Spotify for Artists</a> : undefined}
          delta={delta("sp_listeners", m.spotify?.monthlyListeners)} />
        <Stat label="Last.fm listeners" color={C.lfm} value={fmtNum(m.lastfm?.listeners)} sub={m.lastfm ? `${fmtNum(m.lastfm.plays)} plays` : "Optional (free key)"} delta={delta("lfm_listeners", m.lastfm?.listeners)} />
        <Stat label="Deezer fans" color={C.dz} value={fmtNum(m.deezer?.fans)} sub={m.deezer?.albums ? `${m.deezer.albums} releases` : undefined} delta={delta("dz_fans", m.deezer?.fans)} />
      </div>

      <div className="grid lg:grid-cols-[1fr_380px] gap-4 items-start">
        <div className="space-y-4">
          {/* Next steps */}
          <Card>
            <div className="flex items-center gap-2 mb-3">
              <Sparkles size={16} style={{ color: ACCENT }} />
              <p className="font-bold text-lg">What to do next</p>
            </div>
            {steps.length === 0 ? <Empty>Nothing urgent — keep releasing and posting.</Empty> : <Steps steps={steps} />}
          </Card>

          {/* Releases */}
          <Card>
            <p className="font-bold mb-3">Latest releases</p>
            {!latest ? <Empty>No releases found.</Empty> : (
              <>
                <a href={latest.url} target="_blank" rel="noreferrer" className="flex gap-4 items-center rounded-xl p-3 mb-3 border hover:opacity-90" style={{ borderColor: ACCENT + "55", backgroundColor: ACCENT + "0d" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {latest.artwork && <img src={latest.artwork} alt="" className="w-24 h-24 rounded-lg object-cover" />}
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: ACCENT }}>Newest · {latest.type}</div>
                    <div className="text-xl font-bold">{latest.title}</div>
                    <div className="text-sm" style={{ color: "var(--text-muted)" }}>{fmtDate(latest.date)} · {timeAgo(latest.date)}{latest.tracks ? ` · ${latest.tracks} track${latest.tracks > 1 ? "s" : ""}` : ""}</div>
                    <div className="text-xs mt-1" style={{ color: srcColor(latest.source) }}>Open on {srcName(latest.source)} ↗</div>
                  </div>
                </a>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {m.releases.slice(1, 13).map(r => (
                    <a key={`${r.title}-${r.date}`} href={r.url} target="_blank" rel="noreferrer" className="block hover:opacity-90">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {r.artwork ? <img src={r.artwork} alt="" className="w-full aspect-square rounded-lg object-cover" loading="lazy" /> : <div className="w-full aspect-square rounded-lg" style={{ backgroundColor: "var(--border)" }} />}
                      <div className="text-sm font-medium truncate mt-1">{r.title}</div>
                      <div className="text-xs capitalize" style={{ color: "var(--text-muted)" }}>{r.type} · {r.date.slice(0, 4)}</div>
                    </a>
                  ))}
                </div>
                <p className="text-xs mt-3" style={{ color: "var(--text-muted)" }}>From Apple Music{m.releases.some(r => r.source === "deezer") ? ", Deezer" : ""}{m.releases.some(r => r.source === "spotify") ? " and Spotify" : ""} public catalogues.</p>
              </>
            )}
          </Card>

          {/* Spotify top tracks (public embed page) */}
          {m.spotify?.topTracks && m.spotify.topTracks.length > 0 && (
            <Card>
              <p className="font-bold mb-2">Top tracks on Spotify</p>
              {m.spotify.topTracks.map((t, i) => (
                <a key={t.url} href={t.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 py-1 text-sm hover:opacity-80">
                  <span className="w-5 text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>{i + 1}</span>
                  <span className="truncate flex-1">{t.title} <span style={{ color: "var(--text-muted)" }}>· {t.artists}</span></span>
                  <ExternalLink size={11} style={{ color: C.sp }} />
                </a>
              ))}
            </Card>
          )}

          {/* YouTube */}
          {m.youtube && m.youtube.recent.length > 0 && (
            <Card>
              <p className="font-bold mb-3">Recent YouTube uploads</p>
              <YtBars videos={m.youtube.recent} />
            </Card>
          )}

          {/* Instagram */}
          {m.instagram && m.instagram.recent.length > 0 && (
            <Card>
              <p className="font-bold mb-3">Recent Instagram posts · @{m.instagram.username}</p>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {m.instagram.recent.map(p => (
                  <a key={p.id} href={p.permalink} target="_blank" rel="noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {p.thumb ? <img src={p.thumb} alt="" className="w-full aspect-square object-cover rounded-md" loading="lazy" /> : <div className="w-full aspect-square rounded-md" style={{ backgroundColor: "var(--border)" }} />}
                    <div className="flex gap-2 text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>
                      <span className="inline-flex items-center gap-0.5"><Heart size={10} />{fmtNum(p.likes)}</span>
                      <span className="inline-flex items-center gap-0.5"><MessageCircle size={10} />{fmtNum(p.comments)}</span>
                    </div>
                  </a>
                ))}
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          {/* Growth */}
          <Card>
            <p className="font-bold mb-1">Growth</p>
            {adhoc ? (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>Press <b>Track growth</b> to save daily numbers for this artist.</p>
            ) : snaps.length < 2 ? (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>Tracking started {snaps[snaps.length - 1]?.day ?? "today"}. One snapshot is saved per day when you open this page; charts appear from day 2.</p>
            ) : (
              <div className="space-y-3 mt-2">
                {([["yt_subs", "YouTube subscribers", C.yt], ["sp_listeners", "Spotify monthly listeners", C.sp], ["ig_followers", "Instagram followers", C.ig], ["lfm_listeners", "Last.fm listeners", C.lfm], ["dz_fans", "Deezer fans", C.dz], ["yt_views", "YouTube views", C.yt]] as const).map(([k, label, col]) => {
                  const s = series(k);
                  if (s.length < 2) return null;
                  const g30 = growth(snaps, k, s[s.length - 1], 30);
                  return (
                    <div key={k}>
                      <div className="flex justify-between text-xs"><span>{label}</span>
                        <span className="tabular-nums" style={{ color: (g30?.abs ?? s[s.length - 1] - s[0]) >= 0 ? "#22c55e" : "#f43f5e" }}>
                          {(() => { const d = g30?.abs ?? s[s.length - 1] - s[0]; return `${d >= 0 ? "+" : ""}${fmtNum(d)}${g30?.pct != null ? ` (${g30.pct.toFixed(1)}%) 30 d` : ` since ${snaps[snaps.length - 1].day}`}`; })()}
                        </span>
                      </div>
                      <Sparkline values={s} color={col} />
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Trending in genre */}
          {trend.length > 0 && (
            <Card>
              <p className="font-bold">Trending in {GENRES.find(g => g.id === gid)?.label ?? "music"}</p>
              <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>Worldwide, right now</p>
              {trend.slice(0, 8).map((t, i) => (
                <a key={t.key} href={t.links.youtube} target="_blank" rel="noreferrer" className="flex items-center gap-2 py-1 text-sm hover:opacity-80">
                  <span className="w-4 text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>{i + 1}</span>
                  <span className="truncate flex-1">{t.title} <span style={{ color: "var(--text-muted)" }}>· {t.artist}</span></span>
                </a>
              ))}
            </Card>
          )}

          {/* Similar artists */}
          {m.lastfm && m.lastfm.similar.length > 0 && (
            <Card>
              <p className="font-bold mb-2">Similar artists</p>
              <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>Listeners of {m.name} also play these — good collab and playlist targets.</p>
              <div className="flex flex-wrap gap-1.5">
                {m.lastfm.similar.map(s => (
                  <button key={s.name} onClick={() => router.push(`/projects/artists/view?name=${encodeURIComponent(s.name)}`)}
                    className="text-xs px-2.5 py-1 rounded-full border hover:opacity-80" style={{ borderColor: ACCENT + "55", color: ACCENT }}>{s.name}</button>
                ))}
              </div>
            </Card>
          )}

          {m.lastfm?.bio && (
            <Card>
              <p className="font-bold mb-1">About</p>
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>{m.lastfm.bio}</p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Steps({ steps }: { steps: Step[] }) {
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
                <div key={s.id} className="rounded-xl border" style={{ borderColor: open === s.id ? col + "77" : "var(--border)" }}>
                  <button onClick={() => setOpen(open === s.id ? null : s.id)} className="w-full text-left px-3 py-2.5 flex items-center gap-2">
                    <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold flex-shrink-0" style={{ backgroundColor: col + "22", color: col }}>{AREA_LABEL[s.area]}</span>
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

function YtBars({ videos }: { videos: NonNullable<ArtistMetrics["youtube"]>["recent"] }) {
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

function LinkAccounts({ row, onSaved }: { row: WatchRow; onSaved: (r: WatchRow) => void }) {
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

function ExtLink({ href, color, children }: { href: string; color: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border hover:opacity-80" style={{ borderColor: color + "55", color }}>{children}<ExternalLink size={10} /></a>;
}

const srcName = (s: string) => s === "spotify" ? "Spotify" : s === "apple" ? "Apple Music" : "Deezer";
const srcColor = (s: string) => s === "spotify" ? C.sp : s === "apple" ? C.ap : C.dz;
const fmtDate = (d: string) => new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
