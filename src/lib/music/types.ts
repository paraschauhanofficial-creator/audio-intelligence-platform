// src/lib/music/types.ts
// Shared shapes for the "Grow" module (Trending · Artists · Publish).
// Safe to import from both client and server code.

export type ChartSource = "youtube" | "apple" | "deezer" | "lastfm";

export const SOURCE_LABEL: Record<ChartSource, string> = {
  youtube: "YouTube",
  apple: "Apple Music",
  deezer: "Deezer",
  lastfm: "Last.fm",
};

export const SOURCE_COLOR: Record<ChartSource, string> = {
  youtube: "#FF3B3B",
  apple: "#FA57C1",
  deezer: "#A238FF",
  lastfm: "#D51007",
};

/** One row of one chart. */
export interface ChartTrack {
  source: ChartSource;
  rank: number;
  title: string;
  artist: string;
  artwork?: string;
  url?: string;          // link on the source platform
  region?: string;       // country code the chart is for ("world" for global)
  views?: number;        // YouTube views
  listeners?: number;    // Last.fm listeners
  releaseDate?: string;
  genres?: string[];
  ids?: { youtube?: string; apple?: string; deezer?: number; appleArtist?: string; deezerArtist?: number; youtubeChannel?: string };
}

/** A song after merging every chart it appears on. */
export interface MergedTrack {
  key: string;
  title: string;
  artist: string;
  artwork?: string;
  score: number;                 // higher = more trending
  bestRank: number;
  charts: { source: ChartSource; rank: number; region?: string; url?: string }[];
  regions: string[];             // countries it charts in
  views?: number;
  links: { youtube?: string; spotify: string; apple?: string; deezer?: string };
  ids: ChartTrack["ids"];
}

export interface SourceStatus {
  ok: boolean;
  count: number;
  note?: string;                 // e.g. "Add YOUTUBE_API_KEY to .env.local"
}

export interface TrendingResponse {
  region: string;
  genre: string;
  fetchedAt: string;
  merged: MergedTrack[];
  bySource: Partial<Record<ChartSource, ChartTrack[]>>;
  status: Record<ChartSource, SourceStatus>;
}

// ── Artists ────────────────────────────────────────────────────────────────

export interface ArtistLinks {
  deezerId?: number | null;
  spotifyId?: string | null;
  youtubeChannelId?: string | null;
  lastfmName?: string | null;
  itunesId?: number | null;
  instagramUsername?: string | null;
}

export interface Release {
  title: string;
  type: string;            // single · album · ep · compilation
  date: string;            // YYYY-MM-DD
  artwork?: string;
  url?: string;
  source: "spotify" | "deezer" | "apple";
  tracks?: number;
}

export interface YoutubeVideoStat { id: string; title: string; publishedAt: string; views: number; likes: number; comments: number; thumb?: string }

export interface ArtistMetrics {
  name: string;
  image?: string;
  genres: string[];
  links: ArtistLinks;
  youtube?: { title: string; subscribers: number | null; views: number | null; videos: number; handle?: string; thumb?: string; recent: YoutubeVideoStat[]; approx?: boolean } | null;
  deezer?: { fans: number; albums: number; url: string } | null;
  lastfm?: { listeners: number; plays: number; url: string; tags: string[]; similar: { name: string; url: string; image?: string }[]; bio?: string } | null;
  spotify?: { url: string; image?: string; genres: string[]; monthlyListeners?: number | null; topTracks?: { title: string; artists: string; url: string; preview?: string }[] } | null;
  instagram?: InstagramStats | null;                    // your own account (login) — exact + engagement
  instagramPublic?: { username: string; followers: number | null; follows: number | null; posts: number | null; picture?: string } | null; // public profile page
  releases: Release[];
  notes: string[];          // things the page should tell the user (missing keys etc.)
}

export interface InstagramStats {
  username: string;
  followers: number;
  follows: number;
  posts: number;
  picture?: string;
  recent: { id: string; type: string; caption?: string; likes: number; comments: number; timestamp: string; permalink: string; thumb?: string }[];
  engagementRate: number | null;   // avg (likes+comments)/followers over recent posts, %
}

/** One day's numbers, stored in artist_snapshots.metrics. Keep it tiny. */
export interface SnapshotMetrics {
  yt_subs?: number | null;
  yt_views?: number | null;
  yt_videos?: number | null;
  dz_fans?: number | null;
  lfm_listeners?: number | null;
  lfm_plays?: number | null;
  ig_followers?: number | null;
  ig_posts?: number | null;
  sp_listeners?: number | null;
}

export interface Snapshot { day: string; metrics: SnapshotMetrics }

// ── Genres & regions ───────────────────────────────────────────────────────

export interface GenreDef {
  id: string;
  label: string;
  apple?: number;      // iTunes genre id (top songs feed)
  deezer?: number;     // Deezer genre id (chart)
  lastfm?: string;     // Last.fm tag
  match?: RegExp;      // used to filter "all genres" YouTube chart titles (best effort)
  appleLabel?: RegExp; // keep only Apple rows whose genre label matches (for genres inside a bigger Apple genre)
}

export const GENRES: GenreDef[] = [
  { id: "all", label: "All genres", deezer: 0 },
  { id: "pop", label: "Pop", apple: 14, deezer: 132, lastfm: "pop" },
  { id: "hiphop", label: "Hip-Hop / Rap", apple: 18, deezer: 116, lastfm: "hip-hop" },
  { id: "rnb", label: "R&B / Soul", apple: 15, deezer: 165, lastfm: "rnb" },
  { id: "dance", label: "Dance / EDM", apple: 17, deezer: 113, lastfm: "dance" },
  { id: "electronic", label: "Electronic", apple: 7, deezer: 106, lastfm: "electronic" },
  { id: "rock", label: "Rock", apple: 21, deezer: 152, lastfm: "rock" },
  { id: "alternative", label: "Alternative / Indie", apple: 20, deezer: 85, lastfm: "indie" },
  { id: "metal", label: "Metal", apple: 1153, deezer: 464, lastfm: "metal" },
  { id: "latin", label: "Latin", apple: 12, deezer: 197, lastfm: "latin" },
  { id: "afro", label: "Afrobeats / African", deezer: 2, lastfm: "afrobeats" },
  { id: "kpop", label: "K-Pop / Asian", apple: 51, deezer: 16, lastfm: "k-pop" },
  { id: "bollywood", label: "Bollywood", apple: 1263, deezer: 81, lastfm: "bollywood" },
  { id: "punjabi", label: "Punjabi", apple: 1266, appleLabel: /punjabi|haryanvi/i, lastfm: "punjabi" },
  { id: "indianpop", label: "Indian Pop", apple: 1262, appleLabel: /indian pop/i, lastfm: "indian pop" },
  { id: "tamil", label: "Tamil", apple: 1264, lastfm: "tamil" },
  { id: "telugu", label: "Telugu", apple: 1265, lastfm: "telugu" },
  { id: "devotional", label: "Devotional", apple: 1267, lastfm: "devotional" },
  { id: "sufi", label: "Sufi & Ghazal", apple: 1268, lastfm: "sufi" },
  { id: "indian", label: "Indian (all)", apple: 1262, deezer: 81, lastfm: "indian" },
  { id: "lofi", label: "Lo-fi", lastfm: "lo-fi" },
  { id: "reggae", label: "Reggae", apple: 24, deezer: 144, lastfm: "reggae" },
  { id: "jazz", label: "Jazz", apple: 11, deezer: 129, lastfm: "jazz" },
  { id: "classical", label: "Classical", apple: 5, deezer: 98, lastfm: "classical" },
  { id: "soulfunk", label: "Soul & Funk", deezer: 169, lastfm: "funk" },
];

export interface RegionDef { code: string; label: string; flag: string; lastfm?: string }

/** "world" = a blend of these big markets. */
export const WORLD_REGIONS = ["us", "gb", "in", "br", "mx", "de", "fr", "jp", "kr", "ng", "id", "ca"];

export const REGIONS: RegionDef[] = [
  { code: "world", label: "World", flag: "🌍" },
  { code: "us", label: "United States", flag: "🇺🇸", lastfm: "United States" },
  { code: "gb", label: "United Kingdom", flag: "🇬🇧", lastfm: "United Kingdom" },
  { code: "in", label: "India", flag: "🇮🇳", lastfm: "India" },
  { code: "ca", label: "Canada", flag: "🇨🇦", lastfm: "Canada" },
  { code: "au", label: "Australia", flag: "🇦🇺", lastfm: "Australia" },
  { code: "br", label: "Brazil", flag: "🇧🇷", lastfm: "Brazil" },
  { code: "mx", label: "Mexico", flag: "🇲🇽", lastfm: "Mexico" },
  { code: "de", label: "Germany", flag: "🇩🇪", lastfm: "Germany" },
  { code: "fr", label: "France", flag: "🇫🇷", lastfm: "France" },
  { code: "es", label: "Spain", flag: "🇪🇸", lastfm: "Spain" },
  { code: "it", label: "Italy", flag: "🇮🇹", lastfm: "Italy" },
  { code: "nl", label: "Netherlands", flag: "🇳🇱", lastfm: "Netherlands" },
  { code: "jp", label: "Japan", flag: "🇯🇵", lastfm: "Japan" },
  { code: "kr", label: "South Korea", flag: "🇰🇷", lastfm: "Korea, Republic of" },
  { code: "id", label: "Indonesia", flag: "🇮🇩", lastfm: "Indonesia" },
  { code: "ph", label: "Philippines", flag: "🇵🇭", lastfm: "Philippines" },
  { code: "ng", label: "Nigeria", flag: "🇳🇬", lastfm: "Nigeria" },
  { code: "za", label: "South Africa", flag: "🇿🇦", lastfm: "South Africa" },
  { code: "ae", label: "UAE", flag: "🇦🇪", lastfm: "United Arab Emirates" },
  { code: "pk", label: "Pakistan", flag: "🇵🇰", lastfm: "Pakistan" },
  { code: "tr", label: "Türkiye", flag: "🇹🇷", lastfm: "Turkey" },
];

export const regionLabel = (code: string) => REGIONS.find(r => r.code === code)?.label ?? code.toUpperCase();
export const regionFlag = (code: string) => REGIONS.find(r => r.code === code)?.flag ?? "🏳️";

// ── Publish ────────────────────────────────────────────────────────────────

export type PostTarget = "youtube" | "instagram";
export type IgKind = "reel" | "post" | "story";
export type PostStatus = "draft" | "scheduled" | "reminder" | "publishing" | "processing" | "published" | "partial" | "failed";

export interface YoutubeMeta {
  title: string;
  description: string;
  tags: string[];
  privacy: "public" | "unlisted" | "private";
  categoryId: string;        // 10 = Music
  madeForKids: boolean;
  short?: boolean;
}

export interface TargetResult {
  status: "pending" | "uploading" | "processing" | "done" | "failed" | "skipped" | "manual";   // manual = you post it yourself, we remind you
  id?: string;
  url?: string;
  container?: string;        // Instagram media container id while processing
  error?: string;
  at?: string;
}

export interface ScheduledPost {
  id: string;
  user_id: string;
  created_at: string;
  scheduled_at: string;
  status: PostStatus;
  targets: PostTarget[];
  caption: string;
  ig_kind: IgKind | null;
  yt: YoutubeMeta | null;
  media_path: string | null;
  media_type: "video" | "image" | null;
  media_name: string | null;
  media_size: number | null;
  results: Partial<Record<PostTarget, TargetResult>>;
}

export const fmtNum = (n: number | null | undefined) => {
  if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (a >= 1e4) return (n / 1e3).toFixed(0) + "K";
  if (a >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return String(Math.round(n));
};

/** A new release in a genre (Latest releases section). */
export interface GenreRelease {
  title: string;
  artist: string;
  date: string;            // YYYY-MM-DD
  artwork?: string;
  url?: string;
  kind: "song" | "album";
  label?: string;          // Apple genre label
  rank: number;            // best chart rank it holds right now
  regions: string[];
}
