"use client";

import { useRouter } from "next/navigation";
import { ArrowRight, Sparkles, Wrench, Zap } from "lucide-react";

const ACCENT = "#00B7FF";
type Kind = "new" | "improved" | "fixed";
type Entry = { title: string; kind: Kind; points: string[]; link?: { label: string; href: string } };
type Release = { date: string; title: string; entries: Entry[] };

const KIND: Record<Kind, { label: string; color: string; Icon: React.ElementType }> = {
  new: { label: "New", color: "#22C55E", Icon: Sparkles },
  improved: { label: "Improved", color: ACCENT, Icon: Zap },
  fixed: { label: "Fixed", color: "#F59E0B", Icon: Wrench },
};

// ── Newest first. Add a release at the top; the page renders whatever is here. ──
const RELEASES: Release[] = [
  {
    date: "30 November 2026",
    title: "Mix Doctor Live and the playback check",
    entries: [
      {
        title: "Mix Doctor Live — connect your own DAW", kind: "new",
        points: [
          "Route Pro Tools (or Logic, Ableton, FL Studio, Cubase, Studio One, Reaper…) into the page through your interface's loopback or a free virtual cable — step-by-step guides for Windows and Mac.",
          "Your mix is scored live while you work: the industry standard for your genre, the reference match, the six playback systems and the heat map, updating within a second.",
          "A change log shows what each move did to every score; snapshots freeze versions, and one click adds them to your Mix Doctor versions.",
          "Live mode switches the page to a dark petrol-teal theme and shows your DAW, session, artist, tempo, key and input. The session is cached in your browser — the audio never leaves your computer.",
        ],
        link: { label: "Open Mix Doctor", href: "/projects/compare" },
      },
      {
        title: "Whole song: replay only the part you fixed", kind: "new",
        points: [
          "Play your song once and Mix Doctor Live keeps a map of every second of it (numbers only, saved in your browser).",
          "Fix something, play just that part: the page finds where you are, swaps the new reading in for those seconds and recalculates the whole-song score — no export, no full playthrough.",
          "A strip shows which seconds were re-measured and when; before → after for every score, the six systems and each frequency band.",
          "Loop focus: loop a section in your DAW and every pass is one full reading, compared with the pass before or one you pin.",
        ],
        link: { label: "Open Mix Doctor", href: "/projects/compare" },
      },
      {
        title: "Step-by-step improvement and instrument check", kind: "new",
        points: [
          "Step by step: fix the mix from the bottom up — bass, low mids, mids, high mids, highs, super highs — each scored against your genre with its own before → after.",
          "Each step says what's lacking or overpowering, which of your instruments fill that region, what it does on each playback system, and the exact DAW moves.",
          "Instrument check: solo a part, capture a few seconds, and see whether it's a good sound for the job — tone vs a typical sound for that instrument, attack, stereo, level in the mix.",
          "Detects the instrument from your track name or its sound, and shows which instruments fight each other in the same frequencies.",
        ],
        link: { label: "Open Mix Doctor", href: "/projects/compare" },
      },
      {
        title: "NOKASHI Link — a plugin for your master", kind: "new",
        points: [
          "Put NOKASHI Link last on your master: only your mix is measured, nothing else playing on the computer gets in.",
          "Session title, tempo, time signature, playhead and loop come straight from your DAW — the song map knows exactly where you are.",
          "The plugin window shows the full Mix Doctor Live page; a browser tab can connect at the same time.",
          "AAX for Pro Tools, VST3 and AU — build steps are in plugins/nokashi-link/README.md.",
        ],
        link: { label: "Open Mix Doctor", href: "/projects/compare" },
      },
      {
        title: "How your mix sounds on six real systems", kind: "new",
        points: [
          "Home theatre, 2.1 speakers, speakers with a subwoofer, car speakers, car with a subwoofer and phone speakers — each scored out of 10.",
          "See the frequency range your song covers, what each system can play, and what you'll actually hear on it.",
          "For every system: what's missing or lost, a band-by-band view, and the fixes that bring it closest to 10 — plus the fixes that help the most systems at once.",
          "Compare against your reference's scores to see which systems it handles better.",
        ],
        link: { label: "Open Mix Doctor", href: "/projects/compare" },
      },
    ],
  },
  {
    date: "29 November 2026",
    title: "Real plugins in the DAW, and a Vocal Surgeon you can save",
    entries: [
      {
        title: "DAW plugins: EQ, compressor, reverb and delay", kind: "new",
        points: [
          "Graphical EQ on every channel and on the master — drag numbered points over the live spectrum, scroll to change the width.",
          "Compressor with a transfer curve, gain-reduction history, parallel Mix and a sidechain high-pass, plus presets.",
          "NOKASHI Space reverb: Room, Chamber, Plate, Hall, Airy and Cosmic, with size, pre-delay, decay, damping, diffusion and more.",
          "NOKASHI Echo delay: tempo sync with straight, dotted (D) and triplet (T) notes, ping-pong, filters in the feedback loop and analog warmth.",
          "Rev / Dly labels under the send knobs open the plugin windows; sends show in dB and can be pre- or post-fader.",
        ],
        link: { label: "How the DAW works", href: "/projects/help/guide#daw" },
      },
      {
        title: "Tempo, key and time signature in the DAW", kind: "new",
        points: [
          "Shown in the top bar, from the song's analysis or the stems'; anything missing is detected on your computer.",
          "Click to correct (÷2 / ×2 for tempo). The AI's delay locks to the song's tempo, including on stems projects.",
          "Better tempo detection for songs in 3/4.",
        ],
      },
      {
        title: "Vocal Surgeon: save, sections and a better editor", kind: "new",
        points: [
          "Save a session to My projects — takes, reference and every hand edit; changes then save automatically.",
          "Section tool: mark A–B and move it detached (nothing else moves) or glued (the edges stretch to keep it joined).",
          "Reference lane on top: choose the song / beat, the reference singer, the guide or the lead.",
          "Pausing returns to where you started; click anywhere to place the cursor. Taller editor that fits your screen.",
        ],
        link: { label: "Open Vocal Surgeon", href: "/projects/vocal-surgeon" },
      },
      {
        title: "Playback fixes", kind: "fixed",
        points: [
          "Switching takes in Vocal Surgeon no longer leaves the previous one playing, and the reference song stops with the take.",
          "Opening a saved session no longer separates the reference singer again.",
        ],
      },
      {
        title: "Mix Doctor: industry standards and a timeline", kind: "new",
        points: [
          "See which version you're comparing and a score out of 10 against the industry standard for your genre.",
          "Standards guide: where your mix sits per frequency band and in loudness, and what to change to get there.",
          "Timeline of the whole song: busiest and lightest moments, mud, dullness, harshness and kick masking, with tips.",
        ],
        link: { label: "Open Mix Doctor", href: "/projects/compare" },
      },
      {
        title: "Project page redesign", kind: "improved",
        points: [
          "Live progress for every stage, and processing resumes if you close the tab.",
          "Level-matched A/B player, before/after comparison, spectrum and stereo views.",
          "Every upload is cached on your device, so playing it back uses none of your data.",
        ],
      },
    ],
  },
  {
    date: "28 November 2026",
    title: "A rebuilt DAW and genre-aware mastering",
    entries: [
      {
        title: "The DAW", kind: "new",
        points: [
          "Arrange view, channel strips with real meters, a master strip and a Youlean-style loudness panel (BS.1770 / EBU R128).",
          "Master chain: glue compressor, EQ, soft clipper and a true-peak limiter, with Match LUFS.",
          "Your session saves automatically; AI settings are marked in violet and one double-click away.",
        ],
      },
      {
        title: "Aura Mixer and Master", kind: "improved",
        points: [
          "Mixing and mastering adapt to the genre you pick, for both Indian and Western productions.",
          "Every genre lands on streaming loudness (−14 LUFS) with safe true peaks.",
        ],
      },
    ],
  },
];

export default function WhatsNewPage() {
  const router = useRouter();
  return (
    <div className="max-w-3xl">
      <p className="text-sm leading-relaxed mb-8" style={{ color: "var(--text-muted)" }}>
        What we&rsquo;ve shipped lately. Have an idea or found something odd?{" "}
        <button onClick={() => router.push("/projects/help/contact")} className="font-medium" style={{ color: ACCENT }}>Tell us</button>.
      </p>
      <ol className="relative space-y-10">
        {RELEASES.map((r, ri) => (
          <li key={r.date} className="relative pl-6" style={{ borderLeft: "1px solid var(--border)" }}>
            <span className="absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full" style={{ backgroundColor: ri === 0 ? ACCENT : "var(--border)" }} />
            <p className="text-xs font-semibold uppercase tracking-[0.16em]" style={{ color: ri === 0 ? ACCENT : "var(--text-muted)" }}>{r.date}{ri === 0 ? " · latest" : ""}</p>
            <h2 className="text-lg font-semibold mt-1 mb-4" style={{ color: "var(--text)", fontFamily: "var(--font-heading)" }}>{r.title}</h2>
            <div className="space-y-3">
              {r.entries.map(e => {
                const k = KIND[e.kind];
                return (
                  <article key={e.title} className="rounded-xl p-4 md:p-5" style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}>
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full" style={{ color: k.color, backgroundColor: `${k.color}18`, border: `1px solid ${k.color}40` }}>
                        <k.Icon size={10} />{k.label}
                      </span>
                      <h3 className="text-sm font-semibold" style={{ color: "var(--text)" }}>{e.title}</h3>
                    </div>
                    <ul className="space-y-1.5">
                      {e.points.map(p => (
                        <li key={p} className="flex gap-2.5 text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
                          <span className="w-1 h-1 rounded-full mt-2 flex-shrink-0" style={{ backgroundColor: k.color }} />{p}
                        </li>
                      ))}
                    </ul>
                    {e.link && (
                      <button onClick={() => router.push(e.link!.href)} className="inline-flex items-center gap-1.5 text-sm font-medium mt-3" style={{ color: ACCENT }}>
                        {e.link.label}<ArrowRight size={14} />
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
