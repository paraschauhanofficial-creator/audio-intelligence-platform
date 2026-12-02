"use client";
// /projects/publish — compose once, post to YouTube and Instagram, now or later.
//
// Egress-friendly by design:
//  • YouTube: the browser uploads the video straight to YouTube (never via Supabase);
//    scheduling uses YouTube's own publishAt, so it goes live even with the PC off.
//  • Instagram: Instagram must fetch the file from a URL, so it's stored in Supabase
//    until it's posted (Instagram downloads it once) and deleted right after.
//  • Not connected? (free, no API at all) The post becomes a reminder: at the time,
//    you get a notification + one-click "copy caption" and "open YouTube / Instagram".

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Upload, Send, CalendarClock, Trash2, RotateCcw, SquarePlay as Youtube, Camera as Instagram, ExternalLink, CheckCircle2, XCircle, Loader2, Clock, Film, ImageIcon } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { GrowShell, Card, Btn, Empty, Notice, Label, Chip, timeAgo } from "@/components/grow/ui";
import { api, setNextDue, setReminders } from "@/lib/music/client";
import type { ScheduledPost, PostTarget, IgKind, YoutubeMeta, TargetResult, PostStatus } from "@/lib/music/types";

const ACCENT = "#34D399";
const YT = "#FF3B3B", IGC = "#E1306C";
const BUCKET = "project-files";
const SB_LIMIT = 50 * 1024 * 1024;   // Supabase free plan: 50 MB per file

interface Accounts {
  tableMissing: boolean;
  keys: { youtubeApi: boolean; lastfm: boolean; spotify: boolean; googleOAuth: boolean; instagramEnv: boolean; instagramLogin: boolean };
  youtube: { connected: boolean; id?: string; name?: string; meta?: { handle?: string; thumb?: string } };
  instagram: { connected: boolean; id?: string; name?: string; meta?: { picture?: string }; expires_at?: string };
}

export default function PublishPage() {
  return (
    <Suspense fallback={null}>
      <GrowShell accent={ACCENT} title="Publish" wide
        subtitle="Write it once — post to YouTube and Instagram now, or schedule it.">
        {uid => <Publish uid={uid} />}
      </GrowShell>
    </Suspense>
  );
}

function Publish({ uid }: { uid: string }) {
  const sp = useSearchParams();
  const router = useRouter();
  const [acc, setAcc] = useState<Accounts | null>(null);
  const [posts, setPosts] = useState<ScheduledPost[] | null>(null);
  const [banner, setBanner] = useState<{ text: string; ok: boolean } | null>(null);

  const loadAcc = async () => { try { setAcc(await api<Accounts>("/api/social/accounts")); } catch (e) { setBanner({ text: (e as Error).message, ok: false }); } };
  const loadPosts = async () => {
    const { data, error } = await supabase.from("scheduled_posts")
      .select("id,user_id,created_at,scheduled_at,status,targets,caption,ig_kind,yt,media_path,media_type,media_name,media_size,results")
      .eq("user_id", uid).order("scheduled_at", { ascending: false }).limit(30);
    if (error) { setPosts([]); return; }
    const list = data as ScheduledPost[];
    setPosts(list);
    // Wake the runner at the next due Instagram post
    const pending = list.filter(p => ["scheduled", "processing", "publishing"].includes(p.status) && p.targets.includes("instagram"));
    const next = pending.map(p => p.status === "scheduled" ? Date.parse(p.scheduled_at) : Date.now()).sort((a, b) => a - b)[0];
    setNextDue(next ? new Date(next).toISOString() : null);
    setReminders(list.filter(p => p.status === "reminder").map(p => ({ id: p.id, at: p.scheduled_at, title: p.yt?.title || p.caption.split("\n")[0] || p.media_name || "Your post" })));
  };

  useEffect(() => {
    loadAcc(); loadPosts();
    if (sp.get("connected")) { setBanner({ text: `${sp.get("connected") === "youtube" ? "YouTube" : "Instagram"} connected.`, ok: true }); router.replace("/projects/publish"); }
    if (sp.get("error")) { setBanner({ text: sp.get("error")!, ok: false }); router.replace("/projects/publish"); }
    const onRan = () => loadPosts();
    window.addEventListener("nk-publish-ran", onRan);
    return () => window.removeEventListener("nk-publish-ran", onRan);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      {banner && <Notice color={banner.ok ? ACCENT : "#f43f5e"}>{banner.text}</Notice>}
      {acc?.tableMissing && <Notice>The Publish tables aren&apos;t in Supabase yet. Run <b>supabase/grow-module.sql</b> once in Supabase → SQL Editor.</Notice>}
      <AccountsBar acc={acc} onChange={loadAcc} onMsg={setBanner} />
      <div className="grid xl:grid-cols-[1fr_420px] gap-4 items-start">
        <Composer uid={uid} acc={acc} onDone={(msg, ok) => { setBanner({ text: msg, ok }); loadPosts(); }} />
        <Queue posts={posts} onChange={loadPosts} />
      </div>
    </div>
  );
}

// ── Accounts ───────────────────────────────────────────────────────────────

function AccountsBar({ acc, onChange, onMsg }: { acc: Accounts | null; onChange: () => void; onMsg: (b: { text: string; ok: boolean }) => void }) {
  const [igToken, setIgToken] = useState("");
  const [busy, setBusy] = useState<"" | "yt" | "ig">("");
  const [showIg, setShowIg] = useState(false);

  // Each person signs in with their own Google account and picks their own channel
  const connectYt = async () => {
    setBusy("yt");
    try { const { url } = await api<{ url: string }>("/api/social/google/start", { method: "POST" }); window.location.href = url; }
    catch (e) { onMsg({ text: (e as Error).message, ok: false }); setBusy(""); }
  };
  const loginIg = async () => {
    setBusy("ig");
    try { const { url } = await api<{ url: string }>("/api/social/instagram/start", { method: "POST" }); window.location.href = url; }
    catch (e) { onMsg({ text: (e as Error).message, ok: false }); setBusy(""); }
  };
  const connectIg = async (useStudio = false) => {
    setBusy("ig");
    try {
      const r = await api<{ username: string }>("/api/social/instagram/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: useStudio ? undefined : igToken.trim() || undefined }) });
      onMsg({ text: `Instagram connected: @${r.username}`, ok: true }); setIgToken(""); setShowIg(false); onChange();
    } catch (e) { onMsg({ text: (e as Error).message, ok: false }); }
    finally { setBusy(""); }
  };
  const disconnect = async (p: "youtube" | "instagram") => {
    if (!window.confirm(`Disconnect ${p === "youtube" ? "YouTube" : "Instagram"}? Scheduled posts for it will fail until you reconnect.`)) return;
    await api(`/api/social/accounts?provider=${p}`, { method: "DELETE" }); onChange();
  };

  return (
    <div className="grid md:grid-cols-2 gap-3">
      <Card className="flex items-center gap-3">
        <Youtube size={26} style={{ color: YT }} />
        <div className="flex-1 min-w-0">
          <div className="font-semibold">YouTube</div>
          {!acc ? <div className="text-xs" style={{ color: "var(--text-muted)" }}>Checking…</div>
            : acc.youtube.connected ? <div className="text-xs truncate" style={{ color: "var(--text-muted)" }}>{acc.youtube.name} {acc.youtube.meta?.handle ?? ""}</div>
            : !acc.keys.googleOAuth ? <div className="text-xs" style={{ color: "var(--text-muted)" }}>Auto-posting not set up yet (GOOGLE_OAUTH keys) — reminders work now</div>
            : <div className="text-xs" style={{ color: "var(--text-muted)" }}>Not connected</div>}
        </div>
        {acc?.youtube.connected
          ? <Btn small ghost color="#a1a1aa" onClick={() => disconnect("youtube")}>Disconnect</Btn>
          : <Btn small color={YT} onClick={connectYt} disabled={!acc?.keys.googleOAuth || busy === "yt"}>{busy === "yt" ? "Opening…" : "Connect"}</Btn>}
      </Card>
      <Card>
        <div className="flex items-center gap-3">
          <Instagram size={26} style={{ color: IGC }} />
          <div className="flex-1 min-w-0">
            <div className="font-semibold">Instagram</div>
            {!acc ? <div className="text-xs" style={{ color: "var(--text-muted)" }}>Checking…</div>
              : acc.instagram.connected ? <div className="text-xs truncate" style={{ color: "var(--text-muted)" }}>@{acc.instagram.name}{acc.instagram.expires_at ? ` · token renews automatically` : ""}</div>
              : <div className="text-xs" style={{ color: "var(--text-muted)" }}>Creator or Business account · no Facebook Page needed</div>}
          </div>
          {acc?.instagram.connected
            ? <Btn small ghost color="#a1a1aa" onClick={() => disconnect("instagram")}>Disconnect</Btn>
            : <Btn small color={IGC} onClick={() => setShowIg(v => !v)}>Connect</Btn>}
        </div>
        {showIg && !acc?.instagram.connected && (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap gap-2">
              <Btn small color={IGC} onClick={loginIg} disabled={!acc?.keys.instagramLogin || busy === "ig"}
                title={!acc?.keys.instagramLogin ? "Needs INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET in .env.local" : "Sign in with your own Instagram account"}>
                Log in with Instagram
              </Btn>
              {acc?.keys.instagramEnv && <Btn small ghost color={IGC} onClick={() => connectIg(true)} disabled={busy === "ig"}>Use the studio account (admin)</Btn>}
            </div>
            {typeof window !== "undefined" && window.location.protocol === "http:" && (
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>Instagram only allows login on https sites. While NOKASHI runs on http://localhost, use a token instead:</p>
            )}
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              Or paste an access token for your own account (Meta for Developers → your app → Instagram → API setup with Instagram login → Generate token). It&apos;s stored server-side only.
            </p>
            <div className="flex gap-2">
              <input type="password" value={igToken} onChange={e => setIgToken(e.target.value)} placeholder="IGAA…" autoComplete="off"
                className="flex-1 rounded-lg px-3 py-2 text-sm border outline-none" style={{ backgroundColor: "var(--background)", borderColor: "var(--border)", color: "var(--text)" }} />
              <Btn small color={IGC} onClick={() => connectIg()} disabled={!igToken.trim() || busy === "ig"}>{busy === "ig" ? "Checking…" : "Save"}</Btn>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

// ── Composer ───────────────────────────────────────────────────────────────

interface MediaInfo { file: File; kind: "video" | "image"; url: string; w: number; h: number; dur: number }

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function suggestions(): { label: string; at: Date }[] {
  const out: { label: string; at: Date }[] = [];
  const now = new Date();
  const mk = (dayOffset: number, h: number) => { const d = new Date(now); d.setDate(d.getDate() + dayOffset); d.setHours(h, 0, 0, 0); return d; };
  const tonight = mk(0, 19);
  if (tonight.getTime() - now.getTime() > 20 * 60_000) out.push({ label: "Tonight 7 PM", at: tonight });
  out.push({ label: "Tomorrow 12 PM", at: mk(1, 12) }, { label: "Tomorrow 7 PM", at: mk(1, 19) });
  const fri = (5 - now.getDay() + 7) % 7 || 7;
  out.push({ label: "Friday 6 PM", at: mk(fri, 18) });
  return out;
}

function Composer({ uid, acc, onDone }: { uid: string; acc: Accounts | null; onDone: (msg: string, ok: boolean) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const thumbRef = useRef<HTMLInputElement>(null);
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [targets, setTargets] = useState<PostTarget[]>([]);
  const [caption, setCaption] = useState("");
  const [igKind, setIgKind] = useState<IgKind>("reel");
  const [yt, setYt] = useState<YoutubeMeta>({ title: "", description: "", tags: [], privacy: "public", categoryId: "10", madeForKids: false, short: false });
  const [tagText, setTagText] = useState("");
  const [descTouched, setDescTouched] = useState(false);
  const [thumb, setThumb] = useState<File | null>(null);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [at, setAt] = useState(() => toLocalInput(new Date(Date.now() + 3600_000)));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ yt?: number; ig?: string }>({});
  const [kidsAnswered, setKidsAnswered] = useState(false);

  // Default targets = whatever is connected
  useEffect(() => {
    if (!acc) return;
    setTargets(t => t.length ? t : ["youtube", "instagram"]);
  }, [acc]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    const kind = f.type.startsWith("video") ? "video" : f.type.startsWith("image") ? "image" : null;
    if (!kind) { onDone("Pick a video (MP4/MOV) or an image (JPG/PNG).", false); return; }
    const url = URL.createObjectURL(f);
    if (media) URL.revokeObjectURL(media.url);
    const done = (w: number, h: number, dur: number) => {
      setMedia({ file: f, kind, url, w, h, dur });
      if (kind === "image") { setIgKind("post"); setTargets(t => t.filter(x => x !== "youtube")); }
      else { setIgKind("reel"); setYt(y => ({ ...y, short: h > w && dur <= 180 })); }
      if (!yt.title) setYt(y => ({ ...y, title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 100) }));
    };
    if (kind === "video") {
      const v = document.createElement("video");
      v.preload = "metadata"; v.src = url;
      v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight, v.duration);
      v.onerror = () => done(0, 0, 0);
    } else {
      const im = new Image(); im.src = url;
      im.onload = () => done(im.naturalWidth, im.naturalHeight, 0);
      im.onerror = () => done(0, 0, 0);
    }
  };

  const autoYt = !!acc?.youtube.connected;     // otherwise: you post it, we remind you
  const autoIg = !!acc?.instagram.connected;
  const allManual = targets.length > 0 && targets.every(t => !(t === "youtube" ? autoYt : autoIg));
  const toggle = (t: PostTarget) => setTargets(ts => ts.includes(t) ? ts.filter(x => x !== t) : [...ts, t]);
  const hashtags = (caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
  const description = descTouched ? yt.description : caption;

  const problems = useMemo(() => {
    const p: string[] = [];
    if (!media) p.push("Pick a video or image");
    if (!targets.length) p.push("Choose where to post");
    if (targets.includes("youtube")) {
      if (media?.kind !== "video") p.push("YouTube needs a video");
      if (!yt.title.trim()) p.push("Add a YouTube title");
      if (autoYt && !kidsAnswered) p.push("Answer \"Made for kids\" (YouTube requires it)");
    }
    if (targets.includes("instagram")) {
      if (autoIg && media && media.file.size > SB_LIMIT) p.push(`For Instagram the file must be under 50 MB (it's ${(media.file.size / 1048576).toFixed(0)} MB) — export it smaller`);
      if (caption.length > 2200) p.push("Instagram captions max 2,200 characters");
      if (hashtags > 30) p.push("Instagram allows max 30 hashtags");
    }
    if (when === "later" && Date.parse(at) < Date.now() + 2 * 60_000) p.push("Pick a time at least a few minutes from now");
    return p;
  }, [media, targets, autoYt, autoIg, yt.title, kidsAnswered, caption, hashtags, when, at]);

  const warnings = useMemo(() => {
    const w: string[] = [];
    if (!media || media.kind !== "video" || !media.w) return w;
    const vertical = media.h > media.w;
    if (targets.includes("instagram") && igKind !== "post" && !vertical) w.push("Reels and Stories look best vertical (9:16). This video is horizontal — it will show with bars.");
    if (targets.includes("instagram") && igKind === "story" && media.dur > 60) w.push("Stories longer than 60 s get cut.");
    if (targets.includes("youtube") && yt.short && (media.dur > 180 || !vertical)) w.push("A YouTube Short must be vertical and 3 minutes or less — otherwise it posts as a normal video.");
    return w;
  }, [media, targets, igKind, yt.short]);

  const submit = async () => {
    if (!media || problems.length) return;
    setBusy(true); setProgress({});
    const scheduledAt = when === "later" ? new Date(at) : new Date();
    const results: ScheduledPost["results"] = {};
    for (const t of targets) results[t] = { status: (t === "youtube" ? autoYt : autoIg) ? "pending" : "manual" };
    if (targets.some(t => results[t]?.status === "manual") && "Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => null);
    const ytMeta: YoutubeMeta | null = targets.includes("youtube") ? {
      ...yt, description, tags: tagText.split(",").map(s => s.trim().replace(/^#/, "")).filter(Boolean).slice(0, 30),
    } : null;

    const { data: row, error } = await supabase.from("scheduled_posts").insert({
      user_id: uid, scheduled_at: scheduledAt.toISOString(), status: "draft", targets, caption,
      ig_kind: targets.includes("instagram") ? igKind : null, yt: ytMeta,
      media_type: media.kind, media_name: media.file.name, media_size: media.file.size, results,
    }).select("id").single();
    if (error || !row) { setBusy(false); onDone(error?.message ?? "Couldn't save the post", false); return; }
    const id = row.id as string;
    const save = async (patch: Record<string, unknown>) => { await supabase.from("scheduled_posts").update(patch).eq("id", id); };

    // 1. YouTube — straight from the browser
    if (ytMeta && autoYt) {
      try {
        results.youtube = await uploadYoutube(media.file, ytMeta, when === "later" ? scheduledAt : null, thumb, pct => setProgress(p => ({ ...p, yt: pct })));
      } catch (e) { results.youtube = { status: "failed", error: (e as Error).message, at: new Date().toISOString() }; }
      await save({ results });
    }

    // 2. Instagram — park the file in Supabase until it's posted
    let status: PostStatus = "published";
    if (targets.includes("instagram") && autoIg) {
      try {
        setProgress(p => ({ ...p, ig: "Preparing the file…" }));
        const file = media.kind === "image" ? await toJpeg(media.file) : media.file;
        const ext = media.kind === "image" ? "jpg" : (media.file.name.split(".").pop() ?? "mp4").toLowerCase();
        const path = `${uid}/publish/${id}.${ext}`;
        setProgress(p => ({ ...p, ig: "Uploading for Instagram…" }));
        const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: media.kind === "image" ? "image/jpeg" : media.file.type || "video/mp4", upsert: true });
        if (up.error) throw new Error(up.error.message);
        await save({ media_path: path, status: "scheduled", results });
        status = "scheduled";
      } catch (e) {
        results.instagram = { status: "failed", error: (e as Error).message, at: new Date().toISOString() };
      }
    }
    if (status !== "scheduled") {
      const st = targets.map(t => results[t]?.status);
      status = st.some(s => s === "manual") ? "reminder" : st.every(s => s === "done") ? "published" : st.some(s => s === "done") ? "partial" : "failed";
      await save({ status, results });
    }

    // 3. Post now → run Instagram immediately
    let msg = "";
    if (status === "scheduled" && when === "now") {
      setProgress(p => ({ ...p, ig: "Instagram is processing… (up to a minute)" }));
      try {
        const r = await api<{ nextDue: string | null; posts: { id: string; status: PostStatus; error?: string }[] }>("/api/social/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
        setNextDue(r.nextDue);
        const mine = r.posts.find(p => p.id === id);
        msg = mine?.status === "processing" ? "Instagram is still processing the video — it will post automatically in a minute or two (keep the app open)."
          : mine?.error ? `Instagram: ${mine.error}` : "";
      } catch (e) { msg = `Instagram: ${(e as Error).message}`; }
    } else if (status === "scheduled") {
      setNextDue(scheduledAt.toISOString());
    }

    const manual = targets.filter(t => results[t]?.status === "manual");
    const manMsg = manual.length ? (when === "now" ? `Ready to post yourself on ${manual.map(t => t === "youtube" ? "YouTube" : "Instagram").join(" and ")} — use the buttons in the queue.` : `We'll remind you at ${scheduledAt.toLocaleString()} to post on ${manual.map(t => t === "youtube" ? "YouTube" : "Instagram").join(" and ")}.`) : "";
    const ytMsg = results.youtube?.status === "manual" ? "" : results.youtube ? (results.youtube.status === "done" ? (when === "later" ? `YouTube: uploaded, goes public ${scheduledAt.toLocaleString()}.` : "YouTube: uploaded.") : `YouTube failed: ${results.youtube.error}`) : "";
    const igMsg = targets.includes("instagram") && autoIg ? (msg || (when === "later" ? `Instagram: scheduled for ${scheduledAt.toLocaleString()} (keep the app open around then).` : "Instagram: posted.")) : "";
    onDone([ytMsg, igMsg, manMsg].filter(Boolean).join(" "), !/fail|Instagram: [A-Z]/.test(ytMsg + (msg ?? "")));
    setBusy(false); setProgress({});
    setMedia(null); setCaption(""); setThumb(null); setTagText(""); setDescTouched(false); setKidsAnswered(false); setIgKind("reel");
    setYt(y => ({ ...y, title: "", description: "" }));
  };

  const input = "w-full rounded-lg px-3 py-2 text-sm border outline-none";
  const inStyle = { backgroundColor: "var(--background)", borderColor: "var(--border)", color: "var(--text)" };

  return (
    <Card>
      {/* Media */}
      <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/*,image/jpeg,image/png,image/webp" className="hidden" onChange={e => pick(e.target.files?.[0])} />
      {!media ? (
        <button onClick={() => fileRef.current?.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); pick(e.dataTransfer.files?.[0]); }}
          className="w-full rounded-xl border-2 border-dashed py-10 flex flex-col items-center gap-2 transition hover:opacity-80" style={{ borderColor: ACCENT + "66" }}>
          <Upload size={26} style={{ color: ACCENT }} />
          <span className="font-semibold">Drop a video or image here</span>
          <span className="text-xs" style={{ color: "var(--text-muted)" }}>MP4/MOV for YouTube + Reels · JPG/PNG for Instagram posts and stories</span>
        </button>
      ) : (
        <div className="flex gap-4 items-start">
          {media.kind === "video"
            ? <video src={media.url} controls className="rounded-lg bg-black" style={{ maxHeight: 220, maxWidth: 220 }} />
            // eslint-disable-next-line @next/next/no-img-element
            : <img src={media.url} alt="" className="rounded-lg object-contain" style={{ maxHeight: 220, maxWidth: 220 }} />}
          <div className="text-sm space-y-1">
            <div className="font-semibold flex items-center gap-1.5">{media.kind === "video" ? <Film size={14} /> : <ImageIcon size={14} />} {media.file.name}</div>
            <div style={{ color: "var(--text-muted)" }}>
              {(media.file.size / 1048576).toFixed(1)} MB{media.w ? ` · ${media.w}×${media.h}${media.h > media.w ? " vertical" : media.w > media.h ? " horizontal" : " square"}` : ""}{media.dur ? ` · ${Math.floor(media.dur / 60)}:${pad(Math.round(media.dur % 60))}` : ""}
            </div>
            <Btn small ghost color={ACCENT} onClick={() => fileRef.current?.click()}>Change file</Btn>
          </div>
        </div>
      )}

      {/* Where */}
      <div className="mt-5">
        <Label>Post to</Label>
        <div className="flex gap-2">
          <Chip color={YT} active={targets.includes("youtube")} onClick={() => toggle("youtube")} title={!autoYt ? "Not connected: you'll get a reminder with everything ready to paste" : "Posts automatically"}>
            <Youtube size={12} className="inline -mt-0.5" /> YouTube{acc && !autoYt ? " · you post, we remind" : ""}
          </Chip>
          <Chip color={IGC} active={targets.includes("instagram")} onClick={() => toggle("instagram")} title={!autoIg ? "Not connected: you'll get a reminder with everything ready to paste" : "Posts automatically"}>
            <Instagram size={12} className="inline -mt-0.5" /> Instagram{acc && !autoIg ? " · you post, we remind" : ""}
          </Chip>
        </div>
      </div>

      {/* Caption */}
      <div className="mt-4">
        <Label>Caption {targets.includes("instagram") && <span className="normal-case font-normal">· {caption.length}/2200 · {hashtags}/30 hashtags</span>}</Label>
        <textarea value={caption} onChange={e => setCaption(e.target.value)} rows={4} placeholder="What's this about? End with a question to get comments. #newmusic"
          className={input} style={inStyle} />
      </div>

      {targets.includes("instagram") && (
        <div className="mt-4">
          <Label>Instagram as</Label>
          <div className="flex gap-2">
            {(media?.kind === "image" ? ["post", "story"] : ["reel", "story"]).map(k => (
              <Chip key={k} color={IGC} active={igKind === k} onClick={() => setIgKind(k as IgKind)}>{k === "reel" ? "Reel" : k === "post" ? "Feed post" : "Story"}</Chip>
            ))}
          </div>
        </div>
      )}

      {targets.includes("youtube") && (
        <div className="mt-5 rounded-xl border p-3 space-y-3" style={{ borderColor: YT + "44" }}>
          <div className="flex items-center gap-2 font-semibold text-sm"><Youtube size={15} style={{ color: YT }} /> YouTube details</div>
          <div>
            <Label>Title · {yt.title.length}/100</Label>
            <input value={yt.title} maxLength={100} onChange={e => setYt({ ...yt, title: e.target.value })} className={input} style={inStyle} placeholder="Song name — Artist (Official Video)" />
          </div>
          <div>
            <Label>Description {!descTouched && <span className="normal-case font-normal">· same as caption</span>}</Label>
            <textarea value={description} rows={3} onChange={e => { setDescTouched(true); setYt({ ...yt, description: e.target.value }); }} className={input} style={inStyle}
              placeholder="Stream it: (your smart link)&#10;Lyrics, credits…" />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label>Tags (comma separated)</Label>
              <input value={tagText} onChange={e => setTagText(e.target.value)} className={input} style={inStyle} placeholder="new music, hindi song, lofi" />
            </div>
            <div>
              <Label>Visibility</Label>
              <div className="flex gap-1.5">
                {(["public", "unlisted", "private"] as const).map(p => <Chip key={p} color={YT} active={yt.privacy === p} onClick={() => setYt({ ...yt, privacy: p })}>{p}</Chip>)}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            {autoYt && <div className="flex items-center gap-2">
              <span>Made for kids?</span>
              <Chip color={YT} active={kidsAnswered && yt.madeForKids} onClick={() => { setKidsAnswered(true); setYt({ ...yt, madeForKids: true }); }}>Yes</Chip>
              <Chip color={YT} active={kidsAnswered && !yt.madeForKids} onClick={() => { setKidsAnswered(true); setYt({ ...yt, madeForKids: false }); }}>No</Chip>
            </div>}
            {media?.kind === "video" && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={!!yt.short} onChange={e => setYt({ ...yt, short: e.target.checked })} /> Post as a Short (adds #Shorts)
              </label>
            )}
          </div>
          {autoYt && <div className="flex items-center gap-2 text-sm">
            <input ref={thumbRef} type="file" accept="image/jpeg,image/png" className="hidden" onChange={e => setThumb(e.target.files?.[0] ?? null)} />
            <Btn small ghost color={YT} onClick={() => thumbRef.current?.click()}>{thumb ? "Change thumbnail" : "Custom thumbnail (optional)"}</Btn>
            {thumb && <span className="text-xs truncate" style={{ color: "var(--text-muted)" }}>{thumb.name}</span>}
          </div>}
        </div>
      )}

      {/* When */}
      <div className="mt-5">
        <Label>When</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Chip color={ACCENT} active={when === "now"} onClick={() => setWhen("now")}>Now</Chip>
          <Chip color={ACCENT} active={when === "later"} onClick={() => setWhen("later")}><Clock size={11} className="inline -mt-0.5" /> Schedule</Chip>
          {when === "later" && (
            <>
              <input type="datetime-local" value={at} min={toLocalInput(new Date())} onChange={e => setAt(e.target.value)}
                className="rounded-lg px-3 py-1.5 text-sm border outline-none" style={inStyle} />
              {suggestions().map(s => <Chip key={s.label} color={ACCENT} active={toLocalInput(s.at) === at} onClick={() => setAt(toLocalInput(s.at))}>{s.label}</Chip>)}
            </>
          )}
        </div>
        {when === "later" && targets.includes("instagram") && autoIg && (
          <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>Instagram has no built-in scheduling: NOKASHI posts it at that time while the app is open in any tab. YouTube schedules itself — it goes live even if your PC is off.</p>
        )}
      </div>

      {warnings.length > 0 && <div className="mt-4"><Notice>{warnings.map(w => <div key={w}>{w}</div>)}</Notice></div>}

      {/* Go */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Btn color={ACCENT} onClick={submit} disabled={busy || problems.length > 0}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : when === "now" ? <Send size={14} /> : <CalendarClock size={14} />}
          {busy ? "Working…" : allManual ? (when === "now" ? "Get it ready to post" : "Set reminder") : when === "now" ? "Post now" : "Schedule"}
        </Btn>
        {!busy && problems.length > 0 && media && <span className="text-xs" style={{ color: "var(--text-muted)" }}>{problems[0]}</span>}
        {busy && (
          <div className="text-xs space-y-1 flex-1">
            {progress.yt != null && (
              <div>
                <div>YouTube upload {progress.yt}%</div>
                <div className="h-1.5 rounded-full mt-0.5" style={{ backgroundColor: "var(--border)" }}><div className="h-1.5 rounded-full" style={{ width: `${progress.yt}%`, backgroundColor: YT }} /></div>
              </div>
            )}
            {progress.ig && <div>{progress.ig}</div>}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Instagram only takes JPEG images. */
async function toJpeg(f: File): Promise<Blob> {
  if (f.type === "image/jpeg") return f;
  const bmp = await createImageBitmap(f);
  const c = document.createElement("canvas");
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("Couldn't convert the image")), "image/jpeg", 0.92));
}

/** Resumable upload from the browser straight to YouTube (official CORS flow). */
async function uploadYoutube(file: File, meta: YoutubeMeta, publishAt: Date | null, thumb: File | null, onPct: (p: number) => void): Promise<TargetResult> {
  const { access_token } = await api<{ access_token: string }>("/api/social/youtube/token");
  const title = meta.short && !/#shorts/i.test(meta.title) ? `${meta.title.slice(0, 92)} #Shorts` : meta.title;
  const body = {
    snippet: { title, description: meta.description + (meta.short && !/#shorts/i.test(meta.description) ? "\n\n#Shorts" : ""), tags: meta.tags, categoryId: meta.categoryId },
    status: {
      privacyStatus: publishAt ? "private" : meta.privacy,
      ...(publishAt ? { publishAt: publishAt.toISOString() } : {}),
      selfDeclaredMadeForKids: meta.madeForKids,
    },
  };
  const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${access_token}`, "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(file.size), "X-Upload-Content-Type": file.type || "video/mp4",
    },
    body: JSON.stringify(body),
  });
  if (!init.ok) {
    const j = await init.json().catch(() => ({}));
    const reason = j.error?.errors?.[0]?.reason;
    throw new Error(reason === "quotaExceeded" || reason === "uploadLimitExceeded" ? "YouTube's daily upload limit for this app was reached — try again tomorrow" : j.error?.message ?? `YouTube ${init.status}`);
  }
  const uploadUrl = init.headers.get("Location");
  if (!uploadUrl) throw new Error("YouTube didn't return an upload address");

  const video = await new Promise<{ id: string; status?: { uploadStatus?: string; privacyStatus?: string } }>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", uploadUrl);
    x.setRequestHeader("Content-Type", file.type || "video/mp4");
    x.upload.onprogress = e => { if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => { try { const j = JSON.parse(x.responseText); if (x.status >= 200 && x.status < 300 && j.id) resolve(j); else reject(new Error(j.error?.message ?? `Upload failed (${x.status})`)); } catch { reject(new Error(`Upload failed (${x.status})`)); } };
    x.onerror = () => reject(new Error("Network error while uploading to YouTube"));
    x.send(file);
  });

  let note = "";
  if (thumb) {
    const t = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${video.id}`, {
      method: "POST", headers: { Authorization: `Bearer ${access_token}`, "Content-Type": thumb.type }, body: thumb,
    });
    if (!t.ok) note = " (custom thumbnail needs a phone-verified channel — set it in YouTube Studio)";
  }
  return { status: "done", id: video.id, url: `https://youtu.be/${video.id}`, at: new Date().toISOString(), error: note || undefined };
}

// ── Queue ──────────────────────────────────────────────────────────────────

const STATUS: Record<PostStatus, { label: string; color: string }> = {
  draft: { label: "Uploading", color: "#a1a1aa" }, scheduled: { label: "Scheduled", color: "#60A5FA" }, reminder: { label: "Your turn", color: "#A78BFA" },
  publishing: { label: "Publishing", color: "#F0A500" }, processing: { label: "Processing", color: "#F0A500" },
  published: { label: "Published", color: "#22c55e" }, partial: { label: "Partly posted", color: "#F0A500" }, failed: { label: "Failed", color: "#f43f5e" },
};

function Queue({ posts, onChange }: { posts: ScheduledPost[] | null; onChange: () => void }) {
  const [busy, setBusy] = useState("");
  const now = Date.now();
  const upcoming = (posts ?? []).filter(p => ["scheduled", "reminder", "processing", "publishing", "draft"].includes(p.status)).sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
  const past = (posts ?? []).filter(p => !upcoming.includes(p));

  const remove = async (p: ScheduledPost) => {
    const live = p.results.youtube?.status === "done";
    if (!window.confirm(live ? "Remove this from the list? The YouTube video stays on YouTube (delete it in YouTube Studio if needed)." : "Cancel and delete this post?")) return;
    setBusy(p.id);
    if (p.media_path) await supabase.storage.from(BUCKET).remove([p.media_path]);
    await supabase.from("scheduled_posts").delete().eq("id", p.id);
    setBusy(""); onChange();
  };
  const runNow = async (p: ScheduledPost, retry = false) => {
    setBusy(p.id);
    const results = { ...p.results };
    if (retry && results.instagram) results.instagram = { status: "pending" };
    await supabase.from("scheduled_posts").update({ status: "scheduled", scheduled_at: new Date().toISOString(), results }).eq("id", p.id);
    try { const r = await api<{ nextDue: string | null }>("/api/social/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id }) }); setNextDue(r.nextDue); }
    catch { /* shown in the list */ }
    setBusy(""); onChange();
  };

  const Row = ({ p }: { p: ScheduledPost }) => {
    const st = STATUS[p.status];
    const due = Date.parse(p.scheduled_at);
    const canRetryIg = p.targets.includes("instagram") && p.results.instagram?.status === "failed" && !!p.media_path;
    return (
      <div className="py-3 border-b last:border-b-0" style={{ borderColor: "var(--border)" }}>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor: st.color + "22", color: st.color }}>{st.label}</span>
          <span className="text-xs" style={{ color: "var(--text-muted)" }}>
            {due > now ? `${new Date(due).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : timeAgo(p.scheduled_at)}
          </span>
          <div className="flex-1" />
          {p.status === "scheduled" && p.targets.includes("instagram") && <button title="Post to Instagram now" disabled={busy === p.id} onClick={() => runNow(p)} className="p-1 opacity-70 hover:opacity-100"><Send size={13} /></button>}
          {canRetryIg && <button title="Try Instagram again" disabled={busy === p.id} onClick={() => runNow(p, true)} className="p-1 opacity-70 hover:opacity-100"><RotateCcw size={13} /></button>}
          <button title="Delete" disabled={busy === p.id} onClick={() => remove(p)} className="p-1 opacity-60 hover:opacity-100"><Trash2 size={13} /></button>
        </div>
        <div className="text-sm font-medium truncate mt-1">{p.yt?.title || p.caption?.split("\n")[0] || p.media_name || "Untitled"}</div>
        <div className="mt-1.5 space-y-1">
          {p.targets.map(t => <TargetLine key={t} t={t} r={p.results[t]} kind={p.ig_kind} yt={p.yt} at={p.scheduled_at} />)}
          {p.targets.some(t => p.results[t]?.status === "manual") && <ManualPost p={p} onChange={onChange} />}
        </div>
      </div>
    );
  };

  return (
    <Card>
      <p className="font-bold mb-1">Queue</p>
      {posts === null ? <Empty>Loading…</Empty> : posts.length === 0 ? <Empty>Nothing posted or scheduled yet.</Empty> : (
        <>
          {upcoming.length > 0 && <><Label>Coming up</Label>{upcoming.map(p => <Row key={p.id} p={p} />)}</>}
          {past.length > 0 && <div className="mt-3"><Label>Done</Label>{past.map(p => <Row key={p.id} p={p} />)}</div>}
        </>
      )}
      {(posts ?? []).some(p => p.results.youtube && p.results.youtube.status !== "manual") && <p className="text-[11px] mt-3" style={{ color: "var(--text-muted)" }}>
        Videos uploaded through a new Google API project stay <b>private</b> until Google approves the app (API audit). Until then, switch them to Public in YouTube Studio — or ask us to file the audit.
      </p>}
    </Card>
  );
}

function TargetLine({ t, r, kind, yt, at }: { t: PostTarget; r?: TargetResult; kind: IgKind | null; yt: YoutubeMeta | null; at: string }) {
  const Icon = t === "youtube" ? Youtube : Instagram;
  const col = t === "youtube" ? YT : IGC;
  const s = r?.status ?? "pending";
  const scheduledYt = t === "youtube" && s === "done" && Date.parse(at) > Date.now();
  return (
    <div className="flex items-center gap-1.5 text-xs">
      <Icon size={12} style={{ color: col }} />
      <span className="capitalize">{t === "instagram" ? (kind ?? "reel") : yt?.short ? "Short" : "Video"}</span>
      <span style={{ color: "var(--text-muted)" }}>·</span>
      {s === "done" ? <CheckCircle2 size={12} style={{ color: "#22c55e" }} /> : s === "failed" ? <XCircle size={12} style={{ color: "#f43f5e" }} /> : <Loader2 size={12} className={s === "processing" ? "animate-spin" : ""} style={{ color: "var(--text-muted)" }} />}
      <span style={{ color: s === "failed" ? "#f43f5e" : "var(--text-muted)" }} className="truncate">
        {s === "done" ? (scheduledYt ? "uploaded · goes public on schedule" : "posted") : s === "failed" ? r?.error ?? "failed" : s === "processing" ? "Instagram is processing" : s === "manual" ? (Date.parse(at) > Date.now() ? "reminder set — you post it" : "your turn to post") : "waiting"}
        {s === "done" && r?.error ? r.error : ""}
      </span>
      {r?.url && <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 ml-1" style={{ color: col }}>open <ExternalLink size={10} /></a>}
    </div>
  );
}

/** No connection needed: everything ready to post by hand. */
function ManualPost({ p, onChange }: { p: ScheduledPost; onChange: () => void }) {
  const [copied, setCopied] = useState("");
  const due = Date.parse(p.scheduled_at) <= Date.now();
  const copy = async (what: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(""), 1500); } catch { /* */ } };
  const markDone = async (t: PostTarget) => {
    const results = { ...p.results, [t]: { status: "done", at: new Date().toISOString() } as TargetResult };
    const st = p.targets.map(x => results[x]?.status);
    const status: PostStatus = st.some(s => s === "manual") ? "reminder" : st.some(s => s === "pending" || s === "processing") ? p.status : st.every(s => s === "done") ? "published" : "partial";
    await supabase.from("scheduled_posts").update({ results, status }).eq("id", p.id);
    onChange();
  };
  const ytText = [p.yt?.title, p.yt?.description || p.caption, p.yt?.tags?.length ? `Tags: ${p.yt.tags.join(", ")}` : ""].filter(Boolean).join("\n\n");
  return (
    <div className="mt-2 rounded-lg border p-2 space-y-1.5" style={{ borderColor: due ? "#A78BFA88" : "var(--border)", backgroundColor: due ? "#A78BFA10" : "transparent" }}>
      <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>File: <b>{p.media_name}</b> (on your computer)</div>
      {p.targets.filter(t => p.results[t]?.status === "manual").map(t => (
        <div key={t} className="flex flex-wrap items-center gap-1.5">
          {t === "youtube" ? <>
            <Btn small ghost color={YT} onClick={() => copy("yt", ytText)}>{copied === "yt" ? "Copied ✓" : "Copy title + description"}</Btn>
            <a href="https://www.youtube.com/upload" target="_blank" rel="noreferrer" className="text-xs px-3 py-1.5 rounded-lg font-semibold" style={{ backgroundColor: YT, color: "#0b0b0b" }}>Open YouTube upload</a>
          </> : <>
            <Btn small ghost color={IGC} onClick={() => copy("ig", p.caption)}>{copied === "ig" ? "Copied ✓" : "Copy caption"}</Btn>
            <a href="https://www.instagram.com/" target="_blank" rel="noreferrer" className="text-xs px-3 py-1.5 rounded-lg font-semibold" style={{ backgroundColor: IGC, color: "#0b0b0b" }}>Open Instagram</a>
          </>}
          <Btn small ghost color="#22c55e" onClick={() => markDone(t)}>Mark posted</Btn>
        </div>
      ))}
    </div>
  );
}
