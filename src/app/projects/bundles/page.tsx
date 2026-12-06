"use client";
// Bundles — sample packs, one shots, drum kits and presets from NOKASHI STUDIOS. Coming soon (every user can see it).
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Package, Disc3, Drum, AudioWaveform, SlidersHorizontal, Bell, ArrowRight, Cable } from "lucide-react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { supabase } from "@/lib/supabase";

const PINK = "#F472B6";
const KINDS = [
  { title: "Sample packs", desc: "Loops, melodies and textures cut from NOKASHI sessions — key- and tempo-labelled, ready to drop in.", Icon: Disc3, color: "#A78BFA" },
  { title: "One shots", desc: "Single hits — drums, FX, vocal chops and instruments, mixed and level-matched.", Icon: AudioWaveform, color: "#2DD4BF" },
  { title: "Drum kits", desc: "Kicks, snares, hats and percussion for Indian and Western genres, tuned and labelled.", Icon: Drum, color: "#F0A500" },
  { title: "Presets", desc: "Settings for NOKASHI EQ, Comp, Space and Echo — vocal chains, mix-bus glue and more.", Icon: SlidersHorizontal, color: "#00B7FF" },
];

export default function BundlesPage() {
  const router = useRouter();
  useEffect(() => { supabase.auth.getUser().then(({ data: { user } }) => { if (!user) router.push("/login"); }); }, [router]);
  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <Navbar accentColor={PINK} />
      <main className="max-w-6xl mx-auto px-4 sm:px-6 md:px-8 pt-24 pb-16">
        <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: PINK }}>NOKASHI Tools</p>
        <h1 className="text-3xl font-extrabold tracking-tight mt-1 flex items-center gap-2"><Package size={26} style={{ color: PINK }} />Bundles
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] px-2.5 py-1 rounded-full ml-1" style={{ background: `${PINK}1f`, color: PINK, border: `1px solid ${PINK}55` }}>Coming soon</span>
        </h1>
        <p className="text-sm mt-1 max-w-2xl" style={{ color: "var(--text-muted)" }}>
          Sample packs, one shots, drum kits and presets made by NOKASHI STUDIOS — free and paid. We&apos;re putting the first bundles together now.
        </p>

        <div className="mt-8 grid sm:grid-cols-2 gap-4">
          {KINDS.map(k => (
            <section key={k.title} className="rounded-2xl border p-5 relative overflow-hidden" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label={k.title}>
              <div className="absolute top-0 left-6 right-6 h-[2px] rounded-full" style={{ background: `linear-gradient(90deg, transparent, ${k.color}, transparent)`, opacity: 0.6 }} />
              <div className="flex items-start gap-3">
                <span className="w-11 h-11 rounded-xl grid place-items-center shrink-0" style={{ background: `${k.color}1a`, border: `1px solid ${k.color}40`, color: k.color }}><k.Icon size={21} /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="font-bold text-[16px]">{k.title}</h2>
                    <span className="ml-auto text-[10px] font-bold uppercase tracking-[0.14em] px-2 py-0.5 rounded-full" style={{ color: "var(--text-muted)", border: "1px solid var(--border)" }}>Soon</span>
                  </div>
                  <p className="text-[13px] mt-1 leading-relaxed" style={{ color: "var(--text-muted)" }}>{k.desc}</p>
                </div>
              </div>
              {/* empty slots where bundles will appear */}
              <div className="grid grid-cols-3 gap-2 mt-4">
                {[0, 1, 2].map(i => <div key={i} className="aspect-square rounded-lg border border-dashed" style={{ borderColor: "var(--border)", background: `${k.color}08` }} />)}
              </div>
            </section>
          ))}
        </div>

        <div className="mt-6 rounded-2xl border p-5 flex flex-col sm:flex-row sm:items-center gap-3" style={{ borderColor: `${PINK}44`, background: `${PINK}0d` }}>
          <Bell size={20} style={{ color: PINK }} className="shrink-0" />
          <p className="text-[13.5px] flex-1">You&apos;ll get a <b>What&apos;s new</b> notification the day the first bundles are out.</p>
          <Link href="/projects/plugins" className="h-10 px-4 rounded-xl border inline-flex items-center gap-2 text-[13px] font-bold shrink-0" style={{ borderColor: "#2DD4BF66", color: "#2DD4BF" }}>
            <Cable size={15} />Free plugins now<ArrowRight size={14} />
          </Link>
        </div>
      </main>
    </div>
  );
}
