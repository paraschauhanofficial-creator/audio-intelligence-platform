// NOKASHI Sessions — shared rules for the done-for-you track service.
// Used by the API (/api/sessions) and both pages (Studio Session, Studio Session Admin).
//
// A track takes 15 working days. Each stage belongs to the artist ("artist") or to the
// studio ("studio"). When the artist is late on their stage, the deadline moves by the
// days they were late (the clock pauses) — the studio is never "overdue" because of them.
// Blocked days (gigs, travel) also push a booking's deadline.

export type Who = "artist" | "studio";
export interface StageDef {
  n: number; title: string; who: Who; days: [number, number];   // planned days (1-based) inside the 15
  doing: string;                                                // "what's happening" while this stage is current
  artistTodo?: string;                                          // what the artist must do (artist stages)
}

export const SESSION_DAYS = 15;
export const STUDIO_CAPACITY = 2;            // tracks worked on at the same time
export const FREE_REVISIONS = 2;
export const MAX_FILE_MB = 50;               // Supabase free plan limit per file — bigger files go as a link
export const SESSION_COLOR = "#A3E635";      // module colour (lime)
// Studio Session is open to every plan; it's charged separately (the studio shares the price).
export const PAYMENT_LABEL = { pending: "Payment pending", paid: "Paid", waived: "No charge" } as const;

export const STAGES: StageDef[] = [
  { n: 1, title: "Scratch vocal & brief", who: "artist", days: [1, 1], doing: "Waiting for your scratch vocal and brief.",
    artistTodo: "Upload a scratch (dummy) vocal and fill in the brief — lyrics, a reference song, tempo or key if you know them. Then press “Send to studio”." },
  { n: 2, title: "Guide track", who: "studio", days: [2, 3], doing: "Our producer is building the guide track you'll record your final vocals on." },
  { n: 3, title: "Final vocals", who: "artist", days: [4, 5], doing: "Waiting for your final vocals.",
    artistTodo: "Record your final vocals on the guide track and upload them (lead + any harmonies or ad-libs). Big files: paste a Google Drive / WeTransfer link. Then press “Send to studio”." },
  { n: 4, title: "Programming", who: "studio", days: [6, 9], doing: "Our producer is programming your track — drums, bass and instruments around your final vocals." },
  { n: 5, title: "Mix & master v1", who: "studio", days: [10, 11], doing: "Our mixing engineer is mixing and mastering the first version in the studio." },
  { n: 6, title: "Revision 1 notes", who: "artist", days: [12, 12], doing: "Waiting for your notes on master v1.",
    artistTodo: "Listen to master v1 and write what you'd like changed (be specific: times, instruments, levels). Or approve it as it is." },
  { n: 7, title: "Master v2", who: "studio", days: [13, 13], doing: "Our mixing engineer is working on your revision 1 notes." },
  { n: 8, title: "Revision 2 notes", who: "artist", days: [14, 14], doing: "Waiting for your notes on master v2.",
    artistTodo: "Listen to master v2 and send your last notes — or approve it as it is." },
  { n: 9, title: "Final master", who: "studio", days: [15, 15], doing: "Our mixing engineer is finishing your final master." },
];

export const stageOf = (n: number) => STAGES[Math.min(Math.max(n, 1), STAGES.length) - 1];

export interface SessionFile {
  id: string; session_id: string; from_studio: boolean; stage: number; name: string;
  path: string | null; url: string | null; size: number | null; created_at: string;
  archived?: boolean; sha256?: string | null;      // archived = in the backup ZIP, removed from storage
}
export interface SessionNote { id: string; session_id: string; from_studio: boolean; body: string; created_at: string; author?: string | null }
export interface Session {
  id: string; code: string; user_id: string; title: string; genre: string | null; bpm: number | null; song_key: string | null;
  brief: string | null; reference_url: string | null; status: "active" | "delivered" | "cancelled" | "archived";
  stage: number; stage_started_at: string; start_at: string; due_at: string; paused_days: number; revisions_used: number;
  delivered_at: string | null; created_at: string; updated_at: string;
  payment: "pending" | "paid" | "waived";       // charged separately from the plan, set by the admin
  archived_at?: string | null; archived_status?: string | null; archive_name?: string | null; user_closed_at?: string | null;
  files: SessionFile[]; notes: SessionNote[];
  file_count?: number;                          // artist archived list: files are not sent, only the count
  artist?: { name: string; email: string | null; plan: string | null; role: string | null };   // admin view only
}
export interface Availability { capacity: number; nextFree: string; nextDue: string; days?: { day: string; load: number; waiting: number; blocked: string | null }[] }

// ── dates (YYYY-MM-DD, India time) ──
export const IST = "Asia/Kolkata";
export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: IST });
export const addDays = (d: string, n: number) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
export const fmtDay = (d: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { ...opts, timeZone: "UTC" });

/** Day of the 15 the session is on (pauses excluded), progress %, and on-time state. */
export function progressOf(s: Pick<Session, "start_at" | "due_at" | "paused_days" | "stage" | "status">) {
  const t = today();
  const day = Math.min(SESSION_DAYS, Math.max(1, daysBetween(s.start_at, t) + 1 - (s.paused_days || 0)));
  const pct = s.status === "delivered" ? 100 : Math.round(((s.stage - 1) / STAGES.length) * 100 + (100 / STAGES.length) * 0.35);
  const left = daysBetween(t, s.due_at);
  const late = s.status === "active" && left < 0;
  return { day, pct: Math.min(100, Math.max(2, pct)), left, late, notStarted: s.status === "active" && daysBetween(t, s.start_at) > 0 };
}

/** The planned date range of a stage for this booking (shifted by pauses). */
export function stageDates(s: Pick<Session, "start_at" | "paused_days" | "due_at">, st: StageDef) {
  // the final stage always lands on the deadline (which already skips blocked days and pauses)
  if (st.n === STAGES.length) return { from: s.due_at, to: s.due_at };
  return { from: addDays(s.start_at, st.days[0] - 1), to: addDays(s.start_at, st.days[1] - 1 + (s.paused_days || 0)) };
}

/** Who the session is waiting on right now. */
export const waitingOn = (s: Pick<Session, "stage" | "status">): Who | null => (s.status === "active" ? stageOf(s.stage).who : null);

/** Safe file name for downloads / backups. */
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 100) || "file";
export const fmtSize = (b: number | null | undefined) => (b == null ? "" : b <= 0 ? "0 KB" : b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`);
