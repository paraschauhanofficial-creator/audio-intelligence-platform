"use client";
// Plugins — every NOKASHI plugin, free and paid, for every signed-in user (catalogue: src/lib/plugins.ts).
// Downloads go through /api/plugins/download, which serves the newest installer for Windows or macOS.
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plug, Download, Apple, Monitor, CheckCircle2, ArrowRight, Cable, Sparkles, ShieldCheck, Info, X, SlidersHorizontal, Gauge, Waves, Repeat } from "lucide-react";
import Navbar from "@/components/Navbar";
import VersionTag from "@/components/VersionTag";
import LinkMock from "@/components/plugins/LinkMock";
import { supabase } from "@/lib/supabase";
import { PLUGINS, OS_LABEL, OS_NOTE, type Plugin, type PluginOS } from "@/lib/plugins";
import type { EngineId } from "@/lib/versions";

const TEAL = "#2DD4BF";
const ICON: Record<string, React.ElementType> = { link: Cable, eq: SlidersHorizontal, comp: Gauge, space: Waves, echo: Repeat };

export default function PluginsPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}

function detectOS(): PluginOS | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  if (/Mac OS X|Macintosh/i.test(ua) && !/iPhone|iPad/i.test(ua)) return "mac";
  if (/Windows/i.test(ua)) return "windows";
  return null;
}

function Inner() {
  const router = useRouter(), params = useSearchParams();
  const [tab, setTab] = useState<"all" | "free" | "paid">("all");
  const [os, setOs] = useState<PluginOS | null>(null);
  const [notice, setNotice] = useState<string>("");
  useEffect(() => { supabase.auth.getUser().then(({ data: { user } }) => { if (!user) router.push("/login"); }); }, [router]);
  useEffect(() => {
    setOs(detectOS()); // eslint-disable-line react-hooks/set-state-in-effect
    const soon = params.get("soon") ?? params.get("unavailable");
    if (soon) setNotice(`The ${OS_LABEL[soon as PluginOS] ?? soon} installer is being prepared — check back soon.`);
  }, [params]);
  const installed = params.get("installed");
  const list = useMemo(() => PLUGINS.filter(p => tab === "all" || (tab === "free" ? p.price === 0 : p.price > 0)), [tab]);
  const counts = { all: PLUGINS.length, free: PLUGINS.filter(p => p.price === 0).length, paid: PLUGINS.filter(p => p.price > 0).length };

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <Navbar accentColor={TEAL} />
      <main className="max-w-6xl mx-auto px-4 sm:px-6 md:px-8 pt-24 pb-16">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: TEAL }}>NOKASHI Plugins</p>
            <h1 className="text-3xl font-extrabold tracking-tight mt-1 flex items-center gap-2"><Plug size={26} style={{ color: TEAL }} />Plugins</h1>
            <p className="text-sm mt-1 max-w-2xl" style={{ color: "var(--text-muted)" }}>
              Plugins for your DAW that connect it to NOKASHI. Download, install, and they show up in Pro Tools, Logic, Ableton, FL Studio, Cubase and every other DAW.
            </p>
          </div>
          <div className="ml-auto flex rounded-xl border p-1 gap-1" style={{ borderColor: "var(--border)", background: "var(--surface)" }} role="tablist">
            {(["all", "free", "paid"] as const).map(k => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="h-8 px-3 rounded-lg text-[12.5px] font-semibold capitalize"
                style={tab === k ? { background: `${TEAL}1f`, color: TEAL } : { color: "var(--text-muted)" }}>{k} <span className="opacity-70">{counts[k]}</span></button>
            ))}
          </div>
        </div>

        {installed && (
          <div className="mt-6 rounded-2xl border p-4 sm:p-5 flex gap-3" style={{ borderColor: `${TEAL}55`, background: `${TEAL}10` }}>
            <CheckCircle2 size={20} className="shrink-0 mt-0.5" style={{ color: TEAL }} />
            <div className="text-[13.5px]">
              <p className="font-bold">NOKASHI Link is installed — three steps to go live</p>
              <ol className="list-decimal ml-5 mt-1.5 space-y-0.5" style={{ color: "var(--text-muted)" }}>
                <li>Open your DAW and rescan plug-ins if it asks.</li>
                <li>Put <b style={{ color: "var(--text)" }}>NOKASHI Link</b> as the last insert on your master.</li>
                <li>Open the plugin window, sign in once, and press play — Mix Doctor Live connects by itself.</li>
              </ol>
            </div>
          </div>
        )}
        {notice && (
          <div className="mt-6 rounded-xl border px-4 py-3 flex items-center gap-2 text-[13px]" style={{ borderColor: "#F0A50066", background: "#F0A50012", color: "#F0A500" }}>
            <Info size={16} />{notice}<button onClick={() => setNotice("")} className="ml-auto" aria-label="Close"><X size={15} /></button>
          </div>
        )}

        <div className="mt-8 flex flex-col gap-6">
          {list.map(p => <PluginCard key={p.id} p={p} os={os} />)}
          {tab === "paid" && counts.paid === 0 && (
            <div className="rounded-2xl border border-dashed p-10 text-center" style={{ borderColor: "var(--border)" }}>
              <Sparkles size={26} className="mx-auto" style={{ color: "#F0A500" }} />
              <p className="font-bold mt-3">Paid plugins are on the way</p>
              <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>They&apos;ll appear here the day they launch. NOKASHI Link is free for everyone.</p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function PluginCard({ p, os }: { p: Plugin; os: PluginOS | null }) {
  const free = p.price === 0;
  const order = os ? [os, ...p.os.filter(o => o !== os)] : p.os;
  return (
    <section className="rounded-3xl border overflow-hidden" style={{ background: "var(--surface)", borderColor: `${p.color}40`, boxShadow: `0 0 60px -30px ${p.color}66` }} aria-label={p.name}>
      <div className="h-[2px]" style={{ background: `linear-gradient(90deg, transparent, ${p.color}, transparent)` }} />
      <div className="p-5 sm:p-7 grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="flex items-start gap-4">
            <span className="w-14 h-14 rounded-2xl grid place-items-center shrink-0" style={{ background: `${p.color}1f`, border: `1px solid ${p.color}40`, color: p.color }}>{(() => { const I = ICON[p.id] ?? Cable; return <I size={26} />; })()}</span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-2xl font-bold tracking-tight">{p.name}</h2>
                <VersionTag id={p.id as EngineId} color={p.color} />
                <span className="text-[11px] font-bold uppercase tracking-[0.14em] px-2 py-0.5 rounded-full"
                  style={free ? { background: "#22c55e1f", color: "#22c55e", border: "1px solid #22c55e55" } : { background: "#F0A5001f", color: "#F0A500", border: "1px solid #F0A50055" }}>
                  {free ? "Free" : `₹${p.price.toLocaleString("en-IN")}`}
                </span>
              </div>
              <p className="text-[13px] font-semibold mt-0.5" style={{ color: p.color }}>{p.tagline}</p>
            </div>
          </div>
          {/* how it looks in the DAW */}
          <div className="mt-5">
            {p.id === "link" ? <LinkMock /> : p.image ? (
              // the real plugin window, captured from the build
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.image} alt={`${p.name} plugin window`} width={780} height={470} loading="lazy"
                className="w-full h-auto rounded-xl block" style={{ border: "1px solid #3a3a3a", boxShadow: "0 30px 60px -30px rgba(0,0,0,.8)" }} />
            ) : null}
          </div>

          <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] mt-5" style={{ color: "var(--text-muted)" }}>Works in</p>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {p.daws.map(d => <span key={d} className="text-[11.5px] px-2.5 py-1 rounded-full border" style={{ borderColor: "var(--border)", color: "var(--text)" }}>{d}</span>)}
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {p.formats.map(f => <span key={f} className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md" style={{ background: `${p.color}14`, color: p.color }}>{f}</span>)}
          </div>
        </div>

        <div className="min-w-0 flex flex-col gap-3">
          <div className="rounded-2xl border p-4" style={{ borderColor: "var(--border)", background: "var(--background)" }}>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--text-muted)" }}>Download {free && "· free"}</p>
            <div className="flex flex-col gap-2 mt-3">
              {order.map((o, i) => (
                <a key={o} href={`/api/plugins/download?id=${p.id}&os=${o}`} className="rounded-xl px-4 py-3 flex items-center gap-3 border transition-colors"
                  style={i === 0 ? { background: p.color, color: "#032024", borderColor: p.color } : { borderColor: "var(--border)", color: "var(--text)" }}>
                  {o === "mac" ? <Apple size={20} /> : <Monitor size={20} />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-bold">Download for {OS_LABEL[o]}{i === 0 && os === o ? " · your computer" : ""}</span>
                    <span className="block text-[11.5px] opacity-80 truncate">{OS_NOTE[o]}</span>
                  </span>
                  <Download size={17} className="shrink-0" />
                </a>
              ))}
            </div>
            <p className="text-[11.5px] mt-3 flex gap-1.5" style={{ color: "var(--text-muted)" }}><ShieldCheck size={14} className="shrink-0 mt-px" />{p.id === "link" ? "Audio passes through untouched. Nothing is uploaded — the analysis runs on your computer." : "One free installer for every NOKASHI plugin — tick the ones you want."}</p>
          </div>

          <div className="rounded-2xl border p-4" style={{ borderColor: "var(--border)" }}>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--text-muted)" }}>Set up in 3 steps</p>
            <ol className="mt-2.5 flex flex-col gap-2.5">
              {(p.id === "link" ? [
                ["Install", "Run the installer — it puts every format in the right folder for your DAWs."],
                ["Insert", "Open your DAW, rescan if asked, and put NOKASHI Link last on the master."],
                ["Play", "Open the plugin window and sign in once. Press play — it connects by itself."],
              ] : [
                ["Install", "Run the NOKASHI Plugins installer and keep " + p.name + " ticked."],
                ["Insert", "Rescan plug-ins in your DAW and insert " + p.name + " on any track, bus or the master."],
                ["Mix", "Same sound as in the NOKASHI DAW — double-click any knob to reset it."],
              ]).map(([t, d], i) => (
                <li key={t} className="flex gap-3">
                  <span className="w-6 h-6 rounded-full grid place-items-center text-[11px] font-bold shrink-0" style={{ background: `${p.color}1f`, color: p.color }}>{i + 1}</span>
                  <span className="text-[12.5px]"><b>{t}.</b> <span style={{ color: "var(--text-muted)" }}>{d}</span></span>
                </li>
              ))}
            </ol>
            <details className="mt-3 text-[12px]" style={{ color: "var(--text-muted)" }}>
              <summary className="cursor-pointer font-semibold" style={{ color: "var(--text)" }}>Install help</summary>
              <ul className="mt-2 list-disc ml-4 space-y-1">
                <li><b>Windows:</b> if SmartScreen shows “Windows protected your PC”, click <i>More info → Run anyway</i>.</li>
                <li><b>macOS:</b> if it says the installer can&apos;t be opened, right-click it → <i>Open</i>, or allow it in System Settings → Privacy &amp; Security.</li>
                <li><b>Pro Tools:</b> the AAX version is under the master fader&apos;s inserts → <i>Sound Field</i>.</li>
                <li><b>Browser tab instead:</b> open Mix Doctor → Live from your DAW; once NOKASHI Link has connected here, it connects by itself next time.</li>
              </ul>
            </details>
          </div>

          {p.opens && (
            <a href={p.opens.href} className="h-11 rounded-xl border flex items-center justify-center gap-2 text-[13.5px] font-bold" style={{ borderColor: `${p.color}66`, color: p.color }}>
              {p.opens.label}<ArrowRight size={15} />
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
