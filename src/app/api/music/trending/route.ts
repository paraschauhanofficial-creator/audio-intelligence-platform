// GET /api/music/trending?region=world|us|in…&genre=all|pop|…
// Merges YouTube trending music, Apple Music charts, Deezer and Last.fm into one list.
// Server-cached for 3 h per region+genre; costs no Supabase egress.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { youtubeTrending, appleMostPlayed, appleGenreTop, deezerChart, lastfmTop, mergeCharts, hasKey } from "@/lib/music/sources";
import { GENRES, REGIONS, WORLD_REGIONS, type ChartSource, type ChartTrack, type TrendingResponse, type SourceStatus } from "@/lib/music/types";

const cache = new Map<string, { t: number; v: TrendingResponse }>();
const TTL = 3 * 3600_000;

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;

  const sp = new URL(req.url).searchParams;
  const region = REGIONS.some(r => r.code === sp.get("region")) ? sp.get("region")! : "world";
  const genre = GENRES.find(g => g.id === sp.get("genre")) ?? GENRES[0];
  const key = `${region}|${genre.id}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL && sp.get("fresh") !== "1") return NextResponse.json(hit.v);

  const countries = region === "world" ? WORLD_REGIONS : [region];
  const status = {} as Record<ChartSource, SourceStatus>;
  const bySource: TrendingResponse["bySource"] = {};

  const run = async (src: ChartSource, jobs: (() => Promise<ChartTrack[]>)[], note?: string) => {
    if (note) { status[src] = { ok: false, count: 0, note }; return; }
    const res = await Promise.allSettled(jobs.map(j => j()));
    const lists = res.flatMap(r => r.status === "fulfilled" ? [r.value] : []);
    const errs = res.flatMap(r => r.status === "rejected" ? [String((r.reason as Error)?.message ?? r.reason)] : []);
    const rows = lists.flat();
    bySource[src] = rows;
    status[src] = { ok: rows.length > 0, count: rows.length, note: rows.length ? undefined : errs[0] ?? "No chart for this choice" };
    return lists;
  };

  const lists: ChartTrack[][] = [];
  const push = (l?: ChartTrack[][]) => { if (l) lists.push(...l); };

  await Promise.all([
    run("youtube", countries.map(c => () => youtubeTrending(c, region === "world" ? 30 : 50)),
      hasKey.youtube() ? undefined : "Add YOUTUBE_API_KEY to .env.local").then(push),
    run("apple", countries.map(c => () => genre.apple ? appleGenreTop(c, genre.apple, region === "world" ? 25 : 50, genre.appleLabel) : appleMostPlayed(c, region === "world" ? 25 : 50)),
      genre.id !== "all" && !genre.apple ? "Apple has no chart for this genre" : undefined).then(push),
    run("deezer", [() => deezerChart(genre.deezer ?? 0, 50)],
      genre.deezer === undefined ? "Deezer has no chart for this genre" : undefined).then(push),
    run("lastfm", [() => lastfmTop(genre.id !== "all" ? { tag: genre.lastfm } : region === "world" ? {} : { country: REGIONS.find(r => r.code === region)?.lastfm }, 50)],
      !hasKey.lastfm() ? "Add LASTFM_API_KEY to .env.local" : genre.id !== "all" && !genre.lastfm ? "No Last.fm tag for this genre" : undefined).then(push),
  ]);

  // For a genre, YouTube has no genre filter: it only adds weight to songs the genre charts already list.
  const merged = mergeCharts(lists, { requireNonYoutube: genre.id !== "all" }).slice(0, 100);
  const v: TrendingResponse = { region, genre: genre.id, fetchedAt: new Date().toISOString(), merged, bySource, status };
  if (merged.length) cache.set(key, { t: Date.now(), v });
  return NextResponse.json(v);
}
