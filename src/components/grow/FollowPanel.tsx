"use client";
// Follow panel (inside Artist Home) — find artists, set "This is me", and the artists you track.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Star, Plus, Trash2, UserRound } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Card, Btn, Empty, Notice, Label, Avatar } from "@/components/grow/ui";
import { P } from "./theme";
import { api } from "@/lib/music/client";
import { fmtNum } from "@/lib/music/types";

const ACCENT = P.accent;

interface WatchRow { id: string; name: string; image: string | null; is_me: boolean; genre: string | null }
interface Hit { name: string; image?: string; fans?: number; deezerId?: number; itunesId?: number; genre?: string }

export function FollowPanel({ uid, onMe, onboarding }: { uid: string; onMe?: (id: string) => void; onboarding?: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState<WatchRow[] | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [err, setErr] = useState("");
  const [tried, setTried] = useState(false);   // a search has run (found or not)

  const load = async () => {
    const { data, error } = await supabase.from("artist_watch").select("id,name,image,is_me,genre").eq("user_id", uid).order("created_at", { ascending: true });
    if (error) { setTableMissing(/relation|does not exist|schema cache/i.test(error.message)); setRows([]); return; }
    setRows(data as WatchRow[]);
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const search = async () => {
    if (q.trim().length < 2) return;
    setSearching(true); setErr(""); setTried(true);
    try { setHits((await api<{ hits: Hit[] }>(`/api/music/search?q=${encodeURIComponent(q.trim())}`)).hits); }
    catch (e) { setErr((e as Error).message); }
    finally { setSearching(false); }
  };

  const track = async (h: Hit, me: boolean) => {
    setErr("");
    if (me) await supabase.from("artist_watch").update({ is_me: false }).eq("user_id", uid).eq("is_me", true);
    const { data, error } = await supabase.from("artist_watch").insert({
      user_id: uid, name: h.name, image: h.image ?? null, is_me: me, genre: h.genre ?? null,
      deezer_id: h.deezerId ?? null, itunes_id: h.itunesId ?? null,
    }).select("id").single();
    if (error) { setErr(/relation|schema cache/.test(error.message) ? "Run supabase/grow-module.sql in Supabase first." : error.message); return; }
    if (me) { onMe?.(data.id); return; }
    setHits(null); setQ(""); load();
  };

  const view = (h: Hit) => {
    const p = new URLSearchParams({ name: h.name });
    if (h.deezerId) p.set("deezer", String(h.deezerId));
    if (h.itunesId) p.set("itunes", String(h.itunesId));
    router.push(`/projects/artists/view?${p}`);
  };

  const remove = async (r: WatchRow) => {
    if (!window.confirm(`Stop tracking ${r.name}? Its growth history is deleted too.`)) return;
    await supabase.from("artist_watch").delete().eq("id", r.id);
    load();
  };

  const others = rows?.filter(r => !r.is_me) ?? [];

  return (
    <div className="space-y-5">
      {tableMissing && !onboarding && (
        <Notice>The artist tables aren't in Supabase yet. Run <b>supabase/grow-module.sql</b> once in Supabase → SQL Editor, then reload.</Notice>
      )}

      {/* Search */}
      <Card>
        <Label>{onboarding ? "Search your artist name, then press This is me" : "Find an artist to follow"}</Label>
        <form onSubmit={e => { e.preventDefault(); search(); }} className="flex gap-2">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={onboarding ? "Your artist name, as on Spotify / Apple Music" : "Artist name"}
            className="flex-1 min-w-0 rounded-lg px-3 py-2 text-sm border outline-none"
            style={{ backgroundColor: "var(--background)", borderColor: "var(--border)", color: "var(--text)" }} />
          <Btn type="submit" color={ACCENT} disabled={searching}><Search size={14} /> {searching ? "Searching…" : "Search"}</Btn>
        </form>
        {err && <div className="mt-2"><Notice color="#f43f5e">{err}</Notice></div>}
        {hits && (
          <div className="mt-3 grid sm:grid-cols-2 gap-2">
            {hits.length === 0 && <Empty>No artists found. Check the spelling, or the artist may not be on streaming yet.</Empty>}
            {hits.map(h => (
              <div key={`${h.name}-${h.deezerId ?? h.itunesId}`} className="flex items-center gap-3 rounded-xl border p-2.5" style={{ borderColor: "var(--border)" }}>
                <Avatar src={h.image} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold truncate">{h.name}</div>
                  <div className="text-xs" style={{ color: "var(--text-muted)" }}>{[h.genre, h.fans != null ? `${fmtNum(h.fans)} Deezer fans` : null].filter(Boolean).join(" · ") || "—"}</div>
                </div>
                <div className="flex flex-col gap-1">
                  <Btn small ghost color={ACCENT} onClick={() => view(h)}>View</Btn>
                </div>
                <div className="flex flex-col gap-1">
                  {onboarding
                    ? <Btn small color={ACCENT} onClick={() => track(h, true)} title="Set as your own artist profile"><Star size={12} /> This is me</Btn>
                    : <Btn small color={ACCENT} onClick={() => track(h, false)} title="Follow this artist's growth"><Plus size={12} /> Follow</Btn>}
                </div>
              </div>
            ))}
          </div>
        )}
        {onboarding && tried && q.trim().length >= 2 && (
          // new artists who aren't on streaming yet: start from the name and add links by hand
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-dashed p-2.5" style={{ borderColor: "var(--border)" }}>
            <span className="text-xs flex-1 min-w-[12rem]" style={{ color: "var(--text-muted)" }}>Not in the list? Set up your artist home as <b style={{ color: "var(--text)" }}>{q.trim()}</b> and add your YouTube, Instagram and Spotify links yourself.</span>
            <Btn small color={ACCENT} onClick={() => track({ name: q.trim() } as Hit, true)}><Star size={12} /> Set up as {q.trim().length > 18 ? q.trim().slice(0, 18) + "…" : q.trim()}</Btn>
          </div>
        )}
      </Card>

      {/* Watchlist */}
      <div>
        
        {onboarding ? null : rows === null ? <Empty>Loading…</Empty> : others.length === 0 ? (
          <Card><Empty>Track artists in your lane to compare growth and see what&apos;s working for them. Tip: open any artist from the Trending page.</Empty></Card>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {others.map(r => (
              <Card key={r.id} className="flex items-center gap-3">
                <button onClick={() => router.push(`/projects/artists/${r.id}`)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                  <Avatar src={r.image ?? undefined} />
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{r.name}</div>
                    <div className="text-xs" style={{ color: "var(--text-muted)" }}>{r.genre ?? "Open →"}</div>
                  </div>
                </button>
                <button onClick={() => remove(r)} title="Stop tracking" className="p-1.5 rounded-md opacity-60 hover:opacity-100"><Trash2 size={14} /></button>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
