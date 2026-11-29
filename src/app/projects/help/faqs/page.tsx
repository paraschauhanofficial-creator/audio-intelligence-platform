"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Search, LifeBuoy } from "lucide-react";

const ACCENT = "#00B7FF";

type Faq = { q: string; a: string };
type FaqGroup = { category: string; items: Faq[] };

// ── Edit freely: this content array is the only thing you need to maintain ──
const FAQ_GROUPS: FaqGroup[] = [
  {
    category: "Getting started",
    items: [
      {
        q: "What are the two ways to create a project?",
        a: "Take Control gives you the full producer experience — upload your stems and shape the mix yourself in the DAW. You Handle It (AI mode) does the heavy lifting: upload your audio and the Aura engine analyzes, mixes, and masters it for you automatically.",
      },
      {
        q: "What's the difference between a Mix project and a Stems project?",
        a: "A Mix project works on a single audio file — great for mastering a finished track. A Stems project takes your individual multi-track stems (vocals, drums, bass, and so on), identifies each one, and mixes them together intelligently. Stems projects are available on Pro and Studio plans.",
      },
      {
        q: "Do I need any plugins or software installed?",
        a: "No. Everything — analysis, mixing, mastering, the DAW's EQ, compressor, reverb and delay, Vocal Surgeon and DeMix — runs directly in your browser with our own engines. There's nothing to download or install, and no external processing service involved.",
      },
      {
        q: "What audio formats can I upload?",
        a: "We support the common formats your browser can decode, including WAV, MP3, FLAC, M4A and OGG. For the best results, upload uncompressed WAV files.",
      },
    ],
  },
  {
    category: "Plans and billing",
    items: [
      {
        q: "What do the plans cost and what's included?",
        a: "Free is ₹0 and includes limited storage with the Mix workflow. Pro (₹1,799) and Studio (₹4,599) unlock the Stems workflow and the DAW, more storage, and a larger monthly data allowance. You can compare everything on the Upgrade page.",
      },
      {
        q: "Which features need Pro or Studio?",
        a: "Stems projects — uploading multi-track stems, stem analysis, auto-mixing, and the DAW workflow — require a Pro or Studio plan. Mix projects are available on every plan, including Free.",
      },
      {
        q: "How do I upgrade my plan?",
        a: "Open the avatar menu in the top right and choose Upgrade plan, or head to the Upgrade page from your dashboard. Your existing projects carry over instantly.",
      },
      {
        q: "What is the monthly data allowance?",
        a: "Streaming and downloading your audio uses data, and each plan includes a monthly data budget. You'll get a notification when you reach 70% and 90%, and your Profile page shows a live meter so you're never surprised.",
      },
    ],
  },
  {
    category: "Projects and playback",
    items: [
      {
        q: "Why does audio sometimes load instantly and sometimes take a moment?",
        a: "The first time you play a file, it's fetched from secure storage and cached in your browser. After that, playback comes straight from the cache — instant, and it doesn't count against your monthly data allowance. Replaying your projects is effectively free.",
      },
      {
        q: "What happens if I hit 100% of my data allowance?",
        a: "Audio streaming pauses until your allowance resets at the start of the next month (or you upgrade). Your projects and files stay completely safe — nothing is deleted, and anything already cached in your browser keeps playing.",
      },
      {
        q: "What happens if I run out of storage?",
        a: "Existing projects stay safe and playable — you just can't upload new audio until you free up space by deleting old files or upgrade to a bigger plan.",
      },
      {
        q: "Can I export my finished track?",
        a: "Yes. On an AI project, download the master from the project page. In the DAW, Export master renders exactly what you hear and gives you a mastered WAV. Vocal Surgeon exports each corrected take as a 24-bit WAV, or all of them as a ZIP.",
      },
    ],
  },
  {
    category: "DAW and plugins",
    items: [
      {
        q: "Are the EQ, compressor, reverb and delay real effects?",
        a: "Yes. They're our own DSP, and the same code runs during playback, in the AI mix and in the export — so what you hear is what you get. The EQ curve is drawn from the very filters that process your audio.",
      },
      {
        q: "How do I open a plugin?",
        a: "On a channel strip, click EQ or COMP. Under the Rev and Dly knobs, click the label to open the Reverb or Delay window — it also shows that channel's send. In the master chain, use Open on Glue or EQ, or the Reverb / Delay buttons in Space. Windows float; drag them by the title bar, Esc closes.",
      },
      {
        q: "What do pre-fader and post-fader sends mean?",
        a: "A post-fader send follows the channel's volume fader — turn the channel down and its reverb goes down too. A pre-fader send ignores the fader, which is handy for reverb-only effects. Both still respect mute and solo.",
      },
      {
        q: "What are D and T on the delay?",
        a: "Dotted (D) makes the note 1.5 times longer and Triplet (T) makes it two-thirds as long. With Tempo sync on, a dotted 1/8 at 120 BPM is 375 ms and a triplet 1/8 is 167 ms.",
      },
      {
        q: "The tempo, key or time signature in the DAW is wrong. Can I fix it?",
        a: "Yes — click the tempo / key chip in the DAW's top bar. Use ÷2 or ×2 if the tempo is half or double, pick the key and time signature, and Save. It's stored with the project, and a tempo-synced delay follows the new tempo.",
      },
      {
        q: "Does the DAW save my changes?",
        a: "Yes, automatically a moment after each change (Ctrl/⌘+S saves straight away). Reset to AI brings back Aura's mix whenever you want to start over.",
      },
    ],
  },
  {
    category: "Vocal Surgeon and tools",
    items: [
      {
        q: "What do I need to use Vocal Surgeon?",
        a: "Your vocal takes (one or a batch from the same song). Adding the reference song — a release, a Suno demo, or just the beat — gives the best result: the engine finds the tempo and key and follows the reference singer. Without it, tempo and key come from the vocals themselves.",
      },
      {
        q: "What's the difference between moving a section detached and glued?",
        a: "Detached moves only the part you marked; everything to the left and right stays exactly the same, and the gap it leaves is silent. Glued moves the part and gently stretches a short stretch on either side so it stays joined — use it when the section sits right next to other singing.",
      },
      {
        q: "Are my Vocal Surgeon files uploaded?",
        a: "Only when you save the project. The correction runs on your computer; saving stores the takes, the reference and your edits so you can come back. Corrected audio is re-made when you open the project, so it doesn't use extra storage.",
      },
      {
        q: "What does Mix Doctor compare against?",
        a: "Against your reference track and against the industry standard for your genre — frequency bands and loudness — and it gives you a score out of 10 for each, plus a timeline of busy, muddy, dull and harsh moments with tips.",
      },
    ],
  },
  {
    category: "Account and privacy",
    items: [
      {
        q: "Is my audio private? Is it used to train AI?",
        a: "Your audio is private and is never used for training. All AI analysis, mixing, and mastering happens locally in your own browser — your audio is never sent to any external AI service. Files are stored in private storage that only your account can access, using expiring signed links.",
      },
      {
        q: "How do I check my storage and data usage?",
        a: "Your Profile page shows live meters for both storage and monthly data usage, along with your current plan.",
      },
      {
        q: "How do I delete my account?",
        a: "Go to Profile and choose Delete account. This permanently removes your projects and files, so download anything you want to keep first.",
      },
    ],
  },
];

function FaqItem({ faq, open, onToggle }: { faq: Faq; open: boolean; onToggle: () => void }) {
  return (
    <div className="rounded-xl overflow-hidden transition-colors"
      style={{ border: "1px solid var(--border)", backgroundColor: open ? "var(--card)" : "transparent" }}>
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-4 px-4 md:px-5 py-4 text-left text-sm font-medium"
        style={{ color: "var(--text)" }}
        aria-expanded={open}
      >
        {faq.q}
        <ChevronDown
          size={16}
          className="flex-shrink-0 transition-transform"
          style={{ color: "var(--text-muted)", transform: open ? "rotate(180deg)" : "rotate(0deg)" }}
        />
      </button>
      {open && (
        <p className="px-4 md:px-5 pb-4 text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
          {faq.a}
        </p>
      )}
    </div>
  );
}

export default function FaqsPage() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const groups = FAQ_GROUPS.map(g => ({
    ...g,
    items: q
      ? g.items.filter(f => f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q))
      : g.items,
  })).filter(g => g.items.length > 0);

  return (
    <div>
      {/* Search */}
      <div className="relative mb-8">
        <Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2"
          style={{ color: "var(--text-muted)" }} />
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search FAQs"
          className="w-full pl-10 pr-4 py-3 rounded-xl text-sm outline-none transition-colors"
          style={{
            backgroundColor: "var(--card)",
            border: "1px solid var(--border)",
            color: "var(--text)",
          }}
          onFocus={e => (e.currentTarget.style.borderColor = ACCENT)}
          onBlur={e => (e.currentTarget.style.borderColor = "var(--border)")}
        />
      </div>

      {groups.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
            No results for &ldquo;{query}&rdquo;. Try different words, or ask us directly.
          </p>
          <button
            onClick={() => router.push("/projects/help/contact")}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: ACCENT }}
          >
            <LifeBuoy size={15} />
            Contact support
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {groups.map(group => (
            <section key={group.category}>
              <h2 className="text-sm font-semibold uppercase tracking-wide mb-3"
                style={{ color: "var(--text-muted)" }}>
                {group.category}
              </h2>
              <div className="space-y-2">
                {group.items.map(faq => {
                  const id = `${group.category}-${faq.q}`;
                  return (
                    <FaqItem
                      key={id}
                      faq={faq}
                      open={openId === id}
                      onToggle={() => setOpenId(openId === id ? null : id)}
                    />
                  );
                })}
              </div>
            </section>
          ))}

          <div className="rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              Didn&rsquo;t find what you were looking for?
            </p>
            <button
              onClick={() => router.push("/projects/help/contact")}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors"
              style={{ color: ACCENT, border: `1px solid ${ACCENT}55` }}
              onMouseEnter={e => (e.currentTarget.style.backgroundColor = `${ACCENT}14`)}
              onMouseLeave={e => (e.currentTarget.style.backgroundColor = "transparent")}
            >
              <LifeBuoy size={15} />
              Contact support
            </button>
          </div>
        </div>
      )}
    </div>
  );
}