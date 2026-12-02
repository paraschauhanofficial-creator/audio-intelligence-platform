"use client";
// /projects/artists/[id] — one artist: numbers, growth, latest releases, what to do next.
//   [id] = a row in artist_watch (tracked: growth is saved daily)
//   [id] = "view" with ?name=&deezer=&itunes= (just looking, nothing saved)

import { Suspense, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { RefreshCw, Star, Plus, Link2, ExternalLink, ArrowLeft, Heart, MessageCircle, Sparkles } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { GrowShell, Card, Btn, Empty, Notice, Stat, Sparkline, Avatar, timeAgo } from "@/components/grow/ui";
import { fmtNum, GENRES } from "@/lib/music/types";
import { growth } from "@/intelligence/career/nextSteps";
import { P, BRAND, alpha } from "@/components/grow/theme";
import { useArtistData, WATCH_COLS, Steps, YtBars, LinkAccounts, ExtLink, srcName, srcColor, fmtDate, type WatchRow } from "@/components/grow/artist";

const ACCENT = P.accent;
const C = BRAND;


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
  const [showLinks, setShowLinks] = useState(false);
  const [rowErr, setRowErr] = useState("");

  // 1. Who is it?
  useEffect(() => {
    (async () => {
      if (adhoc) {
        setRow({ id: "view", user_id: uid, name: sp.get("name") ?? "", is_me: false, image: null, genre: null,
          deezer_id: sp.get("deezer") ? Number(sp.get("deezer")) : null, itunes_id: sp.get("itunes") ? Number(sp.get("itunes")) : null,
          spotify_id: null, youtube_channel_id: null, lastfm_name: null, instagram_username: null });
        return;
      }
      const { data, error } = await supabase.from("artist_watch").select(WATCH_COLS).eq("id", id).single();
      if (error || !data) { setRowErr("Artist not found."); return; }
      const r = data as WatchRow;
      if (r.is_me) { router.replace("/projects/grow"); return; }   // your own page is Artist Home
      setRow(r);
    })();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2. Numbers, growth, trend and coach (shared with Artist Home)
  const { m, snaps, trend, gid, steps, loading, err: dataErr, setErr, load, delta, series } = useArtistData(row, uid, !adhoc);
  const err = rowErr || dataErr;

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

  if (err && !m) return <Notice color={P.down}>{err}</Notice>;
  if (!row || (!m && loading)) return <Empty>Gathering {row?.name ?? "the artist"}&apos;s numbers…</Empty>;
  if (!m) return <Empty>Nothing found.</Empty>;

  const latest = m.releases[0];
  const isMe = row.is_me;

  return (
    <div className="space-y-4">
      <button onClick={() => router.push("/projects/grow#artists")} className="text-xs inline-flex items-center gap-1" style={{ color: "var(--text-muted)" }}>
        <ArrowLeft size={12} /> Artist Home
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
              <Btn ghost color={P.warn} onClick={() => track(true)}><Star size={14} /> This is me</Btn>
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
                <a href={latest.url} target="_blank" rel="noreferrer" className="flex gap-4 items-center rounded-xl p-3 mb-3 border hover:opacity-90" style={{ borderColor: alpha(ACCENT, 0.33), backgroundColor: alpha(ACCENT, 0.05) }}>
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
                    className="text-xs px-2.5 py-1 rounded-full border hover:opacity-80" style={{ borderColor: alpha(ACCENT, 0.33), color: ACCENT }}>{s.name}</button>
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

