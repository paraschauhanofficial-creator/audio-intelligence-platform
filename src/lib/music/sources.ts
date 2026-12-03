/* eslint-disable @typescript-eslint/no-explicit-any -- parsing third-party API JSON */
// src/lib/music/sources.ts
// SERVER ONLY — never import in a client component (reads API keys from env).
//
// Free music data sources for the Grow module. None of these touch Supabase,
// so they cost no Supabase egress. Every call is cached twice:
//   1. Next's fetch cache (next.revalidate) — survives across requests
//   2. a small in-memory map — so the dev server doesn't refetch on every click
//
// Order of preference (owner's rule): free PUBLIC PAGES & FEEDS first — the same
// pages anyone can open without logging in (YouTube channel page + RSS, Spotify
// artist/embed page, Instagram profile page, Apple/iTunes feeds, Deezer). API keys are
// optional extras that add exact numbers or more data:
//   YOUTUBE_API_KEY        YouTube Data API v3 (trending music + channel stats)
//   LASTFM_API_KEY         Last.fm (listeners, plays, similar artists, tag charts)
//   SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET   Spotify artist + latest releases
// No key needed: Apple Music charts, iTunes, Deezer.

import type { ChartTrack, MergedTrack, ChartSource, Release, YoutubeVideoStat, ArtistMetrics, GenreRelease } from "./types";

const HOUR = 3600_000;
const mem = new Map<string, { t: number; v: unknown }>();

async function getJson<T = any>(url: string, opts: { ttl?: number; init?: RequestInit; key?: string } = {}): Promise<T> {
  const ttl = opts.ttl ?? 3 * HOUR;
  const k = opts.key ?? url;
  const hit = mem.get(k);
  if (hit && Date.now() - hit.t < ttl) return hit.v as T;
  const res = await fetch(url, {
    ...opts.init,
    headers: { "User-Agent": "NokashiStudios/1.0 (+localhost)", Accept: "application/json", ...(opts.init?.headers ?? {}) },
    next: { revalidate: Math.round(ttl / 1000) },
  } as RequestInit);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`${res.status} ${body.slice(0, 200)}`);
  }
  const v = (await res.json()) as T;
  mem.set(k, { t: Date.now(), v });
  if (mem.size > 400) mem.delete(mem.keys().next().value as string);
  return v;
}

export const hasKey = {
  youtube: () => !!process.env.YOUTUBE_API_KEY,
  lastfm: () => !!process.env.LASTFM_API_KEY,
  spotify: () => !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET),
};

// ── Text helpers ───────────────────────────────────────────────────────────

const NOISE = /\s*[([](official|lyric|lyrics|audio|video|music video|visuali[sz]er|full video|full song|hd|4k|mv|m\/v|performance video|official audio|official video|official music video|official lyric video|lyrical|from [^)\]]+)[^)\]]*[)\]]/gi;

export function cleanTitle(t: string) {
  return t.replace(NOISE, "").replace(/\s*\|.*$/, "").replace(/\s{2,}/g, " ").trim();
}

function norm(s: string) {
  return s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/\s*[([].*?[)\]]/g, "")
    .replace(/\b(feat\.?|ft\.?|featuring|with)\b.*$/i, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
const firstArtist = (a: string) => norm(a.split(/,|&| x | X |\band\b| feat| ft\.?|\//)[0] ?? a);

/** "Artist - Song (Official Video)" → {artist, title}. Falls back to the channel name. */
export function parseYoutubeTitle(raw: string, channel: string) {
  const t = raw.replace(NOISE, "").trim();
  const parts = t.split(/\s[-–—|]\s/);
  if (parts.length >= 2 && parts[0].length < 80) return { artist: parts[0].trim(), title: cleanTitle(parts.slice(1).join(" - ")) };
  return { artist: channel.replace(/VEVO$/i, "").replace(/\s*-\s*Topic$/i, "").replace(/\s*Official$/i, "").trim(), title: cleanTitle(t) };
}

// ── Charts ─────────────────────────────────────────────────────────────────

export async function youtubeTrending(region: string, max = 50): Promise<ChartTrack[]> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error("Add YOUTUBE_API_KEY to .env.local");
  const cc = region.toUpperCase();
  const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&chart=mostPopular&videoCategoryId=10&regionCode=${cc}&maxResults=${max}&key=${key}`;
  const j = await getJson<any>(url, { key: `yt-trend-${cc}-${max}` });
  return (j.items ?? []).map((it: any, i: number): ChartTrack => {
    const { artist, title } = parseYoutubeTitle(it.snippet?.title ?? "", it.snippet?.channelTitle ?? "");
    return {
      source: "youtube", rank: i + 1, title, artist, region,
      artwork: it.snippet?.thumbnails?.medium?.url ?? it.snippet?.thumbnails?.default?.url,
      url: `https://www.youtube.com/watch?v=${it.id}`,
      views: Number(it.statistics?.viewCount ?? 0) || undefined,
      releaseDate: it.snippet?.publishedAt?.slice(0, 10),
      ids: { youtube: it.id, youtubeChannel: it.snippet?.channelId },
    };
  });
}

export async function appleMostPlayed(region: string, n = 50): Promise<ChartTrack[]> {
  const url = `https://rss.marketingtools.apple.com/api/v2/${region}/music/most-played/${n}/songs.json`;
  const j = await getJson<any>(url);
  return (j.feed?.results ?? []).map((r: any, i: number): ChartTrack => ({
    source: "apple", rank: i + 1, title: cleanTitle(r.name ?? ""), artist: r.artistName ?? "", region,
    artwork: r.artworkUrl100?.replace("100x100", "200x200"), url: r.url, releaseDate: r.releaseDate,
    genres: (r.genres ?? []).filter((g: any) => String(g.genreId) !== "34").map((g: any) => g.name),
    ids: { apple: r.id, appleArtist: r.artistId },
  }));
}

/** New releases in a genre: Apple has no "new releases" feed any more, so we take the
 *  genre's top songs + top albums (free iTunes feeds) in a few countries and keep what
 *  came out recently, newest first. */
export async function latestReleases(appleGenre: number | undefined, countries: string[], opts: { days?: number; label?: RegExp } = {}): Promise<GenreRelease[]> {
  const days = opts.days ?? 60;
  const feeds = countries.flatMap(cc => ["topsongs", "topalbums"].map(kind => ({ cc, kind,
    url: `https://itunes.apple.com/${cc}/rss/${kind}/limit=100${appleGenre ? `/genre=${appleGenre}` : ""}/json` })));
  const res = await Promise.allSettled(feeds.map(f => getJson<any>(f.url, { ttl: 6 * HOUR }).then(j => ({ f, j }))));
  const byKey = new Map<string, GenreRelease>();
  for (const r of res) {
    if (r.status !== "fulfilled") continue;
    const { f, j } = r.value;
    const entries = j.feed?.entry ? (Array.isArray(j.feed.entry) ? j.feed.entry : [j.feed.entry]) : [];
    entries.forEach((e: any, i: number) => {
      const date = e["im:releaseDate"]?.label?.slice(0, 10);
      if (!date || Date.now() - Date.parse(date) > days * 86400_000 || Date.parse(date) > Date.now() + 86400_000) return;
      const label = e.category?.attributes?.label;
      if (opts.label && !opts.label.test(label ?? "")) return;
      const title = cleanTitle(e["im:name"]?.label ?? "");
      const artist = e["im:artist"]?.label ?? "";
      const k = `${norm(title)}|${firstArtist(artist)}`;
      const link = Array.isArray(e.link) ? e.link.find((l: any) => l.attributes?.rel === "alternate") ?? e.link[0] : e.link;
      const imgs = e["im:image"] ?? [];
      const prev = byKey.get(k);
      if (prev) { prev.rank = Math.min(prev.rank, i + 1); if (!prev.regions.includes(f.cc)) prev.regions.push(f.cc); if (f.kind === "topalbums") prev.kind = "album"; return; }
      byKey.set(k, {
        title: title.replace(/ - (Single|EP)$/, ""), artist, date, kind: f.kind === "topalbums" ? "album" : "song", label,
        artwork: imgs[imgs.length - 1]?.label?.replace(/\/\d+x\d+bb/, "/300x300bb"), url: link?.attributes?.href, rank: i + 1, regions: [f.cc],
      });
    });
  }
  return [...byKey.values()].sort((a, b) => b.date.localeCompare(a.date) || a.rank - b.rank).slice(0, 40);
}

/** Older iTunes feed — the only Apple feed that can filter by genre. */
export async function appleGenreTop(region: string, genreId: number, n = 50, label?: RegExp): Promise<ChartTrack[]> {
  const url = `https://itunes.apple.com/${region}/rss/topsongs/limit=${label ? 100 : n}/genre=${genreId}/json`;
  const j = await getJson<any>(url);
  let entries = j.feed?.entry ? (Array.isArray(j.feed.entry) ? j.feed.entry : [j.feed.entry]) : [];
  if (label) entries = entries.filter((e: any) => label.test(e.category?.attributes?.label ?? ""));
  return entries.map((e: any, i: number): ChartTrack => {
    const link = Array.isArray(e.link) ? e.link.find((l: any) => l.attributes?.rel === "alternate") ?? e.link[0] : e.link;
    const imgs = e["im:image"] ?? [];
    return {
      source: "apple", rank: i + 1, title: cleanTitle(e["im:name"]?.label ?? ""), artist: e["im:artist"]?.label ?? "", region,
      artwork: imgs[imgs.length - 1]?.label, url: link?.attributes?.href,
      releaseDate: e["im:releaseDate"]?.label?.slice(0, 10),
      genres: e.category?.attributes?.label ? [e.category.attributes.label] : [],
      ids: { apple: e.id?.attributes?.["im:id"] },
    };
  });
}

export async function deezerChart(genreId = 0, n = 50): Promise<ChartTrack[]> {
  const j = await getJson<any>(`https://api.deezer.com/chart/${genreId}/tracks?limit=${n}`);
  if (j.error) throw new Error(j.error.message ?? "Deezer error");
  return (j.data ?? []).map((t: any, i: number): ChartTrack => ({
    source: "deezer", rank: t.position ?? i + 1, title: cleanTitle(t.title_short ?? t.title ?? ""), artist: t.artist?.name ?? "",
    region: "world", artwork: t.album?.cover_medium, url: t.link,
    ids: { deezer: t.id, deezerArtist: t.artist?.id },
  }));
}

async function lastfm<T = any>(params: Record<string, string>, ttl = 6 * HOUR): Promise<T> {
  const key = process.env.LASTFM_API_KEY;
  if (!key) throw new Error("Add LASTFM_API_KEY to .env.local");
  const q = new URLSearchParams({ ...params, api_key: key, format: "json" });
  const j = await getJson<any>(`https://ws.audioscrobbler.com/2.0/?${q}`, { ttl, key: `lfm-${new URLSearchParams(params)}` });
  if (j.error) throw new Error(j.message ?? `Last.fm error ${j.error}`);
  return j as T;
}

export async function lastfmTop(opts: { country?: string; tag?: string }, n = 50): Promise<ChartTrack[]> {
  const j = opts.tag ? await lastfm({ method: "tag.gettoptracks", tag: opts.tag, limit: String(n) })
    : opts.country ? await lastfm({ method: "geo.gettoptracks", country: opts.country, limit: String(n) })
    : await lastfm({ method: "chart.gettoptracks", limit: String(n) });
  const list = j.tracks?.track ?? [];
  return list.slice(0, n).map((t: any, i: number): ChartTrack => ({
    source: "lastfm", rank: i + 1,   // lists come back in order; @attr.rank is 0- or 1-based depending on the method
    title: cleanTitle(t.name ?? ""), artist: t.artist?.name ?? "", region: opts.country ? undefined : "world",
    url: t.url, listeners: Number(t.listeners ?? 0) || undefined,
  }));
}

// ── Merge ──────────────────────────────────────────────────────────────────

const WEIGHT: Record<ChartSource, number> = { youtube: 1, apple: 1, deezer: 0.8, lastfm: 0.7 };

function artistsMatch(a: string, b: string) {
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const ta = new Set(a.split(" ").filter(w => w.length > 2));
  return b.split(" ").some(w => w.length > 2 && ta.has(w));
}

/** Merge every chart into one ranked list. A song on many charts in many countries rises. */
export function mergeCharts(lists: ChartTrack[][], opts: { requireNonYoutube?: boolean } = {}): MergedTrack[] {
  type G = MergedTrack & { _artistKey: string; _titleKey: string; _named: boolean };
  const byTitle = new Map<string, G[]>();
  for (const list of lists) {
    const len = Math.max(list.length, 10);
    for (const t of list) {
      const titleKey = norm(t.title);
      if (!titleKey) continue;
      const artistKey = firstArtist(t.artist);
      const groups = byTitle.get(titleKey) ?? [];
      let g = groups.find(x => artistsMatch(x._artistKey, artistKey));
      // YouTube titles often carry the label's name (e.g. "T-Series") instead of the artist:
      // a distinctive title that exists once is the same song.
      const ytInvolved = t.source === "youtube" || groups[0]?.charts.every(c => c.source === "youtube");
      if (!g && ytInvolved && groups.length === 1 && titleKey.length >= 6) g = groups[0];
      if (!g) {
        g = {
          key: `${titleKey}|${artistKey}`, title: t.title, artist: t.artist, artwork: t.artwork,
          score: 0, bestRank: t.rank, charts: [], regions: [], links: { spotify: "" }, ids: {},
          _artistKey: artistKey, _titleKey: titleKey, _named: t.source !== "youtube",
        };
        groups.push(g);
        byTitle.set(titleKey, groups);
      }
      g.score += WEIGHT[t.source] * (len + 1 - Math.min(t.rank, len)) / len;
      g.bestRank = Math.min(g.bestRank, t.rank);
      g.charts.push({ source: t.source, rank: t.rank, region: t.region, url: t.url });
      if (t.region && t.region !== "world" && !g.regions.includes(t.region)) g.regions.push(t.region);
      if (!g.artwork || (g.artwork.includes("ytimg") && t.artwork && !t.artwork.includes("ytimg"))) g.artwork = t.artwork ?? g.artwork;
      // Prefer the cleanest naming: Apple/Deezer over parsed YouTube titles
      if (t.source !== "youtube" && !g._named) { g.title = t.title; g.artist = t.artist; g._named = true; }
      if (t.views) g.views = Math.max(g.views ?? 0, t.views);
      g.ids = { ...t.ids, ...g.ids };
      if (t.source === "youtube" && !g.links.youtube) g.links.youtube = t.url;
      if (t.source === "apple" && !g.links.apple) g.links.apple = t.url;
      if (t.source === "deezer" && !g.links.deezer) g.links.deezer = t.url;
    }
  }
  const out: MergedTrack[] = [];
  for (const groups of byTitle.values()) for (const g of groups) {
    if (opts.requireNonYoutube && !g.charts.some(c => c.source !== "youtube")) continue;
    const q = encodeURIComponent(`${g.artist} ${g.title}`);
    g.links.spotify = `https://open.spotify.com/search/${q}`;
    if (!g.links.youtube) g.links.youtube = `https://www.youtube.com/results?search_query=${q}`;
    const { _artistKey, _titleKey, _named, ...m } = g;
    void _artistKey; void _titleKey; void _named;
    out.push(m);
  }
  out.sort((a, b) => b.score - a.score || a.bestRank - b.bestRank);
  return out;
}


// ── Public pages (no key) ──────────────────────────────────────────────────

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** Fetch a public page as text. `plain` = a minimal request, which Instagram and Spotify
 *  answer with real content (a full "Chrome" request gets their app shell / login wall).
 *  Retries once on a network hiccup. */
async function getText(url: string, ttl = 3 * HOUR, mode: "browser" | "plain" = "browser"): Promise<string> {
  const k = `txt-${mode}-${url}`;
  const hit = mem.get(k);
  if (hit && Date.now() - hit.t < ttl) return hit.v as string;
  const headers: Record<string, string> = mode === "plain"
    ? { "User-Agent": "Mozilla/5.0", Accept: "*/*" }
    : { "User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9", Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", Cookie: "CONSENT=YES+1; SOCS=CAI" };
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { headers, next: { revalidate: Math.round(ttl / 1000) } } as RequestInit);
      if (!res.ok) throw new Error(`${res.status}`);
      const v = await res.text();
      mem.set(k, { t: Date.now(), v });
      return v;
    } catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 600)); }
  }
  throw lastErr instanceof Error ? lastErr : new Error("fetch failed");
}

const INVISIBLE = /[‎‏⁦-⁩ ]/g;
/** "12M" · "1.2K" · "3,456" · "1.23 lakh" → number */
export function parseCount(s: string | undefined | null): number | null {
  if (!s) return null;
  const t = s.replace(INVISIBLE, " ").trim();
  const m = t.match(/([\d.,]+)\s*([KMBkmb]|lakh|crore)?/);
  if (!m) return null;
  let n = parseFloat(m[1].replace(/,/g, ""));
  if (!isFinite(n)) return null;
  const u = (m[2] ?? "").toLowerCase();
  n *= u === "k" ? 1e3 : u === "m" ? 1e6 : u === "b" ? 1e9 : u === "lakh" ? 1e5 : u === "crore" ? 1e7 : 1;
  return Math.round(n);
}

const decodeHtml = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const metaContent = (html: string, prop: string) => {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i");
  const m = html.match(re);
  return m ? decodeHtml(m[1] ?? m[2] ?? "") : null;
};

/** YouTube channel page → id, name, subscribers (rounded, as shown on the page), videos. */
export async function youtubePage(input: string): Promise<{ id: string; title: string; subscribers: number | null; videos: number | null; thumb?: string; handle?: string }> {
  const s = input.trim();
  const id = s.match(/(UC[A-Za-z0-9_-]{22})/)?.[1];
  const handle = id ? null : (s.match(/@([A-Za-z0-9._-]+)/)?.[1] ?? (/^[A-Za-z0-9._-]+$/.test(s) ? s : null));
  if (!id && !handle) throw new Error("Paste the channel link, @handle or channel ID");
  const html = (await getText(`https://www.youtube.com/${id ? `channel/${id}` : `@${handle}`}`)).replace(INVISIBLE, "");
  const ext = html.match(/"externalId":"(UC[A-Za-z0-9_-]{22})"/)?.[1] ?? html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/)?.[1] ?? id;
  if (!ext) throw new Error("YouTube channel not found");
  const subs = html.match(/"subscriberCountText":\{[^}]*?"simpleText":"([^"]+)"/)?.[1] ?? html.match(/([\d.,]+\s?[KMB]?) subscribers/)?.[1];
  const vids = html.match(/"content":"([\d.,]+\s?[KMB]?) videos"/)?.[1] ?? html.match(/"videosCountText":\{"runs":\[\{"text":"([\d.,]+)"/)?.[1];
  return {
    id: ext, title: metaContent(html, "og:title") ?? "", thumb: metaContent(html, "og:image") ?? undefined,
    subscribers: parseCount(subs), videos: parseCount(vids),
    handle: html.match(/"vanityChannelUrl":"https?:\/\/www\.youtube\.com\/(@[^"]+)"/)?.[1] ?? (handle ? `@${handle}` : undefined),
  };
}

/** YouTube's official RSS feed: the last 15 uploads with view counts. No key. */
export async function youtubeRss(channelId: string): Promise<YoutubeVideoStat[]> {
  const x = await getText(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, 2 * HOUR);
  return [...x.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m => {
    const e = m[1];
    return {
      id: e.match(/<yt:videoId>([^<]+)/)?.[1] ?? "", title: decodeHtml(e.match(/<title>([^<]*)<\/title>/)?.[1] ?? ""),
      publishedAt: e.match(/<published>([^<]+)/)?.[1] ?? "",
      views: Number(e.match(/<media:statistics views="(\d+)"/)?.[1] ?? 0),
      likes: Number(e.match(/<media:starRating count="(\d+)"/)?.[1] ?? 0), comments: 0,
      thumb: e.match(/<media:thumbnail url="([^"]+)"/)?.[1],
    };
  }).filter(v => v.id).slice(0, 12);
}

/** Spotify's public artist page (monthly listeners) + embed page (top tracks). No key. */
export async function spotifyPage(id: string): Promise<{ name?: string; image?: string; monthlyListeners: number | null; topTracks: { title: string; artists: string; url: string; preview?: string }[] }> {
  // One after the other: Spotify drops one of two simultaneous requests.
  const settle = (p: Promise<string>) => p.then(value => ({ status: "fulfilled" as const, value }), () => ({ status: "rejected" as const, value: "" }));
  const main = await settle(getText(`https://open.spotify.com/artist/${id}`, 6 * HOUR, "plain"));
  const embed = await settle(getText(`https://open.spotify.com/embed/artist/${id}`, 6 * HOUR, "plain"));
  let name: string | undefined, image: string | undefined, monthly: number | null = null;
  if (main.status === "fulfilled") {
    const h = main.value;
    const desc = metaContent(h, "og:description") ?? metaContent(h, "description") ?? "";
    monthly = parseCount(desc.match(/([\d.,]+\s?[KMB]?) monthly listeners/i)?.[1] ?? h.match(/([\d.,]+\s?[KMB]?) monthly listeners/i)?.[1]);
    name = metaContent(h, "og:title") ?? undefined;
    image = metaContent(h, "og:image") ?? undefined;
  }
  const topTracks: { title: string; artists: string; url: string; preview?: string }[] = [];
  if (embed.status === "fulfilled") {
    const nd = embed.value.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    if (nd) try {
      const e = JSON.parse(nd).props?.pageProps?.state?.data?.entity;
      name ??= e?.name;
      image ??= e?.visualIdentity?.image?.sort?.((a: any, b: any) => (b.maxWidth ?? 0) - (a.maxWidth ?? 0))?.[0]?.url;
      for (const t of e?.trackList ?? []) topTracks.push({
        title: t.title, artists: t.subtitle, url: `https://open.spotify.com/track/${String(t.uri).split(":").pop()}`, preview: t.audioPreview?.url,
      });
    } catch { /* layout changed */ }
  }
  if (!name && !topTracks.length && monthly == null) throw new Error("Spotify page didn't load");
  return { name, image, monthlyListeners: monthly, topTracks: topTracks.slice(0, 10) };
}

/** Instagram's public profile page: "12M Followers, 3 Following, 162 Posts". No login. */
export async function instagramPage(username: string): Promise<{ followers: number | null; follows: number | null; posts: number | null; picture?: string; name?: string }> {
  const u = username.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/.*$/, "").trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(u)) throw new Error("That doesn't look like an Instagram username");
  // 1. Profile page meta: "637 Followers, 998 Following, 498 Posts"
  try {
    const h = await getText(`https://www.instagram.com/${u}/`, 6 * HOUR, "plain");
    const d = decodeHtml(metaContent(h, "og:description") ?? metaContent(h, "description") ?? "");
    const f = d.match(/([\d.,]+\s?[KMBkmb]?)\s+Followers/i)?.[1];
    if (f) return {
      followers: parseCount(f), follows: parseCount(d.match(/([\d.,]+\s?[KMBkmb]?)\s+Following/i)?.[1]), posts: parseCount(d.match(/([\d.,]+\s?[KMBkmb]?)\s+Posts/i)?.[1]),
      picture: metaContent(h, "og:image") ?? undefined, name: decodeHtml(metaContent(h, "og:title") ?? "").replace(/\s*\(@.*$/, "") || undefined,
    };
  } catch { /* try the embed */ }
  // 2. The public profile embed (what other sites embed) carries exact counts
  const e = await getText(`https://www.instagram.com/${u}/embed/`, 6 * HOUR, "plain");
  const fc = e.match(/followers_count\\?"\s*:\s*(\d+)/)?.[1];
  if (!fc) throw new Error("Instagram showed a login page instead of the profile — try again later, or connect your account on Upload & schedule");
  return { followers: Number(fc), follows: null, posts: Number(e.match(/posts_count\\?"\s*:\s*(\d+)/)?.[1] ?? NaN) || null };
}

// ── Artists ────────────────────────────────────────────────────────────────

export interface ArtistHit { name: string; image?: string; fans?: number; deezerId?: number; itunesId?: number; genre?: string; source: "deezer" | "apple" | "spotify"; spotifyId?: string }

export async function searchArtists(q: string): Promise<ArtistHit[]> {
  const enc = encodeURIComponent(q);
  const [dz, it] = await Promise.allSettled([
    getJson<any>(`https://api.deezer.com/search/artist?q=${enc}&limit=8`, { ttl: 12 * HOUR }),
    getJson<any>(`https://itunes.apple.com/search?term=${enc}&entity=musicArtist&limit=8`, { ttl: 12 * HOUR }),
  ]);
  const hits: ArtistHit[] = [];
  if (dz.status === "fulfilled") for (const a of dz.value.data ?? []) hits.push({ name: a.name, image: a.picture_medium, fans: a.nb_fan, deezerId: a.id, source: "deezer" });
  if (it.status === "fulfilled") for (const a of it.value.results ?? []) {
    const same = hits.find(h => norm(h.name) === norm(a.artistName ?? ""));
    if (same) { same.itunesId ??= a.artistId; same.genre ??= a.primaryGenreName; }
    else hits.push({ name: a.artistName, itunesId: a.artistId, genre: a.primaryGenreName, source: "apple" });
  }
  return hits.slice(0, 12);
}

let spotifyTok: { v: string; exp: number } | null = null;
async function spotify<T = any>(path: string, ttl = 6 * HOUR): Promise<T> {
  if (!hasKey.spotify()) throw new Error("Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to .env.local");
  if (!spotifyTok || Date.now() > spotifyTok.exp) {
    const basic = Buffer.from(`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`).toString("base64");
    const r = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST", cache: "no-store",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    });
    if (!r.ok) throw new Error(`Spotify token ${r.status}: ${(await r.text()).slice(0, 160)}`);
    const j = await r.json();
    spotifyTok = { v: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  }
  return getJson<T>(`https://api.spotify.com/v1${path}`, { ttl, key: `sp-${path}`, init: { headers: { Authorization: `Bearer ${spotifyTok.v}` } } });
}

export async function spotifyFindArtist(name: string): Promise<string | null> {
  const j = await spotify<any>(`/search?type=artist&limit=5&q=${encodeURIComponent(name)}`, 24 * HOUR);
  const items = j.artists?.items ?? [];
  const exact = items.find((a: any) => norm(a.name) === norm(name));
  return (exact ?? items[0])?.id ?? null;
}

export function spotifyIdFrom(input: string): string | null {
  const m = input.match(/artist[/:]([A-Za-z0-9]{22})/) ?? input.match(/^([A-Za-z0-9]{22})$/);
  return m ? m[1] : null;
}

export async function youtubeChannelFrom(input: string): Promise<{ id: string; title: string } | null> {
  // 1. The public channel page (no key)
  try { const p = await youtubePage(input); return { id: p.id, title: p.title }; } catch { /* try the API */ }
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error("Couldn't find that YouTube channel — paste the full channel link (youtube.com/@name or /channel/UC…)");
  const s = input.trim();
  const id = s.match(/(UC[A-Za-z0-9_-]{22})/)?.[1];
  const handle = id ? null : (s.match(/@([A-Za-z0-9._-]+)/)?.[1] ?? (/^[A-Za-z0-9._-]+$/.test(s) ? s : null));
  if (id || handle) {
    const q = id ? `id=${id}` : `forHandle=${encodeURIComponent("@" + handle)}`;
    const j = await getJson<any>(`https://www.googleapis.com/youtube/v3/channels?part=snippet&${q}&key=${key}`, { ttl: 24 * HOUR });
    const c = j.items?.[0];
    if (c) return { id: c.id, title: c.snippet?.title };
  }
  // Last resort: search (costs 100 quota units — only on an explicit button press)
  const j = await getJson<any>(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=1&q=${encodeURIComponent(s)}&key=${key}`, { ttl: 7 * 24 * HOUR });
  const c = j.items?.[0];
  return c ? { id: c.snippet?.channelId ?? c.id?.channelId, title: c.snippet?.title } : null;
}

async function youtubeChannel(id: string): Promise<NonNullable<ArtistMetrics["youtube"]>> {
  // API version (exact numbers). Only used when YOUTUBE_API_KEY is set.
  const key = process.env.YOUTUBE_API_KEY!;
  const j = await getJson<any>(`https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&id=${id}&key=${key}`, { ttl: 3 * HOUR });
  const c = j.items?.[0];
  if (!c) throw new Error("YouTube channel not found");
  const uploads = c.contentDetails?.relatedPlaylists?.uploads;
  let recent: YoutubeVideoStat[] = [];
  if (uploads) {
    const pl = await getJson<any>(`https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&maxResults=12&playlistId=${uploads}&key=${key}`, { ttl: 3 * HOUR });
    const ids = (pl.items ?? []).map((x: any) => x.contentDetails?.videoId).filter(Boolean);
    if (ids.length) {
      const v = await getJson<any>(`https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${ids.join(",")}&key=${key}`, { ttl: 3 * HOUR });
      recent = (v.items ?? []).map((x: any) => ({
        id: x.id, title: x.snippet?.title ?? "", publishedAt: x.snippet?.publishedAt ?? "",
        views: Number(x.statistics?.viewCount ?? 0), likes: Number(x.statistics?.likeCount ?? 0), comments: Number(x.statistics?.commentCount ?? 0),
        thumb: x.snippet?.thumbnails?.medium?.url,
      }));
    }
  }
  return {
    title: c.snippet?.title ?? "", handle: c.snippet?.customUrl, thumb: c.snippet?.thumbnails?.medium?.url,
    subscribers: c.statistics?.hiddenSubscriberCount ? null : Number(c.statistics?.subscriberCount ?? 0),
    views: Number(c.statistics?.viewCount ?? 0), videos: Number(c.statistics?.videoCount ?? 0), recent, approx: false,
  };
}

const releaseType = (t: string) => (t || "").toLowerCase().replace("compile", "compilation");

/** Everything we can learn about an artist from free sources. Each source fails on its own. */
export async function artistMetrics(name: string, links: ArtistMetrics["links"]): Promise<ArtistMetrics> {
  const notes: string[] = [];
  const out: ArtistMetrics = { name, genres: [], links: { ...links }, releases: [], notes };

  // Resolve Deezer id by name if we don't have one
  if (!links.deezerId) {
    try {
      const s = await getJson<any>(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=5`, { ttl: 24 * HOUR });
      const a = (s.data ?? []).find((x: any) => norm(x.name) === norm(name)) ?? null;
      if (a) out.links.deezerId = a.id;
    } catch { /* ignore */ }
  }
  if (!links.spotifyId && hasKey.spotify()) {
    try { out.links.spotifyId = await spotifyFindArtist(name); } catch (e) { notes.push(`Spotify: ${(e as Error).message}`); }
  }
  if (!links.itunesId) {
    try {
      const s = await getJson<any>(`https://itunes.apple.com/search?term=${encodeURIComponent(name)}&entity=musicArtist&limit=5`, { ttl: 24 * HOUR });
      const a = (s.results ?? []).find((x: any) => norm(x.artistName ?? "") === norm(name));
      if (a) out.links.itunesId = a.artistId;
    } catch { /* ignore */ }
  }
  const L = out.links;

  const tasks: Promise<void>[] = [];

  if (L.deezerId) tasks.push((async () => {
    const [a, albums] = await Promise.all([
      getJson<any>(`https://api.deezer.com/artist/${L.deezerId}`, { ttl: 6 * HOUR }),
      getJson<any>(`https://api.deezer.com/artist/${L.deezerId}/albums?limit=50`, { ttl: 6 * HOUR }),
    ]);
    if (a.error) throw new Error(a.error.message);
    out.deezer = { fans: a.nb_fan ?? 0, albums: a.nb_album ?? 0, url: a.link };
    out.image ??= a.picture_xl ?? a.picture_big;
    for (const r of albums.data ?? []) out.releases.push({
      title: r.title, type: releaseType(r.record_type), date: r.release_date, artwork: r.cover_medium, url: r.link, source: "deezer",
    });
  })().catch(e => { notes.push(`Deezer: ${e.message}`); }));

  if (L.spotifyId && hasKey.spotify()) tasks.push((async () => {
    const [a, albums] = await Promise.all([
      spotify<any>(`/artists/${L.spotifyId}`),
      spotify<any>(`/artists/${L.spotifyId}/albums?include_groups=album,single&limit=10`),
    ]);
    out.spotify = { ...(out.spotify ?? {}), url: a.external_urls?.spotify ?? `https://open.spotify.com/artist/${L.spotifyId}`, image: a.images?.[0]?.url ?? out.spotify?.image, genres: a.genres ?? [] };
    out.image = a.images?.[0]?.url ?? out.image;
    for (const g of a.genres ?? []) if (!out.genres.includes(g)) out.genres.push(g);
    for (const r of albums.items ?? []) out.releases.push({
      title: r.name, type: releaseType(r.album_type), date: r.release_date_precision === "year" ? `${r.release_date}-01-01` : r.release_date_precision === "month" ? `${r.release_date}-01` : r.release_date,
      artwork: r.images?.[1]?.url ?? r.images?.[0]?.url, url: r.external_urls?.spotify, source: "spotify", tracks: r.total_tracks,
    });
  })().catch(e => { notes.push(`Spotify: ${e.message}`); }));
  else if (L.spotifyId) out.spotify ??= { url: `https://open.spotify.com/artist/${L.spotifyId}`, genres: [] };

  if (L.itunesId) tasks.push((async () => {
    const j = await getJson<any>(`https://itunes.apple.com/lookup?id=${L.itunesId}&entity=album&sort=recent&limit=60`, { ttl: 6 * HOUR });
    const rows = (j.results ?? []).filter((r: any) => r.wrapperType === "collection");
    const art = (j.results ?? []).find((r: any) => r.wrapperType === "artist");
    if (art?.primaryGenreName && !out.genres.includes(art.primaryGenreName)) out.genres.push(art.primaryGenreName);
    for (const r of rows) out.releases.push({
      title: (r.collectionName ?? "").replace(/ - (Single|EP)$/, ""), type: / - Single$/.test(r.collectionName ?? "") ? "single" : / - EP$/.test(r.collectionName ?? "") ? "ep" : "album",
      date: (r.releaseDate ?? "").slice(0, 10), artwork: r.artworkUrl100?.replace("100x100", "300x300"), url: r.collectionViewUrl, source: "apple", tracks: r.trackCount,
    });
  })().catch(e => { notes.push(`Apple: ${e.message}`); }));

  if (hasKey.lastfm()) tasks.push((async () => {
    const j = await lastfm<any>({ method: "artist.getinfo", artist: L.lastfmName || name, autocorrect: "1" });
    const a = j.artist;
    out.lastfm = {
      listeners: Number(a?.stats?.listeners ?? 0), plays: Number(a?.stats?.playcount ?? 0), url: a?.url,
      tags: (a?.tags?.tag ?? []).map((t: any) => t.name), bio: (a?.bio?.summary ?? "").replace(/<a [^>]*>.*?<\/a>\.?/g, "").trim() || undefined,
      similar: (a?.similar?.artist ?? []).map((s: any) => ({ name: s.name, url: s.url })),
    };
    for (const t of out.lastfm.tags.slice(0, 4)) if (!out.genres.some(g => g.toLowerCase() === t.toLowerCase())) out.genres.push(t);
  })().catch(e => { notes.push(`Last.fm: ${e.message}`); }));
  // (Last.fm is optional: a free key at last.fm/api adds listeners, plays and similar artists)

  if (L.youtubeChannelId) tasks.push((async () => {
    const chId = L.youtubeChannelId!;
    try {
      const [p, recent] = await Promise.all([youtubePage(chId), youtubeRss(chId).catch(() => [] as YoutubeVideoStat[])]);
      out.youtube = { title: p.title, subscribers: p.subscribers, views: null, videos: p.videos ?? recent.length, handle: p.handle, thumb: p.thumb, recent, approx: true };
    } catch (e) {
      if (!hasKey.youtube()) { notes.push(`YouTube page: ${(e as Error).message}`); return; }
    }
    // Optional: exact numbers + total views with a free API key
    if (hasKey.youtube()) {
      try { const y = await youtubeChannel(chId); out.youtube = { ...y, recent: y.recent.length ? y.recent : out.youtube?.recent ?? [], approx: false }; }
      catch (e) { if (!out.youtube) notes.push(`YouTube: ${(e as Error).message}`); }
    }
    out.image ??= out.youtube?.thumb;
  })());

  // Spotify public page: monthly listeners + top tracks (no key)
  if (L.spotifyId) tasks.push(spotifyPage(L.spotifyId).then(sp => {
    out.spotify = { ...(out.spotify ?? { url: `https://open.spotify.com/artist/${L.spotifyId}`, genres: [] }), monthlyListeners: sp.monthlyListeners, topTracks: sp.topTracks };
    out.spotify.image ??= sp.image;
    out.image ??= sp.image;
  }).catch(e => { notes.push(`Spotify page: ${e.message}`); }));

  // Instagram public profile (any artist, no login)
  if (L.instagramUsername) tasks.push(instagramPage(L.instagramUsername).then(p => {
    out.instagramPublic = { username: L.instagramUsername!.replace(/^@/, ""), followers: p.followers, follows: p.follows, posts: p.posts, picture: p.picture };
  }).catch(e => { notes.push(`Instagram: ${e.message}`); }));

  await Promise.all(tasks);

  // The artist photo, by priority (the sources above finish in any order, so pick here):
  // Spotify (API or public page) → YouTube channel picture (asked for at 800 px) → Deezer / Apple.
  // Instagram picture links expire after a few days, so they're only the last resort.
  const ytPhoto = out.youtube?.thumb?.replace(/=s\d+(-c)?/, "=s800$1");
  out.image = out.spotify?.image ?? ytPhoto ?? out.image ?? out.instagramPublic?.picture;

  // De-dupe releases (same title within 10 days across sources), newest first
  const seen: Release[] = [];
  for (const r of out.releases.filter(r => r.date).sort((a, b) => b.date.localeCompare(a.date) || (a.source === "spotify" ? -1 : 1))) {
    const k = norm(r.title);
    if (seen.some(s => norm(s.title) === k && Math.abs(Date.parse(s.date) - Date.parse(r.date)) < 10 * 86400_000)) continue;
    seen.push(r);
  }
  out.releases = seen.slice(0, 24);
  return out;
}
