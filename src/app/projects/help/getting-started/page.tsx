"use client";

import { useRouter } from "next/navigation";
import { Upload, Wand2, Download, SlidersHorizontal, Layers, AudioWaveform, ArrowRight, Crown, Split, Stethoscope, MicVocal, Piano, Headphones, CalendarCheck, FileCheck2, Cable, TrendingUp } from "lucide-react";

const CYAN = "#00B7FF";      // You handle it (AI path)
const TURQUOISE = "#2DD4BF"; // Take control (producer path)

type Step = { title: string; desc: string; Icon: React.ElementType };
type Tool = { title: string; desc: string; href: string; color: string; Icon: React.ElementType; pro?: boolean };

const TOOLS: Tool[] = [
  { title: "Mix Doctor", desc: "Compare your mix with a reference and the industry standard for your genre, see how it plays on six real systems, and get exact fixes. Live mode scores your DAW's master as you work.", href: "/projects/compare", color: "#FF6B4A", Icon: Stethoscope },
  { title: "DeMix a Track", desc: "Split a finished song into vocals, drums, bass, guitar, piano and more, right in your browser — free on every plan.", href: "/projects/decoder", color: "#F0A500", Icon: Split },
  { title: "Vocal Surgeon", desc: "Fix the timing and pitch of a vocal or a whole stack against your reference song, then fine-tune any word, note or section by hand.", href: "/projects/vocal-surgeon", color: "#F43F5E", Icon: MicVocal, pro: true },
  { title: "Generate Instruments", desc: "Create acoustic instrument parts — piano, guitar, tabla and more — that fit your track's key and tempo.", href: "/projects/generate", color: "#A78BFA", Icon: Piano, pro: true },
  { title: "NOKASHI Link plugin", desc: "Free plugin for Pro Tools, Logic, Ableton, FL Studio, Cubase, Studio One, REAPER and more. Put it on your master and Mix Doctor Live connects by itself.", href: "/projects/plugins", color: "#2DD4BF", Icon: Cable },
  { title: "Grow", desc: "Your artist home: your numbers, a release plan, posting and what's trending in your genre.", href: "/projects/grow", color: "#2DD4BF", Icon: TrendingUp },
];

// ── Edit copy here; the UI below renders whatever these arrays contain ──
const AI_STEPS: Step[] = [
  {
    title: "Create an AI project",
    desc: "From your dashboard, choose You Handle It and upload a single mix or your stems. We check your storage and get everything ready.",
    Icon: Upload,
  },
  {
    title: "Aura does the work",
    desc: "The Aura engine analyzes your audio right in your browser — loudness, key, tempo, time signature, frequency balance — then mixes and masters it for the genre you pick, landing on streaming loudness (−14 LUFS) with safe true peaks.",
    Icon: Wand2,
  },
  {
    title: "Compare and download",
    desc: "The project page tracks each stage live. When it's done, flip between your original and the master with the level-matched A/B player, check the before/after numbers, and download the master.",
    Icon: Download,
  },
];

const STUDIO_STEPS: Step[] = [
  {
    title: "Book a session",
    desc: "Press Studio Session in the top bar and book: your song's name, genre, tempo, key, a reference link and a brief. It starts on the studio's next free day. Sessions are booked per track and charged separately from your plan.",
    Icon: CalendarCheck,
  },
  {
    title: "Follow every stage",
    desc: "Send a scratch vocal, then our producer makes the guide track, you record final vocals, and we programme, mix and master — with 2 free revisions. You're notified whenever it's your turn.",
    Icon: Headphones,
  },
  {
    title: "Get your master and documents",
    desc: "Download the final master and every file as one ZIP. Your contract and bill are on the session page and in Profile → Billing, marked Paid or Due.",
    Icon: FileCheck2,
  },
];

const PRODUCER_STEPS: Step[] = [
  {
    title: "Create a producer project",
    desc: "Choose Take Control to open the hands-on workflow. Upload your individual stems — vocals, drums, bass, instruments.",
    Icon: Layers,
  },
  {
    title: "Stems are identified",
    desc: "Each stem is analyzed and labeled automatically, and given a role in the mix. You can adjust any of it.",
    Icon: AudioWaveform,
  },
  {
    title: "Shape your mix in the DAW",
    desc: "Open the DAW with Aura's mix as your starting point. Every channel has a graphical EQ, a real compressor and reverb / delay sends; the master chain has glue, EQ, clipper and limiter. Export a mastered WAV when it's done.",
    Icon: SlidersHorizontal,
  },
];

function PathCard({
  eyebrow,
  title,
  subtitle,
  steps,
  cta,
  href,
  badge,
  accent,
  onNavigate,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  steps: Step[];
  cta: string;
  href: string;
  badge?: string;
  accent: string;
  onNavigate: (href: string) => void;
}) {
  return (
    <div className="rounded-2xl p-5 md:p-6 flex flex-col"
      style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}>
      <div className="flex items-center justify-between mb-1">
        <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: accent }}>
          {eyebrow}
        </p>
        {badge && (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full"
            style={{ color: "#F0A500", backgroundColor: "#F0A50018", border: "1px solid #F0A50040" }}>
            <Crown size={10} />
            {badge}
          </span>
        )}
      </div>
      <h2 className="text-lg font-semibold mb-1"
        style={{ color: "var(--text)", fontFamily: "var(--font-heading)" }}>
        {title}
      </h2>
      <p className="text-sm mb-5" style={{ color: "var(--text-muted)" }}>{subtitle}</p>

      <ol className="space-y-4 flex-1">
        {steps.map((step, i) => (
          <li key={step.title} className="flex gap-3">
            <div className="flex flex-col items-center flex-shrink-0">
              <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold"
                style={{ color: accent, border: `1px solid ${accent}55`, backgroundColor: `${accent}10` }}>
                {i + 1}
              </div>
              {i < steps.length - 1 && (
                <div className="w-px flex-1 mt-1" style={{ backgroundColor: "var(--border)" }} />
              )}
            </div>
            <div className="pb-1">
              <p className="text-sm font-medium flex items-center gap-2" style={{ color: "var(--text)" }}>
                <step.Icon size={14} style={{ color: "var(--text-muted)" }} />
                {step.title}
              </p>
              <p className="text-sm mt-1 leading-relaxed" style={{ color: "var(--text-muted)" }}>
                {step.desc}
              </p>
            </div>
          </li>
        ))}
      </ol>

      <button
        onClick={() => onNavigate(href)}
        className="mt-5 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors"
        style={{ color: accent, border: `1px solid ${accent}55` }}
        onMouseEnter={e => (e.currentTarget.style.backgroundColor = `${accent}14`)}
        onMouseLeave={e => (e.currentTarget.style.backgroundColor = "transparent")}
      >
        {cta}
        <ArrowRight size={15} />
      </button>
    </div>
  );
}

export default function GettingStartedPage() {
  const router = useRouter();

  return (
    <div>
      <p className="text-sm leading-relaxed mb-8 max-w-2xl" style={{ color: "var(--text-muted)" }}>
        There are three ways to work in Nokashi. Let the Aura engine handle everything, take the producer&rsquo;s
        seat and shape the mix yourself, or have your song made in our studio. All three start from your dashboard.
      </p>

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-6">
        <PathCard
          eyebrow="You handle it"
          title="Let Aura mix and master"
          subtitle="Fastest path from upload to finished track."
          steps={AI_STEPS}
          cta="Start an AI project"
          href="/projects/create/ai"
          accent={CYAN}
          onNavigate={router.push}
        />
        <PathCard
          eyebrow="Take control"
          title="Produce it yourself in the DAW"
          subtitle="Full hands-on control over every stem."
          steps={PRODUCER_STEPS}
          cta="Start a producer project"
          href="/projects/create/producer"
          badge="Pro / Studio"
          accent={TURQUOISE}
          onNavigate={router.push}
        />
        <PathCard
          eyebrow="Studio Session"
          title="Made in our studio"
          subtitle="Our producer and mixing engineer make your song in 15 days."
          steps={STUDIO_STEPS}
          cta="Book a session"
          href="/projects/sessions"
          accent="#A3E635"
          onNavigate={router.push}
        />
      </div>

      <h2 className="text-lg font-semibold mt-10 mb-1" style={{ color: "var(--text)", fontFamily: "var(--font-heading)" }}>More tools</h2>
      <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>Use them on their own or alongside a project. The analysis runs on your own computer. Every tool shows its version (v1.0) next to its name.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        {TOOLS.map(t => (
          <button key={t.title} onClick={() => router.push(t.href)} className="text-left rounded-xl p-4 flex gap-3 transition-colors"
            style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}
            onMouseEnter={e => (e.currentTarget.style.borderColor = `${t.color}88`)}
            onMouseLeave={e => (e.currentTarget.style.borderColor = "var(--border)")}>
            <span className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: `${t.color}18`, color: t.color }}><t.Icon size={18} /></span>
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-sm font-semibold" style={{ color: "var(--text)" }}>
                {t.title}
                {t.pro && <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ color: "#F0A500", backgroundColor: "#F0A50018" }}><Crown size={9} />Pro</span>}
              </span>
              <span className="block text-sm mt-1 leading-relaxed" style={{ color: "var(--text-muted)" }}>{t.desc}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="mt-6 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        style={{ border: "1px solid var(--border)" }}>
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          Not sure which plan you need? Pro features are marked “Unlock with Pro” on your home screen — compare what each plan unlocks.
        </p>
        <button
          onClick={() => router.push("/projects/upgrade")}
          className="text-sm font-medium whitespace-nowrap"
          style={{ color: CYAN }}
        >
          View plans →
        </button>
      </div>
    </div>
  );
}