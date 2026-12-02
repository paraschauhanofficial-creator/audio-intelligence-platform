// src/intelligence/career/nextSteps.ts
// "What to do next" — a rule-based career coach (our own engine, no external AI).
// It reads an artist's numbers, release history, growth and what's trending in their
// genre, and returns a short, ordered to-do list with the reason behind each step.

import type { ArtistMetrics, Snapshot, SnapshotMetrics, MergedTrack } from "@/lib/music/types";
import { fmtNum } from "@/lib/music/types";

export type Area = "release" | "youtube" | "instagram" | "spotify" | "growth" | "profile" | "sound";

export interface Step {
  id: string;
  priority: 1 | 2 | 3;          // 1 = do this week · 2 = this month · 3 = keep in mind
  area: Area;
  title: string;
  why: string;
  how: string[];
  link?: { href: string; label: string };
}

export const AREA_LABEL: Record<Area, string> = {
  release: "Releases", youtube: "YouTube", instagram: "Instagram", spotify: "Streaming",
  growth: "Growth", profile: "Profiles", sound: "Your sound",
};

const DAY = 86400_000;
const daysSince = (iso: string) => (Date.now() - Date.parse(iso)) / DAY;

/** Value of a metric ~n days ago (closest snapshot at or before), for growth. */
export function valueAgo(snaps: Snapshot[], key: keyof SnapshotMetrics, n: number): number | null {
  const target = Date.now() - n * DAY;
  let best: Snapshot | null = null;
  for (const s of snaps) {
    const t = Date.parse(s.day);
    if (t <= target + DAY / 2 && s.metrics[key] != null && (!best || t > Date.parse(best.day))) best = s;
  }
  return best ? (best.metrics[key] as number) : null;
}

export function growth(snaps: Snapshot[], key: keyof SnapshotMetrics, now: number | null | undefined, days: number) {
  if (now == null) return null;
  const then = valueAgo(snaps, key, days);
  if (then == null) return null;
  return { abs: now - then, pct: then > 0 ? ((now - then) / then) * 100 : null };
}

export function coach(input: {
  m: ArtistMetrics; isMe: boolean; snapshots: Snapshot[]; trending?: MergedTrack[]; genreLabel?: string;
}): Step[] {
  const { m, isMe, snapshots, trending = [], genreLabel } = input;
  const you = isMe ? "you" : m.name;
  const your = isMe ? "your" : `${m.name}'s`;
  const steps: Step[] = [];
  const add = (s: Step) => steps.push(s);

  // ── Releases ────────────────────────────────────────────────────────────
  const rel = m.releases.filter(r => r.date && Date.parse(r.date) <= Date.now() + DAY);
  const upcoming = m.releases.filter(r => r.date && Date.parse(r.date) > Date.now() + DAY);
  const last = rel[0];
  const gaps: number[] = [];
  for (let i = 0; i + 1 < Math.min(rel.length, 8); i++) gaps.push((Date.parse(rel[i].date) - Date.parse(rel[i + 1].date)) / DAY);
  const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  const sinceLast = last ? daysSince(last.date) : null;

  if (upcoming.length) {
    const u = upcoming[upcoming.length - 1];
    const d = Math.round((Date.parse(u.date) - Date.now()) / DAY);
    add({
      id: "pitch", priority: 1, area: "spotify",
      title: `Pitch "${u.title}" to Spotify editors now`,
      why: `It comes out in ${d} day${d === 1 ? "" : "s"}. Spotify only considers songs pitched at least 7 days before release, and a pitch also puts it on followers' Release Radar.`,
      how: ["Spotify for Artists → Music → Upcoming → Pitch a song", "Fill in genre, mood, instruments and the story behind the song — be specific", "Set up a pre-save link and post it on Instagram stories every 2–3 days"],
      link: { href: "https://artists.spotify.com", label: "Spotify for Artists" },
    });
  }

  if (!rel.length) {
    add({
      id: "first-release", priority: 1, area: "release",
      title: "Get your first single onto streaming",
      why: `No releases were found for ${you} on Spotify, Apple Music or Deezer. Nothing can grow until there's something to stream.`,
      how: ["Finish one strong song — run it through Mix Doctor against a reference from the trending list", "Upload it through a distributor (DistroKid, TuneCore, CD Baby or Amuse) at least 3–4 weeks before release day", "Claim Spotify for Artists and Apple Music for Artists as soon as the release is live"],
      link: { href: "/projects/compare", label: "Open Mix Doctor" },
    });
  } else if (sinceLast != null && !upcoming.length) {
    const target = Math.max(28, Math.min(60, avgGap ?? 45));
    if (sinceLast > target) {
      add({
        id: "release-gap", priority: sinceLast > 120 ? 1 : 2, area: "release",
        title: sinceLast > 120 ? "Release something — it's been too long" : "Line up your next single",
        why: `${your[0].toUpperCase() + your.slice(1)} last release ("${last!.title}") was ${Math.round(sinceLast)} days ago${avgGap ? `; the usual gap is about ${Math.round(avgGap)} days` : ""}. Algorithms and Release Radar favour artists who release every 4–8 weeks.`,
        how: ["Pick the strongest finished demo and set a release date 4 weeks out", "Deliver it to your distributor this week so you can pitch it 7+ days before release", "Plan 3 short videos from the song (hook, story, behind-the-scenes) to post in release week"],
      });
    } else {
      add({
        id: "release-momentum", priority: 3, area: "release",
        title: "Keep the release rhythm going",
        why: `The last release was ${Math.round(sinceLast)} days ago — good timing. Aim for the next one within ${Math.round(target - sinceLast) + 14} days to keep momentum.`,
        how: ["Work on the next single now so there's no gap", "Re-share the latest release with a new angle (live take, acoustic, lyric clip)"],
      });
    }
  }

  const singles = rel.filter(r => r.type === "single").length;
  const albums = rel.filter(r => r.type === "album" || r.type === "ep").length;
  if (rel.length >= 2 && albums > singles) add({
    id: "waterfall", priority: 3, area: "release",
    title: "Release singles before the next project",
    why: `Most of ${your} catalogue is albums/EPs. Dropping 2–3 singles before a project gives each song its own Release Radar push and playlist chance.`,
    how: ["Release the strongest 2–3 tracks one at a time, 4–6 weeks apart", "Then release the EP/album including those singles (keep the same ISRCs so plays carry over)"],
  });

  // ── YouTube ─────────────────────────────────────────────────────────────
  const yt = m.youtube;
  if (!m.links.youtubeChannelId) {
    add({
      id: "yt-link", priority: 2, area: "profile",
      title: "Link the YouTube channel",
      why: "Without it we can't track subscribers, views or upload rhythm — and YouTube is the biggest music platform in the world.",
      how: [isMe ? "Use \"Link accounts\" on this page and paste the channel link or @handle" : "Press Track growth, then Link accounts → paste the channel link or @handle"],
    });
  } else if (yt) {
    const lastVid = yt.recent[0]?.publishedAt;
    const sinceVid = lastVid ? daysSince(lastVid) : null;
    if (sinceVid == null || sinceVid > 14) add({
      id: "yt-cadence", priority: sinceVid == null || sinceVid > 45 ? 1 : 2, area: "youtube",
      title: "Post on YouTube every week — Shorts count",
      why: sinceVid == null ? "No uploads found on the channel." : `The last upload was ${Math.round(sinceVid)} days ago. Channels that post weekly get recommended far more often.`,
      how: ["Cut 3–5 vertical Shorts (15–45 s) from your song: the hook, a studio moment, a reaction", "Upload one long-form video a month (music video, lyric video, live session)", "Use the Publish page to schedule them all in one go"],
      link: { href: "/projects/publish", label: "Open Publish" },
    });
    const views = yt.recent.map(v => v.views).filter(v => v > 0);
    if (views.length >= 4 && yt.subscribers) {
      const med = [...views].sort((a, b) => a - b)[Math.floor(views.length / 2)];
      const ratio = med / yt.subscribers;
      if (ratio < 0.05) add({
        id: "yt-ctr", priority: 2, area: "youtube",
        title: "Fix titles and thumbnails",
        why: `A typical recent video gets ${fmtNum(med)} views from ${fmtNum(yt.subscribers)} subscribers (${(ratio * 100).toFixed(1)}%). That points at low click-through, not a lack of audience.`,
        how: ["Thumbnail: one face, big emotion, 3 words max", "Title: song name + a hook (\"Official Video\" alone doesn't get clicks)", "Check YouTube Studio → Analytics → Reach: aim for a click-through rate above 4%"],
      });
      const best = [...yt.recent].sort((a, b) => b.views - a.views)[0];
      if (best && best.views > med * 3) add({
        id: "yt-double-down", priority: 2, area: "youtube",
        title: `Make more like "${best.title.slice(0, 50)}"`,
        why: `It got ${fmtNum(best.views)} views — over 3× a typical video. The audience told you what they want.`,
        how: ["Make a follow-up in the same format (same style of title, thumbnail and length)", "Pin a comment linking to your latest release"],
      });
    }
  }

  // ── Instagram (own account only) ────────────────────────────────────────
  const ig = m.instagram;
  if (isMe && ig) {
    const posts = ig.recent.filter(p => daysSince(p.timestamp) <= 30).length;
    if (posts < 8) add({
      id: "ig-cadence", priority: 1, area: "instagram",
      title: "Post 2–3 Reels a week on Instagram",
      why: `Only ${posts} post${posts === 1 ? "" : "s"} in the last 30 days. Reels are how new listeners find artists on Instagram.`,
      how: ["Batch-film 6 short clips in one session (studio, writing, performance, story behind the lyric)", "Open every Reel with the hook of your song in the first 2 seconds", "Schedule them on the Publish page so they go out even on busy days"],
      link: { href: "/projects/publish", label: "Schedule Reels" },
    });
    if (ig.engagementRate != null) {
      if (ig.engagementRate < 1) add({
        id: "ig-engagement", priority: 2, area: "instagram",
        title: "Get people talking under your posts",
        why: `Engagement is ${ig.engagementRate}% (likes + comments per post ÷ followers). Under 1% means posts aren't sparking replies, so Instagram shows them to fewer people.`,
        how: ["End each caption with a question people can answer in one word", "Reply to every comment within the first hour", "Use stories with polls/quizzes about the next song (which hook, which cover)"],
      });
      else if (ig.engagementRate >= 3) add({
        id: "ig-collab", priority: 2, area: "instagram",
        title: "Use your engaged audience: collab posts",
        why: `${ig.engagementRate}% engagement is strong. Collab posts show your content to the other artist's followers too.`,
        how: ["Invite a similar-size artist as a collaborator on a Reel (both profiles show it)", "Do a duet/remix challenge with your hook"],
      });
    }
  } else if (isMe && !ig && !m.instagramPublic) {
    add({
      id: "ig-connect", priority: 2, area: "profile",
      title: "Connect Instagram",
      why: "Add your Instagram username to track followers (read from your public profile, no login). Connecting it on Publish also adds engagement and auto-posting.",
      how: ["Link accounts → Instagram username", "Optional: Publish → Connect Instagram (Creator or Business account)"],
      link: { href: "/projects/publish", label: "Connect" },
    });
  }

  // ── Balance between platforms ───────────────────────────────────────────
  const subs = yt?.subscribers ?? null;
  const igF = ig?.followers ?? m.instagramPublic?.followers ?? null;
  const listeners = m.spotify?.monthlyListeners ?? m.lastfm?.listeners ?? null;
  const fans = m.deezer?.fans ?? null;
  if (igF && subs != null && igF > subs * 4 && igF > 500) add({
    id: "funnel-yt", priority: 2, area: "growth",
    title: "Move Instagram followers to YouTube",
    why: `${fmtNum(igF)} Instagram followers but ${fmtNum(subs)} YouTube subscribers. Instagram followers don't earn you plays; YouTube and streaming do.`,
    how: ["Post a Reel teaser that ends with \"full video on YouTube\" and link it in stories", "Put the YouTube link first in your link-in-bio"],
  });
  if (subs && listeners != null && subs > 2000 && listeners < subs / 10) add({
    id: "funnel-stream", priority: 2, area: "spotify",
    title: "Turn viewers into streamers",
    why: `${fmtNum(subs)} YouTube subscribers but only about ${fmtNum(listeners)} ${m.spotify?.monthlyListeners != null ? "Spotify monthly listeners" : "tracked listeners on streaming"}. Viewers aren't following you onto Spotify/Apple yet.`,
    how: ["Add a streaming link (smart link) to every video description and pinned comment", "Say it in the video: \"it's on Spotify now\"", "Use end screens pointing to a playlist of your songs"],
  });

  // ── Growth trend from our own daily snapshots ───────────────────────────
  const g30 = growth(snapshots, "yt_subs", subs, 30) ?? growth(snapshots, "ig_followers", igF, 30) ?? growth(snapshots, "sp_listeners", m.spotify?.monthlyListeners, 30) ?? growth(snapshots, "dz_fans", fans, 30);
  if (g30 && g30.pct != null && g30.pct < 1) add({
    id: "stall", priority: 1, area: "growth",
    title: "Growth has stalled — collaborate",
    why: `Followers moved ${g30.pct.toFixed(1)}% in 30 days. Collaborations are the fastest way to reach a new audience that already likes your sound.`,
    how: [
      m.lastfm?.similar.length ? `Reach out to artists listeners already link with you: ${m.lastfm.similar.slice(0, 4).map(s => s.name).join(", ")}` : "Find 5 artists of your size in your genre and offer a feature or remix swap",
      "Offer a verse/feature or a remix swap — not a request for a shout-out",
    ],
  });
  else if (snapshots.length < 8) add({
    id: "tracking", priority: 3, area: "growth",
    title: "Growth tracking has started",
    why: `We save one snapshot a day when this page is opened (tracking since ${snapshots.length ? snapshots[snapshots.length - 1].day : "today"}). Week-over-week growth appears after 7 days.`,
    how: ["Open this page once a day or so — it costs almost nothing"],
  });

  // ── Sound / trends ──────────────────────────────────────────────────────
  if (trending.length) {
    const own = trending.filter(t => t.artist.toLowerCase().includes(m.name.toLowerCase()));
    const ideas = trending.filter(t => !own.includes(t)).slice(0, 3);
    if (own.length) add({
      id: "charting", priority: 1, area: "growth",
      title: `"${own[0].title}" is on the ${genreLabel ?? "genre"} charts — push it now`,
      why: "Chart momentum is short. Feed it while it lasts.",
      how: ["Post daily content around this song for the next 2 weeks", "Pitch it to independent playlist curators with the chart position as proof", "Release a remix, acoustic or sped-up version to stack more streams"],
    });
    if (ideas.length) add({
      id: "trend-study", priority: 3, area: "sound",
      title: `Study what's trending in ${genreLabel ?? "your genre"}`,
      why: `Right now: ${ideas.map(t => `"${t.title}" by ${t.artist}`).join(", ")}. Trends show the tempo, length and hook style the audience is rewarding.`,
      how: ["Load one as a reference in Mix Doctor and compare loudness and tone with your mix", "Note the length and when the hook arrives (often within 15 s)", "Make a Reel/Short using a trending sound together with your own hook"],
      link: { href: "/projects/trending", label: "Open Trending" },
    });
  }

  // ── Profiles ────────────────────────────────────────────────────────────
  if (rel.length && !m.links.spotifyId) add({
    id: "spotify-link", priority: 3, area: "profile",
    title: "Link the Spotify artist profile",
    why: "Paste the Spotify artist link to track monthly listeners and see the top tracks (read from the public Spotify page — no Spotify account or key needed).",
    how: ["Spotify → your artist profile → Share → Copy link, then paste it in Link accounts"],
  });
  if (isMe && rel.length >= 1) add({
    id: "claim", priority: 3, area: "profile",
    title: "Claim every artist profile",
    why: "Claimed profiles unlock pitching, a verified look, Canvas videos, analytics and the Official Artist Channel on YouTube.",
    how: ["Spotify for Artists · Apple Music for Artists · Amazon Music for Artists", "YouTube Official Artist Channel: ask your distributor once you have 3+ releases"],
    link: { href: "https://artists.spotify.com", label: "Spotify for Artists" },
  });

  return steps.sort((a, b) => a.priority - b.priority);
}

/** Map an artist's genre strings to one of our trending genres. */
export function genreIdFor(genres: string[]): string {
  const g = genres.join(" ").toLowerCase();
  const rules: [RegExp, string][] = [
    [/devotional|spiritual|bhajan|kirtan|mantra/, "devotional"], [/sufi|ghazal|qawwali/, "sufi"],
    [/punjabi|bhangra|haryanvi/, "punjabi"], [/bollywood|filmi|hindi/, "bollywood"], [/tamil/, "tamil"], [/telugu/, "telugu"],
    [/indian pop|indie pop india/, "indianpop"], [/indian|desi|regional/, "indian"],
    [/hip.?hop|rap|trap|drill/, "hiphop"], [/r&b|rnb|soul/, "rnb"], [/k-?pop|j-?pop|asian/, "kpop"],
    [/latin|reggaeton|urbano/, "latin"], [/afro|amapiano/, "afro"], [/lo.?fi/, "lofi"], [/metal/, "metal"],
    [/house|techno|edm|dance/, "dance"], [/electro/, "electronic"], [/indie|alternative/, "alternative"],
    [/rock|punk/, "rock"], [/reggae|dancehall/, "reggae"], [/jazz/, "jazz"], [/classical|orchestral/, "classical"], [/pop/, "pop"],
  ];
  for (const [re, id] of rules) if (re.test(g)) return id;
  return "all";
}
