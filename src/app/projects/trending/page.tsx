"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- parsing third-party API JSON */
// /projects/trending — what the world is playing right now.
// One merged list from YouTube trending music, Apple Music, Deezer and Last.fm,
// filtered by country and genre. Server caches 3 h; the browser caches 1 h.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Play, ExternalLink, UserRound, Flame, Earth } from "lucide-react";
import { GrowShell, Card, Chip, Btn, Empty, Notice, timeAgo } from "@/components/grow/ui";
import { cachedApi } from "@/lib/music/client";
import {
  GENRES, REGIONS, SOURCE_LABEL, SOURCE_COLOR, regionFlag, regionLabel, fmtNum,
  type TrendingResponse, type ChartSource, type MergedTrack, type ChartTrack,
} from "@/lib/music/types";

const ACCENT = "#22D3EE";
const TTL = 3600_000;
type Tab = "all" | ChartSource;

export default function TrendingPage() {
  return (
    <GrowShell accent={ACCENT} title="Trending now" wide
      subtitle="The songs moving right now on YouTube, Apple Music, Deezer and Last.fm — merged into one list.">
      {() => <Trending />}
    </GrowShell>
  );
}

function Trending() {
  const router = useRouter();
  const [region, setRegion] = useState("world");
  const [genre, setGenre] = useState("all");
  const [tab, setTab] = useState<Tab>("all");
  const [data, setData] = useState<TrendingResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [show, setShow] = useState(50);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem("nk-trending-pref") ?? "{}");
      if (s.region) setRegion(s.region);
      if (s.genre) setGenre(s.genre);
    } catch { /* */ }
  }, []);

  const url = `/api/music/trending?region=${region}&genre=${genre}`;
  const load = async (force = false) => {
    setLoading(true); setErr("");
    try { setData(await cachedApi<TrendingResponse>(force ? url + "&fresh=1" : url, TTL, force)); }
    catch (e) { setErr((e as Error).message); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    try { localStorage.setItem("nk-trending-pref", JSON.stringify({ region, genre })); } catch { /* */ }
    setShow(50); load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region, genre]);

  const sources: ChartSource[] = ["youtube", "apple", "deezer", "lastfm"];
  const insights = useMemo(() => data ? buildInsights(data) : null, [data]);

  const openArtist = (name: string, ids?: MergedTrack["ids"]) => {
    const q = new URLSearchParams({ name });
    if (ids?.deezerArtist) q.set("deezer", String(ids.deezerArtist));
    if (ids?.appleArtist) q.set("itunes", String(ids.appleArtist));
    router.push(`/projects/artists/view?${q}`);
  };

  return (
    <div className="space-y-4">
      {/* Filters */}
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Earth size={16} style={{ color: ACCENT }} />
            <select value={region} onChange={e => setRegion(e.target.value)}
              className="rounded-lg px-3 py-2 text-sm border outline-none"
              style={{ backgroundColor: "var(--background)", borderColor: "var(--border)", color: "var(--text)" }}>
              {REGIONS.map(r => <option key={r.code} value={r.code}>{r.flag} {r.label}</option>)}
            </select>
          </div>
          <div className="flex-1" />
          <span className="text-xs" style={{ color: "var(--text-muted)" }}>
            {data ? `Updated ${timeAgo(data.fetchedAt)}` : ""}
          </span>
          <Btn small ghost color={ACCENT} onClick={() => load(true)} disabled={loading} title="Ask every source again (uses API quota)">
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
          </Btn>
        </div>
        <div className="flex gap-2 mt-3 overflow-x-auto pb-1">
          {GENRES.map(g => <Chip key={g.id} color={ACCENT} active={genre === g.id} onClick={() => setGenre(g.id)}>{g.label}</Chip>)}
        </div>
      </Card>

      {/* Source status */}
      {data && (
        <div className="flex flex-wrap gap-2">
          <Chip color={ACCENT} active={tab === "all"} onClick={() => setTab("all")}><Flame size={12} className="inline -mt-0.5" /> Combined · {data.merged.length}</Chip>
          {sources.map(s => {
            const st = data.status[s];
            return (
              <Chip key={s} color={SOURCE_COLOR[s]} active={tab === s} onClick={() => st?.ok && setTab(s)} title={st?.note}>
                <span style={{ opacity: st?.ok ? 1 : 0.5 }}>{SOURCE_LABEL[s]} · {st?.ok ? st.count : "off"}</span>
              </Chip>
            );
          })}
          <a href="https://charts.spotify.com/charts/overview/global" target="_blank" rel="noreferrer"
            className="text-xs px-3 py-1.5 rounded-full border inline-flex items-center gap-1" style={{ borderColor: "#1DB95455", color: "#1DB954" }}
            title="Spotify doesn't offer its charts through an API — this opens them on Spotify">
            Spotify Charts <ExternalLink size={11} />
          </a>
        </div>
      )}
      {data && sources.some(s => data.status[s] && !data.status[s].ok) && (
        <Notice>
          {sources.filter(s => data.status[s] && !data.status[s].ok).map(s => <div key={s}><b>{SOURCE_LABEL[s]}:</b> {data.status[s].note}</div>)}
        </Notice>
      )}
      {err && <Notice color="#f43f5e">{err}</Notice>}

      <div className="grid lg:grid-cols-[1fr_300px] gap-4 items-start">
        <Card className="!p-0 overflow-hidden">
          {!data && loading && <Empty>Gathering the charts…</Empty>}
          {data && tab === "all" && (
            data.merged.length ? (
              <>
                {data.merged.slice(0, show).map((t, i) => <MergedRow key={t.key} t={t} i={i} onArtist={() => openArtist(t.artist, t.ids)} />)}
                {data.merged.length > show && (
                  <button onClick={() => setShow(s => s + 50)} className="w-full py-3 text-sm" style={{ color: ACCENT }}>Show more</button>
                )}
              </>
            ) : <Empty>No songs for this choice yet. Try another genre or country.</Empty>
          )}
          {data && tab !== "all" && (
            <SourceList rows={data.bySource[tab] ?? []} region={region} onArtist={openArtist} />
          )}
        </Card>

        {/* Insights */}
        <div className="space-y-4">
          {insights && (
            <>
              {insights.topArtists.length > 0 && <Card>
                <p className="font-semibold mb-2">Who&apos;s dominating</p>
                {insights.topArtists.map(a => (
                  <button key={a.name} onClick={() => openArtist(a.name, a.ids)} className="w-full flex items-center justify-between text-sm py-1 hover:opacity-80">
                    <span className="truncate text-left">{a.name}</span>
                    <span className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>{a.count} songs</span>
                  </button>
                ))}
              </Card>}
              {insights.freshness && (
                <Card>
                  <p className="font-semibold mb-1">How fresh is the chart?</p>
                  <p className="text-sm" style={{ color: "var(--text-muted)" }}>{insights.freshness}</p>
                </Card>
              )}
              {insights.genres.length > 0 && (
                <Card>
                  <p className="font-semibold mb-2">Genres in the top 100</p>
                  {insights.genres.map(g => (
                    <div key={g.name} className="mb-1.5">
                      <div className="flex justify-between text-xs mb-0.5"><span>{g.name}</span><span style={{ color: "var(--text-muted)" }}>{g.pct}%</span></div>
                      <div className="h-1.5 rounded-full" style={{ backgroundColor: "var(--border)" }}>
                        <div className="h-1.5 rounded-full" style={{ width: `${g.pct}%`, backgroundColor: ACCENT }} />
                      </div>
                    </div>
                  ))}
                </Card>
              )}
              {insights.global.length > 0 && region === "world" && (
                <Card>
                  <p className="font-semibold mb-2">Global hits</p>
                  <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>Charting in the most countries at once</p>
                  {insights.global.map(t => (
                    <div key={t.key} className="text-sm py-1">
                      <div className="truncate">{t.title} <span style={{ color: "var(--text-muted)" }}>· {t.artist}</span></div>
                      <div className="text-xs">{t.regions.map(regionFlag).join(" ")}</div>
                    </div>
                  ))}
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Art({ src, size = 48 }: { src?: string; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" width={size} height={size} loading="lazy" className="rounded-md object-cover flex-shrink-0" style={{ width: size, height: size }} />
    : <div className="rounded-md flex-shrink-0" style={{ width: size, height: size, backgroundColor: "var(--border)" }} />;
}

function LinkBtn({ href, color, children, title }: { href?: string; color: string; children: React.ReactNode; title: string }) {
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" title={title}
      className="text-[11px] px-2 py-1 rounded-md border inline-flex items-center gap-1 hover:opacity-80" style={{ borderColor: color + "55", color }}>
      {children}
    </a>
  );
}

function MergedRow({ t, i, onArtist }: { t: MergedTrack; i: number; onArtist: () => void }) {
  const bySrc = new Map<ChartSource, number>();
  for (const c of t.charts) bySrc.set(c.source, Math.min(bySrc.get(c.source) ?? 999, c.rank));
  return (
    <div className="flex items-center gap-3 px-4 py-2.5 border-b" style={{ borderColor: "var(--border)" }}>
      <div className="w-7 text-right text-sm font-bold tabular-nums" style={{ color: i < 3 ? ACCENT : "var(--text-muted)" }}>{i + 1}</div>
      <Art src={t.artwork} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold truncate">{t.title}</div>
        <button onClick={onArtist} className="text-sm truncate hover:underline" style={{ color: "var(--text-muted)" }}>{t.artist}</button>
        <div className="flex flex-wrap items-center gap-1.5 mt-1">
          {[...bySrc.entries()].map(([s, r]) => (
            <span key={s} className="text-[10px] px-1.5 py-0.5 rounded font-semibold" style={{ backgroundColor: SOURCE_COLOR[s] + "22", color: SOURCE_COLOR[s] }}>
              {SOURCE_LABEL[s]} #{r}
            </span>
          ))}
          {t.regions.length > 1 && <span className="text-[10px]" title={t.regions.map(regionLabel).join(", ")}>{t.regions.length} countries {t.regions.slice(0, 6).map(regionFlag).join("")}</span>}
          {t.views ? <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{fmtNum(t.views)} views</span> : null}
        </div>
      </div>
      <div className="hidden sm:flex gap-1.5 flex-shrink-0">
        <LinkBtn href={t.links.youtube} color={SOURCE_COLOR.youtube} title="Play on YouTube"><Play size={11} /> YouTube</LinkBtn>
        <LinkBtn href={t.links.spotify} color="#1DB954" title="Find on Spotify">Spotify</LinkBtn>
        <LinkBtn href={t.links.apple} color={SOURCE_COLOR.apple} title="Open in Apple Music">Apple</LinkBtn>
        <button onClick={onArtist} title="Artist page" className="text-[11px] px-2 py-1 rounded-md border inline-flex items-center gap-1" style={{ borderColor: ACCENT + "55", color: ACCENT }}>
          <UserRound size={11} /> Artist
        </button>
      </div>
    </div>
  );
}

function SourceList({ rows, region, onArtist }: { rows: ChartTrack[]; region: string; onArtist: (name: string, ids?: MergedTrack["ids"]) => void }) {
  const regions = [...new Set(rows.map(r => r.region ?? "world"))];
  const [pick, setPick] = useState(regions[0]);
  useEffect(() => { setPick(regions[0]); }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = rows.filter(r => (r.region ?? "world") === pick);
  return (
    <div>
      {regions.length > 1 && (
        <div className="flex gap-1.5 p-3 overflow-x-auto border-b" style={{ borderColor: "var(--border)" }}>
          {regions.map(r => <Chip key={r} color={ACCENT} active={pick === r} onClick={() => setPick(r)}>{regionFlag(r)} {r.toUpperCase()}</Chip>)}
        </div>
      )}
      {list.length === 0 && <Empty>Nothing from this source for {region}.</Empty>}
      {list.map(t => (
        <div key={`${t.source}-${t.region}-${t.rank}`} className="flex items-center gap-3 px-4 py-2 border-b" style={{ borderColor: "var(--border)" }}>
          <div className="w-7 text-right text-sm font-bold tabular-nums" style={{ color: "var(--text-muted)" }}>{t.rank}</div>
          <Art src={t.artwork} size={40} />
          <div className="min-w-0 flex-1">
            <div className="font-medium truncate">{t.title}</div>
            <button onClick={() => onArtist(t.artist, t.ids)} className="text-sm truncate hover:underline" style={{ color: "var(--text-muted)" }}>{t.artist}</button>
          </div>
          <div className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
            {t.views ? `${fmtNum(t.views)} views` : t.listeners ? `${fmtNum(t.listeners)} listeners` : t.releaseDate ?? ""}
          </div>
          <LinkBtn href={t.url} color={SOURCE_COLOR[t.source]} title={`Open on ${SOURCE_LABEL[t.source]}`}><ExternalLink size={11} /></LinkBtn>
        </div>
      ))}
    </div>
  );
}

function buildInsights(d: TrendingResponse) {
  const top = d.merged.slice(0, 100);
  const counts = new Map<string, { name: string; count: number; ids: MergedTrack["ids"] }>();
  for (const t of top) {
    const name = t.artist.split(/,|&| feat| ft\.| x /i)[0].trim();
    const e = counts.get(name.toLowerCase()) ?? { name, count: 0, ids: t.ids };
    e.count++; counts.set(name.toLowerCase(), e);
  }
  const topArtists = [...counts.values()].filter(a => a.count > 1).sort((a, b) => b.count - a.count).slice(0, 6);

  // Release age of the top 20 (Apple/YouTube give dates)
  const dated = Object.values(d.bySource).flat().filter(t => t && t.rank <= 20 && t.releaseDate);
  let freshness: string | null = null;
  if (dated.length >= 5) {
    const ages = dated.map(t => (Date.now() - Date.parse(t!.releaseDate!)) / 86400_000).filter(a => a >= 0).sort((a, b) => a - b);
    const med = ages[Math.floor(ages.length / 2)];
    const recent = Math.round(ages.filter(a => a < 30).length / ages.length * 100);
    freshness = `The median top-20 song came out ${med < 14 ? `${Math.round(med)} days` : med < 120 ? `${Math.round(med / 7)} weeks` : `${Math.round(med / 30)} months`} ago, and ${recent}% are less than a month old. ` +
      (recent >= 40 ? "New releases break in fast here — a fresh single can chart quickly." : "Older songs hold on here — momentum and playlists matter more than newness.");
  }

  const g = new Map<string, number>();
  let n = 0;
  for (const t of d.bySource.apple ?? []) for (const name of t.genres ?? []) { g.set(name, (g.get(name) ?? 0) + 1); n++; }
  const genres = [...g.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, c]) => ({ name, pct: Math.round(c / Math.max(1, n) * 100) }));

  const global = [...d.merged].filter(t => t.regions.length >= 3).sort((a, b) => b.regions.length - a.regions.length).slice(0, 5);
  return { topArtists, freshness, genres, global };
}
