// How NOKASHI Link looks as an insert in the DAW: the host's plugin header (track, slot, preset, bypass)
// around the plugin window, which shows Mix Doctor Live for the master. Pure CSS — moving meters, playhead
// and song map — so the Plugins page shows the real feel without loading any audio.
"use client";

const TEAL = "#2DD4BF", OK = "#22C55E", AMBER = "#F0A500";
const BANDS: [string, number, string][] = [["Sub", 72, OK], ["Bass", 88, OK], ["Low mid", 64, AMBER], ["Mid", 81, OK], ["Presence", 77, OK], ["Air", 58, AMBER]];
const SYSTEMS: [string, string][] = [["Theatre", "9.1"], ["2.1", "8.7"], ["Sub", "8.9"], ["Car", "8.2"], ["Car + sub", "8.5"], ["Phone", "7.6"]];

function Ring({ value, label, color }: { value: number; label: string; color: string }) {
  const r = 26, c = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <svg width="64" height="64" viewBox="0 0 64 64" className="shrink-0" aria-hidden>
        <circle cx="32" cy="32" r={r} fill="none" stroke="#0E3A40" strokeWidth="6" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${(c * value) / 10} ${c}`} transform="rotate(-90 32 32)" />
        <text x="32" y="37" textAnchor="middle" fontSize="16" fontWeight="800" fill="#E3FBF7">{value.toFixed(1)}</text>
      </svg>
      <div className="min-w-0">
        <p className="text-[9px] font-bold uppercase tracking-[0.14em] truncate" style={{ color }}>{label}</p>
        <p className="text-[10px] truncate" style={{ color: "#86B5AF" }}>out of 10 · live</p>
      </div>
    </div>
  );
}

export default function LinkMock() {
  return (
    <div className="nk-mock rounded-xl overflow-hidden select-none" aria-label="NOKASHI Link plugin window in a DAW" role="img"
      style={{ border: "1px solid #3a3a3a", boxShadow: "0 30px 60px -30px rgba(0,0,0,.8), 0 0 0 1px rgba(0,0,0,.4)", fontFamily: "var(--font-body, system-ui)" }}>
      <style>{`
        @keyframes nkBar { 0%,100% { transform: scaleY(var(--a)); } 50% { transform: scaleY(var(--b)); } }
        @keyframes nkMeter { 0%,100% { width: var(--a); } 40% { width: var(--b); } 70% { width: var(--c); } }
        @keyframes nkHead { from { left: 22%; } to { left: 78%; } }
        @keyframes nkPulse { 0%,100% { opacity: 1; } 50% { opacity: .35; } }
        .nk-mock .bar { transform-origin: bottom; animation: nkBar 1.6s ease-in-out infinite; }
        .nk-mock .meter { animation: nkMeter 1.3s ease-in-out infinite; }
        .nk-mock .head { animation: nkHead 14s linear infinite; }
        .nk-mock .pulse { animation: nkPulse 1.4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .nk-mock .bar, .nk-mock .meter, .nk-mock .head, .nk-mock .pulse { animation: none; } }
      `}</style>

      {/* the DAW's own plugin header */}
      <div className="flex items-center gap-1.5 px-2 py-1.5 text-[10px]" style={{ background: "linear-gradient(#4a4a4a,#383838)", color: "#ddd", borderBottom: "1px solid #222" }}>
        <span className="px-1.5 py-0.5 rounded-sm" style={{ background: "#2a2a2a", border: "1px solid #1c1c1c" }}>Track</span>
        <span className="px-1.5 py-0.5 rounded-sm font-semibold truncate" style={{ background: "#202020", border: "1px solid #111", color: "#fff" }}>Master 1</span>
        <span className="px-1.5 py-0.5 rounded-sm truncate hidden sm:inline" style={{ background: "#202020", border: "1px solid #111" }}>NOKASHI Link</span>
        <span className="ml-auto px-1.5 py-0.5 rounded-sm" style={{ background: "#2a2a2a", border: "1px solid #1c1c1c" }}>&lt;factory default&gt;</span>
        <span className="px-1.5 py-0.5 rounded-sm" style={{ background: "#2a2a2a", border: "1px solid #1c1c1c" }}>BYPASS</span>
      </div>

      {/* the plugin window: Mix Doctor Live */}
      <div className="p-3 sm:p-4" style={{ background: "radial-gradient(120% 100% at 100% 0%, #0B3036 0%, #03171A 60%)", color: "#E3FBF7" }}>
        {/* top: link status + what the DAW reports */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10.5px]">
          <span className="flex items-center gap-1.5 font-bold" style={{ color: TEAL }}><span className="pulse w-2 h-2 rounded-full" style={{ background: TEAL }} />NOKASHI LINK · LIVE</span>
          <span style={{ color: "#86B5AF" }}>Pro Tools · <b style={{ color: "#E3FBF7" }}>Wallah Habibi</b></span>
          <span className="ml-auto flex items-center gap-1.5 font-mono">
            <span className="px-1.5 py-0.5 rounded" style={{ background: "#0B3036" }}>105 BPM</span>
            <span className="px-1.5 py-0.5 rounded" style={{ background: "#0B3036" }}>4/4</span>
            <span className="px-1.5 py-0.5 rounded hidden sm:inline" style={{ background: "#0B3036" }}>▶ 01:42.3</span>
            <span className="px-1.5 py-0.5 rounded hidden sm:inline" style={{ background: "#2DD4BF22", color: TEAL }}>⟳ Loop 1:30–1:58</span>
          </span>
        </div>

        {/* scores + spectrum */}
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-3 mt-3">
          <div className="rounded-lg p-2.5 flex flex-col gap-2" style={{ background: "#072529", border: "1px solid #15474D" }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] font-bold uppercase tracking-[0.14em]" style={{ color: "#86B5AF" }}>Genre</span>
              <span className="flex items-center gap-1 text-[10.5px] font-semibold px-2 py-1 rounded-md" style={{ background: "#0B3036", border: "1px solid #15474D" }}>Hip Hop <span style={{ color: TEAL }}>▾</span></span>
            </div>
            <Ring value={8.6} label="Industry standard" color={OK} />
            <p className="text-[9.5px] leading-snug" style={{ color: "#86B5AF" }}>Release-ready for <b style={{ color: "#E3FBF7" }}>Hip Hop</b> · top fix: low mids +1.5 dB</p>
          </div>
          <div className="rounded-lg p-2.5 flex flex-col" style={{ background: "#072529", border: "1px solid #15474D" }}>
            <p className="text-[9px] font-bold uppercase tracking-[0.14em]" style={{ color: "#86B5AF" }}>Frequency balance vs genre</p>
            <div className="flex-1 flex items-end gap-1.5 mt-2 min-h-[78px]">
              {BANDS.map(([n, v, c], i) => (
                <div key={n} className="flex-1 flex flex-col items-center gap-1 min-w-0 h-full justify-end">
                  <div className="w-full rounded-t-sm bar" style={{ height: `${v}%`, background: `linear-gradient(${c}, ${c}55)`, ["--a" as string]: "0.92", ["--b" as string]: String(0.7 + (i % 3) * 0.1), animationDelay: `${i * 0.17}s` }} />
                  <span className="text-[8px] truncate w-full text-center" style={{ color: "#86B5AF" }}>{n}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* loudness + six systems */}
        <div className="grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-3 mt-3">
          <div className="rounded-lg p-2.5" style={{ background: "#072529", border: "1px solid #15474D" }}>
            {[["Short-term", "−9.8 LUFS", ["62%", "74%", "68%"]], ["True peak", "−1.0 dBTP", ["80%", "88%", "84%"]]].map(([l, v, w]) => (
              <div key={l as string} className="mb-1.5 last:mb-0">
                <div className="flex justify-between text-[9.5px]"><span style={{ color: "#86B5AF" }}>{l as string}</span><span className="font-mono font-semibold">{v as string}</span></div>
                <div className="h-1.5 rounded-full mt-1 overflow-hidden" style={{ background: "#0E3A40" }}>
                  <div className="meter h-full rounded-full" style={{ background: `linear-gradient(90deg, ${OK}, ${AMBER})`, ["--a" as string]: (w as string[])[0], ["--b" as string]: (w as string[])[1], ["--c" as string]: (w as string[])[2] }} />
                </div>
              </div>
            ))}
          </div>
          <div className="rounded-lg p-2.5" style={{ background: "#072529", border: "1px solid #15474D" }}>
            <p className="text-[9px] font-bold uppercase tracking-[0.14em]" style={{ color: "#86B5AF" }}>How it plays on</p>
            <div className="grid grid-cols-3 gap-1.5 mt-1.5">
              {SYSTEMS.map(([n, s]) => (
                <div key={n} className="rounded px-1.5 py-1 flex items-center justify-between gap-1" style={{ background: "#0B3036" }}>
                  <span className="text-[8.5px] truncate" style={{ color: "#86B5AF" }}>{n}</span>
                  <span className="text-[10px] font-bold font-mono" style={{ color: Number(s) >= 8 ? OK : AMBER }}>{s}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* whole-song map with the DAW playhead */}
        <div className="rounded-lg p-2.5 mt-3" style={{ background: "#072529", border: "1px solid #15474D" }}>
          <div className="flex justify-between text-[9px]"><span className="font-bold uppercase tracking-[0.14em]" style={{ color: "#86B5AF" }}>Whole song</span><span style={{ color: TEAL }}>replay only the part you fixed</span></div>
          <div className="relative h-7 mt-1.5 flex items-end gap-[2px]">
            {Array.from({ length: 64 }, (_, i) => {
              const h = 30 + Math.round(55 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11)));
              const fixed = i >= 20 && i < 30;
              return <div key={i} className="flex-1 rounded-[1px]" style={{ height: `${h}%`, background: fixed ? TEAL : "#1F5A61" }} />;
            })}
            <div className="head absolute top-[-3px] bottom-[-3px] w-[2px] rounded" style={{ background: "#fff", boxShadow: `0 0 8px ${TEAL}` }} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2.5 text-[9.5px]" style={{ color: "#86B5AF" }}>
          <span>Audio passes through · 0 ms latency</span>
          <span>Stereo · 48 kHz</span>
          <span className="ml-auto font-mono" style={{ color: TEAL }}>NOKASHI Link v1.0</span>
        </div>
      </div>
    </div>
  );
}
