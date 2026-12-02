"use client";
// /projects/artists — your artist profile, the artists you follow, and search.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Star, Plus, Trash2, UserRound } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { GrowShell, Card, Btn, Empty, Notice, Label, Avatar } from "@/components/grow/ui";
import { api } from "@/lib/music/client";
import { fmtNum } from "@/lib/music/types";

const ACCENT = "#F472B6";

interface WatchRow { id: string; name: string; image: string | null; is_me: boolean; genre: string | null }
interface Hit { name: string; image?: string; fans?: number; deezerId?: number; itunesId?: number; genre?: string }

export default function ArtistsPage() {
  return (
    <GrowShell accent={ACCENT} title="Artists"
      subtitle="Your profile, the artists you follow, and what to do next to get heard.">
      {uid => <Artists uid={uid} />}
    </GrowShell>
  );
}

function Artists({ uid }: { uid: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<WatchRow[] | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [err, setErr] = useState("");

  const load = async () => {
    const { data, error } = await supabase.from("artist_watch").select("id,name,image,is_me,genre").eq("user_id", uid).order("created_at", { ascending: true });
    if (error) { setTableMissing(/relation|does not exist|schema cache/i.test(error.message)); setRows([]); return; }
    setRows(data as WatchRow[]);
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const search = async () => {
    if (q.trim().length < 2) return;
    setSearching(true); setErr("");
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
    if (error) { setErr(error.message); return; }
    router.push(`/projects/artists/${data.id}`);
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

  const me = rows?.find(r => r.is_me);
  const others = rows?.filter(r => !r.is_me) ?? [];

  return (
    <div className="space-y-5">
      {tableMissing && (
        <Notice>The artist tables aren't in Supabase yet. Run <b>supabase/grow-module.sql</b> once in Supabase → SQL Editor, then reload.</Notice>
      )}

      {/* Search */}
      <Card>
        <Label>Find an artist</Label>
        <form onSubmit={e => { e.preventDefault(); search(); }} className="flex gap-2">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Artist name — e.g. your own artist name"
            className="flex-1 rounded-lg px-3 py-2 text-sm border outline-none"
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
                  <Btn small color={ACCENT} onClick={() => track(h, false)} title="Follow this artist's growth"><Plus size={12} /> Track</Btn>
                  {!tableMissing && <Btn small ghost color="#FBBF24" onClick={() => track(h, true)} title="Set as your own artist profile"><Star size={12} /> This is me</Btn>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Me */}
      <div>
        <h2 className="text-lg font-bold mb-2">My artist profile</h2>
        {me ? (
          <button onClick={() => router.push(`/projects/artists/${me.id}`)} className="w-full text-left">
            <Card className="flex items-center gap-4 hover:opacity-90 transition" style={{ borderColor: "#FBBF2466" }}>
              <Avatar src={me.image ?? undefined} size={64} />
              <div className="flex-1">
                <div className="text-xl font-bold">{me.name}</div>
                <div className="text-sm" style={{ color: "var(--text-muted)" }}>Your numbers, growth and next steps →</div>
              </div>
              <Star size={18} style={{ color: "#FBBF24" }} />
            </Card>
          </button>
        ) : (
          <Card>
            <div className="flex items-center gap-3">
              <UserRound size={22} style={{ color: ACCENT }} />
              <div className="text-sm" style={{ color: "var(--text-muted)" }}>
                Search your artist name above and press <b>This is me</b>. Then link your YouTube channel and Instagram to see everything in one place.
              </div>
            </div>
          </Card>
        )}
      </div>

      {/* Watchlist */}
      <div>
        <h2 className="text-lg font-bold mb-2">Artists you track</h2>
        {rows === null ? <Empty>Loading…</Empty> : others.length === 0 ? (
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
