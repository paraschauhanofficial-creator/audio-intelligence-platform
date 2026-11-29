"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { LayoutGrid, AudioLines, Layers, SlidersHorizontal, Gauge, Lightbulb, ArrowRight, MicVocal, Stethoscope, Split } from "lucide-react";

const ACCENT = "#00B7FF";

type GuideSection = {
  id: string;
  title: string;
  Icon: React.ElementType;
  paragraphs: string[];
  bullets?: string[];
  link?: { label: string; href: string };
};

// ── All guide content lives here; edit copy without touching the UI ──
const SECTIONS: GuideSection[] = [
  {
    id: "dashboard",
    title: "Your dashboard",
    Icon: LayoutGrid,
    paragraphs: [
      "Your dashboard is home base. Pick how you want to work — You Handle It (Aura mixes and masters for you) or Take Control (you produce the mix in the DAW) — or open one of the tools: Vocal Surgeon, Mix Doctor, DeMix a Track and Generate Instruments.",
      "My Projects lists everything you've made in rows: AI projects, producer projects, DeMixed tracks and saved Vocal Surgeon sessions. Each card opens straight into the right place.",
    ],
    link: { label: "Open My Projects", href: "/projects/list" },
  },
  {
    id: "mix-projects",
    title: "AI projects (You Handle It)",
    Icon: AudioLines,
    paragraphs: [
      "Upload a single mix (or stems) and pick a genre. Aura analyzes the audio in your browser — loudness, key, tempo, time signature and frequency balance — then mixes and masters it. The genre decides the character: how hard the glue compressor works, how much the clipper shaves, and the tonal tilt. Every genre is mastered to streaming loudness (−14 LUFS) with safe true peaks.",
      "The project page shows each stage live (it carries on if you close the tab). When it's done, use the A/B player — it's level-matched, so you judge the sound, not the loudness — and compare the before/after numbers, spectrum and stereo width. Download the master as a WAV.",
    ],
    bullets: [
      "Best input: an uncompressed WAV of your final mix, peaking around −6 dBFS",
      "Don't limit your mix before uploading — leave the loudness to the master",
      "Everything you upload is cached on this device, so replays cost nothing",
    ],
  },
  {
    id: "stems-projects",
    title: "Stems projects",
    Icon: Layers,
    paragraphs: [
      "Stems projects (Pro and Studio) work with your individual tracks — vocals, drums, bass, melodies. Each stem is analyzed and identified, so the engine knows which is the lead vocal and which is the kick, and gives it a role in the mix.",
      "Aura's auto-mix uses those roles and your genre to set levels, panning, filters, EQ, compression and sends — tuned for both Indian and Western productions — as a strong starting point you can change in the DAW.",
    ],
    bullets: [
      "Name your stem files clearly (vocal, kick, bass…) — it helps identification",
      "Export all stems from the same start point so they line up",
      "Keep stems clean — no master-bus processing baked in",
    ],
  },
  {
    id: "daw",
    title: "The DAW",
    Icon: SlidersHorizontal,
    paragraphs: [
      "The DAW opens with Aura's mix in place; violet marks show what the AI chose, and double-clicking a control returns it to that value. The top bar shows the song's tempo, key and time signature — click it to correct them, and a tempo-synced delay follows.",
      "Every channel strip has inserts and sends. EQ opens a graphical EQ: drag the numbered points over the live spectrum to cut or boost a region, scroll to make a band wider or narrower. COMP opens a real compressor with a transfer curve, gain-reduction history, parallel Mix and a sidechain high-pass. The Rev and Dly knobs set each channel's send; the buttons under them open the shared Reverb (Room, Chamber, Plate, Hall, Airy, Cosmic) and Delay (tempo sync with straight, dotted and triplet notes, ping-pong, filters, analog warmth). Sends can be pre- or post-fader.",
      "The master chain runs glue compressor → gain → EQ (two shelves and two bells) → soft clipper → true-peak limiter, with a loudness panel (BS.1770 / EBU R128) and Match LUFS. Export renders exactly what you hear as a mastered WAV. The session saves automatically (Ctrl/⌘+S saves now).",
    ],
    bullets: [
      "Plugin windows float — drag them aside and keep mixing",
      "On a phone, the DAW uses tabs and plugins open from the bottom",
      "A bigger screen gives every channel room — desktop is best for long sessions",
    ],
    link: { label: "See the keyboard shortcuts", href: "/projects/help/shortcuts" },
  },
  {
    id: "vocal-surgeon",
    title: "Vocal Surgeon",
    Icon: MicVocal,
    paragraphs: [
      "Fix the timing and pitch of one vocal or a batch — lead, doubles, harmonies and ad-libs. Add the reference song (a release or a Suno demo, or just the beat): the engine finds the tempo and key and separates the reference singer to follow. Doubles follow the fixed lead; harmonies and ad-libs snap to the key and the beat.",
      "Each take gets a before/after score. In Fine-tune by hand, the top lane shows what you line up to (song, reference singer, guide or the lead), then your take as sung, then the fixed take. Move single words, or switch to Section, drag across a phrase from A to B and move it Detached (only that part moves) or Glued (the edges stretch so it stays joined — good in tight spots). Pausing returns to where you started, so you can hear an edit again and again.",
      "Save the project to keep the takes, the reference and every edit; changes save automatically after that. Export each take as a 24-bit WAV, or all of them as a ZIP.",
    ],
    link: { label: "Open Vocal Surgeon", href: "/projects/vocal-surgeon" },
  },
  {
    id: "mix-doctor",
    title: "Mix Doctor",
    Icon: Stethoscope,
    paragraphs: [
      "Upload your mix and a reference. Mix Doctor scores how close you are to the reference and to the industry standard for your genre, shows where each frequency band and the loudness sit against both, and tells you what to change.",
      "The timeline under it follows the whole song: a heat strip of the busiest and lightest moments, plus muddy, dull and harsh spots and places where the kick gets masked by the bass — each with a tip.",
    ],
    link: { label: "Open Mix Doctor", href: "/projects/compare" },
  },
  {
    id: "demix",
    title: "DeMix and Generate",
    Icon: Split,
    paragraphs: [
      "DeMix a Track splits a finished song into stems (vocals, drums, bass and more) with our DeMixer engine, running in your browser. DeMixed tracks appear in My Projects.",
      "Generate Instruments creates acoustic parts — piano, guitar, tabla and more — that fit your track's key and tempo.",
    ],
  },
  {
    id: "storage-data",
    title: "Storage and data",
    Icon: Gauge,
    paragraphs: [
      "Your plan includes storage for your uploads and a monthly data allowance for streaming and downloading audio. Both have live meters on your Profile page.",
      "Uploads are cached on this device the moment you add them, and anything you play is cached after the first time — replays come from the cache and cost nothing. Most processing (analysis, mixing, mastering, Vocal Surgeon, DeMix) runs on your own computer, so it uses no data at all. You'll be notified at 70% and 90% of your monthly data; at 100%, streaming pauses until the month resets, and cached audio keeps playing.",
    ],
    link: { label: "Check your usage", href: "/projects/profile" },
  },
  {
    id: "tips",
    title: "Tips for best results",
    Icon: Lightbulb,
    paragraphs: [],
    bullets: [
      "Upload WAV or FLAC rather than MP3 whenever you can",
      "Pick the genre that matches the song — it changes how Aura mixes and masters",
      "Check the tempo / key chip in the DAW; if it says 120 but the song is 60, use ÷2",
      "In Vocal Surgeon, add the reference song — following a real singer beats a plain grid",
      "Work on one device when you can — cached audio makes revisits instant and free",
    ],
  },
];

export default function UserGuidePage() {
  const router = useRouter();
  const [activeId, setActiveId] = useState(SECTIONS[0].id);
  const observerRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    observerRef.current = new IntersectionObserver(
      entries => {
        const visible = entries.filter(e => e.isIntersecting);
        if (visible.length > 0) setActiveId(visible[0].target.id);
      },
      { rootMargin: "-20% 0px -70% 0px" }
    );
    SECTIONS.forEach(s => {
      const el = document.getElementById(s.id);
      if (el) observerRef.current?.observe(el);
    });
    return () => observerRef.current?.disconnect();
  }, []);

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="flex gap-10">
      {/* Content */}
      <div className="flex-1 min-w-0 space-y-12">
        {SECTIONS.map(({ id, title, Icon, paragraphs, bullets, link }) => (
          <section key={id} id={id} className="scroll-mt-24">
            <h2 className="flex items-center gap-2.5 text-lg font-semibold mb-3"
              style={{ color: "var(--text)", fontFamily: "var(--font-heading)" }}>
              <Icon size={18} style={{ color: ACCENT }} />
              {title}
            </h2>
            {paragraphs.map((p, i) => (
              <p key={i} className="text-sm leading-relaxed mb-3" style={{ color: "var(--text-muted)" }}>
                {p}
              </p>
            ))}
            {bullets && (
              <ul className="space-y-2 mt-2">
                {bullets.map(b => (
                  <li key={b} className="flex gap-2.5 text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
                    <span className="w-1 h-1 rounded-full mt-2 flex-shrink-0" style={{ backgroundColor: ACCENT }} />
                    {b}
                  </li>
                ))}
              </ul>
            )}
            {link && (
              <button
                onClick={() => router.push(link.href)}
                className="inline-flex items-center gap-1.5 text-sm font-medium mt-4"
                style={{ color: ACCENT }}
              >
                {link.label}
                <ArrowRight size={14} />
              </button>
            )}
          </section>
        ))}
      </div>

      {/* Sticky mini table of contents — desktop only */}
      <nav className="hidden lg:block w-44 flex-shrink-0">
        <div className="sticky top-24 space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide mb-2"
            style={{ color: "var(--text-muted)" }}>
            On this page
          </p>
          {SECTIONS.map(({ id, title }) => (
            <button
              key={id}
              onClick={() => scrollTo(id)}
              className="block w-full text-left text-[13px] py-1.5 pl-3 transition-colors"
              style={{
                color: activeId === id ? ACCENT : "var(--text-muted)",
                borderLeft: `2px solid ${activeId === id ? ACCENT : "var(--border)"}`,
              }}
            >
              {title}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}