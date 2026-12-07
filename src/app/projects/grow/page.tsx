"use client";
// /projects/grow — Artist Home. Everything for the signed-in artist under one roof:
// header with connect buttons → numbers → popular tracks + coach → upload & schedule →
// latest releases in a chosen genre → trending → growth → artists you follow.
// Dark petrol-teal theme; data comes from public pages first (see claude/grow-module.md).

import VersionTag from "@/components/VersionTag";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Play, Upload, Link2, RefreshCw, Check, ExternalLink, Sparkles, CalendarClock, Music2, SquarePlay, Camera, Disc3, ChevronDown } from "lucide-react";
import { supabase } from "@/lib/supabase";
import Navbar from "@/components/Navbar";
import { Notice, Empty, Sparkline, timeAgo, useDark } from "@/components/grow/ui";
import { P, BRAND, alpha, petrolVars } from "@/components/grow/theme";
import { useArtistData, resolveYoutubeForMe, WATCH_COLS, Steps, YtBars, LinkAccounts, fmtDate, type WatchRow } from "@/components/grow/artist";
import { PublishPanel, type Accounts } from "@/components/grow/PublishPanel";
import { TrendingPanel } from "@/components/grow/TrendingPanel";
import { FollowPanel } from "@/components/grow/FollowPanel";
import { api, cachedApi } from "@/lib/music/client";
import { fmtNum, GENRES, REGIONS, type GenreRelease, type ScheduledPost } from "@/lib/music/types";
import { growth } from "@/intelligence/career/nextSteps";

const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "publish", label: "Upload & schedule" },
  { id: "releases", label: "Releases in your genre" },
  { id: "trending", label: "Trending" },
  { id: "growth", label: "Growth" },
  { id: "artists", label: "Artists you follow" },
];

export default function GrowPage() {
  return <Suspense fallback={null}><Home /></Suspense>;
}

function Home() {
  const router = useRouter();
  const [uid, setUid] = useState<string | null>(null);
  const [row, setRow] = useState<WatchRow | null | undefined>(undefined);   // undefined = loading, null = not set up
  const [tableMissing, setTableMissing] = useState(false);
  const dark = useDark();

  const loadMe = async (userId: string) => {
    const { data, error } = await supabase.from("artist_watch").select(WATCH_COLS).eq("user_id", userId).eq("is_me", true).maybeSingle();
    if (error) { setTableMissing(/relation|does not exist|schema cache/i.test(error.message)); setRow(null); return; }
    setRow(data ? await resolveYoutubeForMe(data as WatchRow) : null);
  };
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) { router.push("/login"); return; }
      setUid(user.id); loadMe(user.id);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Jump to #section after OAuth redirects etc.
  useEffect(() => {
    if (row === undefined) return;
    const h = window.location.hash.slice(1);
    if (h) setTimeout(() => document.getElementById(h)?.scrollIntoView({ behavior: "smooth" }), 400);
  }, [row]);

  return (
    <div className="min-h-screen" style={petrolVars(dark)}>
      <div className="relative z-50"><Navbar accentColor={P.accent} /></div>
      {!uid || row === undefined ? <div className="py-24 text-center text-sm" style={{ color: P.muted }}>Loading your artist home…</div>
        : row === null ? <Onboarding uid={uid} tableMissing={tableMissing} onMe={() => loadMe(uid)} />
        : <ArtistHome uid={uid} row={row} setRow={setRow} />}
    </div>
  );
}

// ── First visit: find yourself ─────────────────────────────────────────────

function Onboarding({ uid, tableMissing, onMe }: { uid: string; tableMissing: boolean; onMe: () => void }) {
  return (
    <div className="max-w-4xl mx-auto px-6 py-14">
      <p className="text-[11px] font-bold uppercase tracking-[0.25em]" style={{ color: P.accent }}>Artist Home</p>
      <h1 className="text-5xl font-black tracking-tight mt-2">Let&apos;s find you.</h1><VersionTag id="grow" className="mt-2" />
      <p className="mt-3 mb-8" style={{ color: P.muted }}>
        Search your artist name and press <b style={{ color: P.text }}>This is me</b>. Your Spotify listeners, YouTube, Instagram, releases,
        growth and a weekly plan will all live here — plus posting to YouTube and Instagram.
      </p>
      {tableMissing && <div className="mb-4"><Notice>The Grow tables aren&apos;t in Supabase yet. Run <b>supabase/grow-module.sql</b> once in Supabase → SQL Editor, then reload.</Notice></div>}
      <FollowPanel uid={uid} onboarding onMe={onMe} />
    </div>
  );
}

// ── The page ───────────────────────────────────────────────────────────────

function ArtistHome({ uid, row, setRow }: { uid: string; row: WatchRow; setRow: (r: WatchRow) => void }) {
  const { m, snaps, steps, gid, loading, err, load, delta, series } = useArtistData(row, uid, true);
  const [acc, setAcc] = useState<Accounts | null>(null);
  // a fresh home with nothing linked yet opens the links form straight away
  const [showLinks, setShowLinks] = useState(() => !row.deezer_id && !row.itunes_id && !row.spotify_id && !row.youtube_channel_id && !row.instagram_username);
  const [active, setActive] = useState("overview");
  const [queue, setQueue] = useState<ScheduledPost[]>([]);

  // Social connections for the header buttons (the Publish panel refreshes them too)
  useEffect(() => { api<Accounts>("/api/social/accounts").then(setAcc).catch(() => null); }, []);
  // Small "coming up" list for the overview (tiny rows; refreshed when the runner posts)
  const loadQueue = () => supabase.from("scheduled_posts").select("id,scheduled_at,status,targets,caption,yt,media_name,results,ig_kind")
    .eq("user_id", uid).order("scheduled_at", { ascending: false }).limit(6).then(({ data }) => setQueue((data ?? []) as ScheduledPost[]));
  useEffect(() => {
    loadQueue();
    const f = () => loadQueue();
    window.addEventListener("nk-publish-ran", f);
    return () => window.removeEventListener("nk-publish-ran", f);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Highlight the tab of the section in view
  useEffect(() => {
    const ob = new IntersectionObserver(es => {
      const vis = es.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id);
    }, { rootMargin: "-140px 0px -55% 0px" });
    SECTIONS.forEach(s => { const el = document.getElementById(s.id); if (el) ob.observe(el); });
    return () => ob.disconnect();
  }, [m]);
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const openLinks = () => { setShowLinks(true); setTimeout(() => go("links"), 50); };
  const connectYoutube = async () => {
    try { const { url } = await api<{ url: string }>("/api/social/google/start", { method: "POST" }); window.location.href = url; } catch { go("publish"); }
  };
  // Instagram login needs https; on localhost the Publish panel offers the token option
  const connectInstagram = async () => {
    if (acc?.keys.instagramLogin && location.protocol === "https:") {
      try { const { url } = await api<{ url: string }>("/api/social/instagram/start", { method: "POST" }); window.location.href = url; return; } catch { /* fall back */ }
    }
    go("publish");
  };

  const image = m?.spotify?.image ?? m?.image ?? row.image ?? undefined;
  const listeners = m?.spotify?.monthlyListeners;
  const latest = m?.releases[0];

  return (
    <>
      {/* ── Header ─────────────────────────────────────────────── */}
      <header className="relative overflow-hidden" style={{ minHeight: 400 }}>
        {image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="absolute right-0 top-0 h-full w-[62%] object-cover" style={{ objectPosition: "center 25%" }} onError={e => { e.currentTarget.style.display = "none"; }} />
        )}
        <div className="absolute inset-0" style={{ background: `linear-gradient(90deg, ${P.bg} 34%, rgba(${P.bgRgb},0.78) 55%, rgba(${P.bgRgb},0.12) 100%), linear-gradient(180deg, rgba(${P.bgRgb},0) 55%, ${P.bg} 100%)` }} />
        <div className="absolute inset-0 mix-blend-color" style={{ background: "rgba(15,118,110,0.35)" }} />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 md:px-10 pt-10 sm:pt-14 pb-8 flex flex-col justify-end" style={{ minHeight: 400 }}>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span className="w-5 h-5 rounded-full flex items-center justify-center" style={{ backgroundColor: P.primary, color: P.primaryText }}><Check size={12} strokeWidth={3} /></span>
            Your artist home
          </div>
          <h1 className="font-black tracking-tight leading-none mt-2" style={{ fontSize: "clamp(48px, 8vw, 104px)", letterSpacing: "-0.03em" }}>{row.name}</h1>
          <div className="mt-3 text-base font-semibold flex flex-wrap items-baseline gap-2">
            {listeners != null ? <>{listeners.toLocaleString()} monthly listeners</> : m?.youtube?.subscribers != null ? <>{fmtNum(m.youtube.subscribers)} YouTube subscribers</> : <span style={{ color: P.muted }}>{loading ? "Reading your numbers…" : "Link Spotify to show monthly listeners"}</span>}
            {(() => { const d = delta("sp_listeners", listeners); return d && d.v !== 0 ? <span className="text-sm" style={{ color: d.v > 0 ? P.up : P.down }}>{d.v > 0 ? "▲" : "▼"} {d.label}</span> : null; })()}
          </div>

          {/* Connect / link buttons */}
          <div className="flex flex-wrap gap-2 mt-4">
            <ConnectChip label="Spotify" color={BRAND.sp} Icon={Music2} state={row.spotify_id ? "linked" : "off"} href={m?.spotify?.url}
              action={row.spotify_id ? null : { label: "Link", run: openLinks }} />
            <ConnectChip label="YouTube" color={BRAND.yt} Icon={SquarePlay}
              state={acc?.youtube.connected ? "connected" : row.youtube_channel_id ? "linked" : "off"}
              href={row.youtube_channel_id ? `https://www.youtube.com/channel/${row.youtube_channel_id}` : undefined}
              action={acc?.youtube.connected ? null
                : acc?.keys.googleOAuth ? { label: row.youtube_channel_id ? "Connect to post" : "Connect", run: connectYoutube }
                : row.youtube_channel_id ? null : { label: "Link", run: openLinks }} />
            <ConnectChip label="Instagram" color={BRAND.ig} Icon={Camera}
              state={acc?.instagram.connected ? "connected" : row.instagram_username ? "linked" : "off"}
              href={row.instagram_username ? `https://instagram.com/${row.instagram_username}` : undefined}
              action={acc?.instagram.connected ? null : !row.instagram_username ? { label: "Link", run: openLinks } : { label: "Connect to post", run: connectInstagram }} />
            <ConnectChip label="Apple Music" color={BRAND.ap} Icon={Disc3} state={row.itunes_id || m?.links.itunesId ? "linked" : "off"}
              href={m?.links.itunesId ? `https://music.apple.com/artist/${m.links.itunesId}` : undefined} />
            {m?.genres.slice(0, 2).map(g => <span key={g} className="text-xs px-3 py-1.5 rounded-full border" style={{ borderColor: P.border, color: P.muted, backgroundColor: `rgba(${P.bgRgb},0.55)` }}>{g}</span>)}
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-6">
            {m?.spotify?.topTracks?.[0] && (
              <a href={m.spotify.topTracks[0].url} target="_blank" rel="noreferrer" title={`Play ${m.spotify.topTracks[0].title}`}
                className="w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition hover:scale-105" style={{ backgroundColor: P.primary, color: P.primaryText }}>
                <Play size={22} fill="currentColor" />
              </a>
            )}
            <HeroBtn primary onClick={() => go("publish")}><Upload size={15} /> Upload &amp; schedule</HeroBtn>
            <HeroBtn onClick={() => showLinks ? setShowLinks(false) : openLinks()}><Link2 size={15} /> Link accounts</HeroBtn>
            <HeroBtn onClick={() => load(true)} title="Fetch fresh numbers" label="Refresh numbers"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></HeroBtn>
          </div>
        </div>
      </header>

      {/* ── Section tabs ───────────────────────────────────────── */}
      <nav className="sticky z-40 border-b" style={{ top: "var(--nav-h, 64px)", backgroundColor: `rgba(${P.bgRgb},0.92)`, backdropFilter: "blur(10px)", borderColor: P.border }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-10 py-3 flex gap-1.5 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
          {SECTIONS.map(s => (
            <button key={s.id} onClick={() => go(s.id)} className="text-sm px-4 py-1.5 rounded-full whitespace-nowrap transition"
              style={active === s.id ? { backgroundColor: P.accent, color: P.primaryText, fontWeight: 700 } : { color: P.muted }}>{s.label}</button>
          ))}
        </div>
      </nav>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 md:px-10 pb-20">
        <div id="links" style={{ scrollMarginTop: 140 }}>
          {showLinks && <div className="pt-6"><LinkAccounts row={row} onSaved={r => { setRow(r); setShowLinks(false); }} /></div>}
        </div>
        {m && m.notes.length > 0 && <div className="pt-4"><Notice>{m.notes.map(n => <div key={n}>{n}</div>)}</Notice></div>}
        {err && <div className="pt-4"><Notice color={P.down}>{err}</Notice></div>}

        {/* Overview */}
        <Section id="overview">
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Tile label="Spotify listeners" color={BRAND.sp} value={listeners != null ? fmtNum(listeners) : "—"} delta={delta("sp_listeners", listeners)} spark={series("sp_listeners")}
              sub={!row.spotify_id ? "Link Spotify" : undefined} />
            <Tile label="YouTube subscribers" color={BRAND.yt} value={m?.youtube?.subscribers != null ? `${m.youtube.approx ? "≈" : ""}${fmtNum(m.youtube.subscribers)}` : "—"}
              delta={delta("yt_subs", m?.youtube?.subscribers)} spark={series("yt_subs")} sub={!row.youtube_channel_id ? "Link YouTube" : m?.youtube ? `${fmtNum(m.youtube.videos)} videos` : undefined} />
            <Tile label="Instagram followers" color={BRAND.ig} value={fmtNum(m?.instagram?.followers ?? m?.instagramPublic?.followers)}
              delta={delta("ig_followers", m?.instagram?.followers ?? m?.instagramPublic?.followers)} spark={series("ig_followers")}
              sub={m?.instagram?.engagementRate != null ? `${m.instagram.engagementRate}% engagement` : !row.instagram_username ? "Link Instagram" : undefined} />
            {(() => {
              const vids = m?.youtube?.recent ?? [];
              const best = [...vids].sort((a, b) => b.views - a.views)[0];
              return <Tile label={`Views · last ${vids.length || 15}`} color={BRAND.yt} value={vids.length ? fmtNum(vids.reduce((a, v) => a + v.views, 0)) : "—"}
                sub={best ? `best: ${best.title.split(/[|(-]/)[0].trim().slice(0, 22)} · ${fmtNum(best.views)}` : undefined} />;
            })()}
            <Tile label="Latest release" color={P.accent} value={latest ? timeAgo(latest.date).replace(" ago", "") : "—"} small
              sub={latest ? `“${latest.title}” · ${latest.type}` : "No release found yet"} />
            {(() => {
              const now = steps.filter(s => s.priority === 1).length, month = steps.filter(s => s.priority === 2).length;
              return <Tile label="Your plan" color={P.warn} small onClick={() => go("overview-plan")}
                value={now ? `${now} this week` : month ? `${month} this month` : steps.length ? "On track" : "—"}
                sub={now ? "tap to see what to do" : month ? "nothing urgent this week" : `${steps.length} tips to keep in mind`} />;
            })()}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_400px] gap-5 mt-6">
            <div className="space-y-5">
              <Panel title="Popular" hint={m?.spotify?.topTracks?.length ? "on Spotify" : m?.youtube?.recent.length ? "on YouTube" : ""}>
                {m?.spotify?.topTracks?.length ? m.spotify.topTracks.slice(0, 5).map((t, i) => (
                  <TrackRow key={t.url} i={i} title={t.title} sub={t.artists} href={t.url} img={undefined} right={i === 0 && latest && t.title.toLowerCase().includes(latest.title.toLowerCase()) ? "NEW" : undefined} />
                )) : m?.youtube?.recent.length ? [...m.youtube.recent].sort((a, b) => b.views - a.views).slice(0, 5).map((v, i) => (
                  <TrackRow key={v.id} i={i} title={v.title} sub={`${fmtNum(v.views)} views · ${timeAgo(v.publishedAt)}`} href={`https://www.youtube.com/watch?v=${v.id}`} img={v.thumb} />
                )) : <Empty>{loading ? "Loading…" : "Link Spotify or YouTube to see your popular tracks."}</Empty>}
              </Panel>
              <Panel id="overview-plan" title="What to do next" hint="your coach · updates with your numbers" icon={<Sparkles size={16} style={{ color: P.accent }} />}>
                {steps.length ? <Steps steps={steps} /> : <Empty>{loading ? "Thinking…" : "Nothing urgent — keep releasing and posting."}</Empty>}
              </Panel>
            </div>

            <div className="space-y-5">
              <Panel title="Artist pick" hint="your latest release">
                {latest ? (
                  <a href={latest.url} target="_blank" rel="noreferrer" className="block rounded-xl overflow-hidden relative group" style={{ aspectRatio: "16/10", background: "linear-gradient(135deg, #0F766E, #0b2a31 70%)" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {(latest.artwork ?? image) && <img src={(latest.artwork ?? image)!.replace("300x300", "600x600")} alt="" className="absolute inset-0 w-full h-full object-cover transition group-hover:scale-105" onError={e => { e.currentTarget.style.display = "none"; }} />}
                    <div className="absolute inset-0" style={{ background: "linear-gradient(180deg, transparent 35%, rgba(4,20,24,0.92))" }} />
                    <div className="absolute left-4 bottom-4 right-4" style={{ color: "#F0FDFA" }}>
                      <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "#5EEAD4" }}>{latest.type} · {fmtDate(latest.date)}</div>
                      <div className="text-2xl font-black">{latest.title}</div>
                      <div className="text-xs" style={{ color: "rgba(240,253,250,0.75)" }}>Open ↗</div>
                    </div>
                  </a>
                ) : <Empty>{loading ? "Loading…" : "No releases found yet."}</Empty>}
              </Panel>

              <Panel title="Coming up" hint="posts & reminders" icon={<CalendarClock size={16} style={{ color: P.accent }} />}>
                {queue.filter(q => ["scheduled", "reminder", "processing", "publishing", "draft"].includes(q.status)).slice(0, 4).map(q => (
                  <div key={q.id} className="flex items-center gap-2 py-2 border-t text-sm first:border-t-0" style={{ borderColor: P.border }}>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor: q.status === "reminder" ? alpha("#8B5CF6", 0.16) : P.tint, color: q.status === "reminder" ? "#8B5CF6" : P.accent }}>
                      {q.status === "reminder" ? "Your turn" : q.status === "scheduled" ? "Scheduled" : "Working"}
                    </span>
                    <span className="flex-1 truncate">{q.yt?.title || q.caption?.split("\n")[0] || q.media_name}</span>
                    <span className="text-xs" style={{ color: P.muted }}>{new Date(q.scheduled_at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}</span>
                  </div>
                ))}
                {!queue.some(q => ["scheduled", "reminder", "processing", "publishing", "draft"].includes(q.status)) && <p className="text-sm" style={{ color: P.muted }}>Nothing scheduled.</p>}
                <button onClick={() => go("publish")} className="mt-3 w-full rounded-xl py-2.5 text-sm font-bold flex items-center justify-center gap-2" style={{ backgroundColor: P.primary, color: P.primaryText }}>
                  <Upload size={15} /> Upload &amp; schedule a post
                </button>
              </Panel>
            </div>
          </div>
        </Section>

        {/* Upload & schedule */}
        <Section id="publish" title="Upload & schedule" hint="Write it once — YouTube and Instagram, now or later">
          <PublishPanel uid={uid} onAccounts={a => { setAcc(a); loadQueue(); }} />
        </Section>

        {/* Latest releases */}
        <Section id="releases">
          <Releases defaultGenre={gid} />
        </Section>

        {/* Trending */}
        <Section id="trending" title="Trending now" hint="YouTube · Apple Music · Deezer · Last.fm, merged">
          <TrendingPanel />
        </Section>

        {/* Growth */}
        <Section id="growth" title="Growth" hint={snaps.length > 1 ? `tracking since ${snaps[snaps.length - 1].day}` : "one snapshot a day, saved when you open this page"}>
          <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-2 gap-5">
            <Panel title="Your numbers over time">
              {snaps.length < 2 ? <p className="text-sm" style={{ color: P.muted }}>Tracking started {snaps[0]?.day ?? "today"}. Charts appear from day 2 — just open Artist Home now and then.</p> : (
                <div className="space-y-4">
                  {([["sp_listeners", "Spotify monthly listeners", BRAND.sp], ["yt_subs", "YouTube subscribers", BRAND.yt], ["ig_followers", "Instagram followers", BRAND.ig], ["yt_views", "YouTube views", BRAND.yt], ["dz_fans", "Deezer fans", BRAND.dz]] as const).map(([k, label, col]) => {
                    const s = series(k);
                    if (s.length < 2) return null;
                    const g30 = growth(snaps, k, s[s.length - 1], 30);
                    const d = g30?.abs ?? s[s.length - 1] - s[0];
                    return (
                      <div key={k}>
                        <div className="flex justify-between text-xs mb-1"><span>{label}</span>
                          <span className="tabular-nums" style={{ color: d >= 0 ? P.up : P.down }}>{d >= 0 ? "+" : ""}{fmtNum(d)}{g30?.pct != null ? ` (${g30.pct.toFixed(1)}%) · 30 d` : ""}</span></div>
                        <Sparkline values={s} color={col} height={44} />
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
            <Panel title="Recent YouTube uploads">
              {m?.youtube?.recent.length ? <YtBars videos={m.youtube.recent} /> : <p className="text-sm" style={{ color: P.muted }}>Link your YouTube channel to see views per upload.</p>}
            </Panel>
          </div>
        </Section>

        {/* Artists you follow */}
        <Section id="artists" title="Artists you follow" hint="compare growth and see what's working for others">
          <FollowPanel uid={uid} />
        </Section>
      </main>
    </>
  );
}

// ── Latest releases in a genre ─────────────────────────────────────────────

function Releases({ defaultGenre }: { defaultGenre: string }) {
  const options = GENRES.filter(g => g.apple || g.id === "all");
  const [genre, setGenre] = useState<string>("");
  const [region, setRegion] = useState("world");
  const [list, setList] = useState<GenreRelease[] | null>(null);
  const [note, setNote] = useState("");
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    setTimeout(() => document.addEventListener("pointerdown", close), 0);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  useEffect(() => {
    if (picked.current) return;
    let g = defaultGenre;
    try { g = localStorage.getItem("nk-releases-genre") ?? g; } catch { /* */ }
    if (!options.some(o => o.id === g)) g = "all";
    setGenre(g);
  }, [defaultGenre]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!genre) return;
    setList(null); setNote(""); setMore(false);
    cachedApi<{ releases: GenreRelease[]; note?: string }>(`/api/music/releases?genre=${genre}&region=${region}`, 3 * 3600_000)
      .then(r => {
        // the charts feed can list the same release twice (editions / regions) — show it once
        const seen = new Set<string>();
        setList(r.releases.filter(x => { const k = `${x.title}|${x.artist}`.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }));
        setNote(r.note ?? "");
      })
      .catch(e => { setList([]); setNote((e as Error).message); });
  }, [genre, region]);

  const pick = (g: string) => { picked.current = true; setGenre(g); setOpen(false); try { localStorage.setItem("nk-releases-genre", g); } catch { /* */ } };
  const label = options.find(o => o.id === genre)?.label ?? "All genres";
  const shown = (list ?? []).slice(0, more ? 40 : 14);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <h2 className="text-2xl md:text-3xl font-black tracking-tight flex items-center gap-2 relative">
          Latest releases in
          <button onClick={() => setOpen(o => !o)} className="inline-flex items-center gap-1" style={{ color: P.accent }}>{label} <ChevronDown size={22} /></button>
          {open && (
            <div ref={menuRef} className="absolute left-0 top-full mt-2 z-30 rounded-xl border p-2 grid grid-cols-2 gap-1 text-sm font-medium shadow-xl" style={{ width: "min(380px, 88vw)", backgroundColor: P.surfaceSolid, borderColor: P.borderStrong }}>
              {options.map(o => <button key={o.id} onClick={() => pick(o.id)} className="text-left px-3 py-1.5 rounded-lg" style={genre === o.id ? { backgroundColor: P.tint, color: P.accent } : { color: P.text }}>{o.label}</button>)}
            </div>
          )}
        </h2>
        <div className="flex items-center gap-2 text-xs" style={{ color: P.muted }}>
          <span>last 60 days · from the free Apple Music charts</span>
          <select value={region} onChange={e => setRegion(e.target.value)} className="rounded-lg px-2 py-1.5 border outline-none text-xs" style={{ backgroundColor: P.bg, borderColor: P.border, color: P.text }}>
            {REGIONS.map(r => <option key={r.code} value={r.code}>{r.flag} {r.label}</option>)}
          </select>
        </div>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-2 mb-4">
        {[...options.filter(o => o.id === genre), ...options.filter(o => o.id !== genre)].slice(0, 14).map(o => (
          <button key={o.id} onClick={() => pick(o.id)} className="text-xs px-3 py-1.5 rounded-full border whitespace-nowrap"
            style={genre === o.id ? { borderColor: P.accent, color: P.accent, backgroundColor: P.tint, fontWeight: 700 } : { borderColor: P.border, color: P.muted }}>{o.label}</button>
        ))}
      </div>
      {list === null ? <Empty>Looking for new releases…</Empty> : list.length === 0 ? <Empty>{note || "No new releases charting in this genre right now — try another genre or country."}</Empty> : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4">
            {shown.map(r => (
              <a key={`${r.title}-${r.artist}`} href={r.url} target="_blank" rel="noreferrer" className="group block">
                <div className="relative aspect-square rounded-xl overflow-hidden border" style={{ borderColor: P.border, background: `linear-gradient(135deg, ${alpha(P.primary, 0.35)}, ${alpha(P.accent, 0.08)})` }}>
                  <Disc3 size={34} className="absolute inset-0 m-auto" style={{ color: P.accent, opacity: 0.5 }} />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {r.artwork && <img src={r.artwork} alt="" loading="lazy" className="relative w-full h-full object-cover transition group-hover:scale-105" onError={e => { e.currentTarget.style.display = "none"; }} />}
                  <span className="absolute right-2 bottom-2 w-10 h-10 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition shadow-lg" style={{ backgroundColor: P.primary, color: P.primaryText }}><Play size={16} fill="currentColor" /></span>
                  {Date.now() - Date.parse(r.date) < 8 * 86400_000 && <span className="absolute left-2 top-2 text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor: P.accent, color: P.primaryText }}>NEW</span>}
                </div>
                <div className="font-semibold text-sm mt-2 truncate">{r.title}</div>
                <div className="text-xs truncate" style={{ color: P.muted }}>{r.artist}</div>
                <div className="text-[11px]" style={{ color: P.muted }}>{timeAgo(r.date)} · {r.kind} · #{r.rank}</div>
              </a>
            ))}
          </div>
          {list.length > 14 && <button onClick={() => setMore(v => !v)} className="mt-4 text-sm font-semibold" style={{ color: P.accent }}>{more ? "Show less" : `Show all ${list.length}`}</button>}
        </>
      )}
    </>
  );
}

// ── Small pieces ───────────────────────────────────────────────────────────

function Section({ id, title, hint, children }: { id: string; title?: string; hint?: string; children: ReactNode }) {
  return (
    <section id={id} className="pt-10" style={{ scrollMarginTop: 130 }}>
      {title && (
        <div className="flex flex-wrap items-end justify-between gap-2 mb-4">
          <h2 className="text-2xl md:text-3xl font-black tracking-tight">{title}</h2>
          {hint && <span className="text-xs" style={{ color: P.muted }}>{hint}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

function Panel({ id, title, hint, icon, children }: { id?: string; title: string; hint?: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <div id={id} className="rounded-2xl border p-4 md:p-5" style={{ backgroundColor: P.surface, borderColor: P.border, scrollMarginTop: 140 }}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="text-xl font-extrabold flex items-center gap-2">{icon}{title}</h3>
        {hint && <span className="hidden sm:inline text-xs text-right" style={{ color: P.muted }}>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Tile({ label, value, color, sub, delta, spark, small, onClick }: { label: string; value: string; color: string; sub?: string; delta?: { v: number | null; label: string }; spark?: number[]; small?: boolean; onClick?: () => void }) {
  return (
    <div onClick={onClick} role={onClick ? "button" : undefined} className={`rounded-2xl border p-4 min-w-0 ${onClick ? "cursor-pointer transition hover:brightness-110" : ""}`} style={{ backgroundColor: P.surface, borderColor: P.border }}>
      <div className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wider font-bold" style={{ color: P.muted }}>
        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color }} />{label}
      </div>
      <div className={`${small ? "text-xl mt-2" : "text-3xl mt-1"} font-extrabold tabular-nums`}>{value}</div>
      {delta && delta.v != null && delta.v !== 0 && <div className="text-xs mt-0.5" style={{ color: delta.v > 0 ? P.up : P.down }}>{delta.v > 0 ? "▲" : "▼"} {delta.label}</div>}
      {sub && <div className="text-xs mt-0.5 truncate" style={{ color: P.muted }}>{sub}</div>}
      {spark && spark.length > 1 && <div className="mt-2"><Sparkline values={spark} color={P.accent} height={28} /></div>}
    </div>
  );
}

function TrackRow({ i, title, sub, href, img, right }: { i: number; title: string; sub: string; href: string; img?: string; right?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="group grid items-center gap-3 px-1 sm:px-2 py-2 rounded-lg transition" style={{ gridTemplateColumns: "20px 44px minmax(0,1fr) auto" }}
      onMouseEnter={e => { e.currentTarget.style.backgroundColor = P.tint; }} onMouseLeave={e => { e.currentTarget.style.backgroundColor = "transparent"; }}>
      <span className="text-sm text-center tabular-nums" style={{ color: P.muted }}>{i + 1}</span>
      {img
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={img} alt="" className="w-11 h-11 rounded object-cover" />
        : <span className="w-11 h-11 rounded flex items-center justify-center" style={{ backgroundColor: P.tint, color: P.accent }}><Music2 size={16} /></span>}
      <span className="min-w-0"><span className="block font-semibold truncate">{title}</span><span className="block text-xs truncate" style={{ color: P.muted }}>{sub}</span></span>
      {right ? <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ backgroundColor: P.tint, color: P.accent }}>{right}</span>
        : <span className="opacity-0 group-hover:opacity-100 hidden sm:block" style={{ color: P.accent }}><ExternalLink size={13} /></span>}
    </a>
  );
}

function HeroBtn({ children, onClick, primary, title, label }: { children: ReactNode; onClick: () => void; primary?: boolean; title?: string; label?: string }) {
  return (
    <button onClick={onClick} title={title} aria-label={label} className="inline-flex items-center gap-2 text-sm font-bold px-5 py-2.5 rounded-full transition hover:brightness-110"
      style={primary ? { backgroundColor: P.primary, color: P.primaryText } : { border: `1px solid ${P.borderStrong}`, color: P.text, backgroundColor: `rgba(${P.bgRgb},0.6)` }}>
      {children}
    </button>
  );
}

/** One social account: linked (we read its public numbers) / connected (we can post) / off. */
function ConnectChip({ label, color, Icon, state, href, action }: {
  label: string; color: string; Icon: typeof Music2; state: "connected" | "linked" | "off"; href?: string; action?: { label: string; run: () => void } | null;
}) {
  const on = state !== "off";
  return (
    <span className="inline-flex items-center rounded-full border overflow-hidden text-xs" style={{ borderColor: on ? alpha(color, 0.4) : P.border, backgroundColor: `rgba(${P.bgRgb},0.65)` }}
      title={state === "connected" ? `${label}: connected — numbers + posting` : state === "linked" ? `${label}: linked — numbers from the public page` : `${label}: not linked`}>
      <a href={href} target={href ? "_blank" : undefined} rel="noreferrer" className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1.5" style={{ color: on ? P.text : P.muted, pointerEvents: href ? "auto" : "none" }}>
        <Icon size={13} style={{ color }} />{label}
        {on && <Check size={12} style={{ color: state === "connected" ? P.up : P.muted }} />}
      </a>
      {action && (
        <button onClick={action.run} className="px-2.5 py-1.5 font-bold border-l" style={{ borderColor: P.border, color: P.accent }}>{action.label}</button>
      )}
    </span>
  );
}
