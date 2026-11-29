"use client";

import { useState } from "react";
import { Search, SlidersHorizontal, MicVocal, Puzzle, Globe, AudioLines } from "lucide-react";

const ACCENT = "#00B7FF";

type Shortcut = { keys: string[][]; action: string };
type Group = { id: string; title: string; Icon: React.ElementType; color: string; note?: string; items: Shortcut[] };

// keys: each inner array is one combination; several arrays = alternatives
const GROUPS: Group[] = [
  {
    id: "general", title: "Everywhere", Icon: Globe, color: ACCENT,
    items: [
      { keys: [["Esc"]], action: "Close a menu, popup or plugin window" },
      { keys: [["Tab"]], action: "Move between controls" },
    ],
  },
  {
    id: "daw", title: "DAW", Icon: SlidersHorizontal, color: "#14D8C4",
    items: [
      { keys: [["Space"]], action: "Play / pause" },
      { keys: [["Home"], ["Enter"]], action: "Back to the start" },
      { keys: [["Ctrl", "S"], ["⌘", "S"]], action: "Save the session now" },
      { keys: [["Double-click"]], action: "Return a knob or fader to the AI's value" },
      { keys: [["Shift", "drag"]], action: "Fine control on a fader or knob" },
      { keys: [["↑"], ["↓"]], action: "Nudge the focused fader (Shift = 0.1 dB steps)" },
      { keys: [["↑"], ["→"]], action: "Turn the focused knob up (↓ / ← down)" },
    ],
  },
  {
    id: "plugins", title: "DAW plugins", Icon: Puzzle, color: "#F0A500",
    items: [
      { keys: [["Drag point"]], action: "EQ: move a band's frequency and gain" },
      { keys: [["Scroll"], ["Pinch"]], action: "EQ: make a bell wider or narrower (Q)" },
      { keys: [["Double-click point"]], action: "EQ: reset a band to 0 dB (filters: on / off)" },
      { keys: [["Drag title bar"]], action: "Move a plugin window" },
      { keys: [["Esc"]], action: "Close the plugin window" },
    ],
  },
  {
    id: "vocal", title: "Vocal Surgeon — playback", Icon: MicVocal, color: "#F43F5E",
    note: "Playback starts from the cursor and jumps back there when you pause. Click the timeline to place the cursor; picking a word or marking a section puts it just before.",
    items: [
      { keys: [["Space"]], action: "Play / pause (returns to the start point)" },
      { keys: [["1"], ["2"]], action: "Listen to A · original or B · fixed" },
      { keys: [["R"]], action: "Reference song on / off" },
      { keys: [["L"]], action: "Loop what's on screen" },
      { keys: [["Click"]], action: "Place the cursor" },
      { keys: [["Double-click"], ["Long-press"]], action: "Hear that spot" },
    ],
  },
  {
    id: "vocal-timing", title: "Vocal Surgeon — timing editor", Icon: MicVocal, color: "#F43F5E",
    items: [
      { keys: [["←"], ["→"]], action: "Select the previous / next word" },
      { keys: [["Shift", "← →"]], action: "Move the selected word by 1 ms" },
      { keys: [["Alt", "← →"]], action: "Move the selected word by 10 ms" },
      { keys: [["S"]], action: "Snap the word to the reference" },
      { keys: [["Delete"], ["Backspace"]], action: "Leave the word as sung" },
      { keys: [["Enter"]], action: "Fix the word again" },
      { keys: [["Shift", "drag"]], action: "Mark a section from A to B (also works in Words mode)" },
      { keys: [["Ctrl", "scroll"], ["⌘", "scroll"]], action: "Zoom the editor" },
    ],
  },
  {
    id: "vocal-section", title: "Vocal Surgeon — section mode", Icon: MicVocal, color: "#A78BFA",
    items: [
      { keys: [["Drag"]], action: "Mark a section from A to B" },
      { keys: [["Drag inside"]], action: "Set how far the section moves" },
      { keys: [["←"], ["→"]], action: "Move by 1 ms (Shift = 10 ms)" },
      { keys: [["Enter"]], action: "Move the section" },
      { keys: [["Esc"]], action: "Clear the section" },
    ],
  },
  {
    id: "vocal-pitch", title: "Vocal Surgeon — pitch editor", Icon: MicVocal, color: "#F43F5E",
    items: [
      { keys: [["←"], ["→"]], action: "Select the previous / next note" },
      { keys: [["↑"], ["↓"]], action: "Move the note up / down a semitone" },
      { keys: [["B"]], action: "Bypass the note (leave it as sung)" },
      { keys: [["0"]], action: "Back to the engine's choice" },
    ],
  },
  {
    id: "project", title: "Project page", Icon: AudioLines, color: "#22C55E",
    items: [
      { keys: [["←"], ["→"]], action: "A/B player: skip back / forward through the track" },
      { keys: [["Click waveform"]], action: "Jump to that point" },
    ],
  },
];

function Key({ k }: { k: string }) {
  return (
    <kbd className="inline-flex items-center justify-center min-w-[1.75rem] h-7 px-2 rounded-md text-[11px] font-semibold font-mono"
      style={{ color: "var(--text)", backgroundColor: "var(--card)", border: "1px solid var(--border)", boxShadow: "inset 0 -2px 0 rgba(0,0,0,0.25)" }}>
      {k}
    </kbd>
  );
}

export default function ShortcutsPage() {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const groups = GROUPS.map(g => ({
    ...g,
    items: q ? g.items.filter(i => i.action.toLowerCase().includes(q) || i.keys.flat().join(" ").toLowerCase().includes(q) || g.title.toLowerCase().includes(q)) : g.items,
  })).filter(g => g.items.length);

  return (
    <div>
      <p className="text-sm leading-relaxed mb-6 max-w-2xl" style={{ color: "var(--text-muted)" }}>
        Shortcuts work when you&rsquo;re not typing in a text box. On a Mac, use ⌘ wherever Ctrl is shown.
      </p>
      <div className="relative mb-8">
        <Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
        <input type="text" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search shortcuts (e.g. loop, snap, save)"
          className="w-full pl-10 pr-4 py-3 rounded-xl text-sm outline-none"
          style={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--text)" }}
          onFocus={e => (e.currentTarget.style.borderColor = ACCENT)} onBlur={e => (e.currentTarget.style.borderColor = "var(--border)")} />
      </div>
      {groups.length === 0 && <p className="text-sm py-10 text-center" style={{ color: "var(--text-muted)" }}>No shortcut matches &ldquo;{query}&rdquo;.</p>}
      <div className="grid lg:grid-cols-2 gap-4">
        {groups.map(g => (
          <section key={g.id} className="rounded-2xl p-4 md:p-5" style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}>
            <h2 className="flex items-center gap-2 text-sm font-semibold mb-1" style={{ color: "var(--text)", fontFamily: "var(--font-heading)" }}>
              <g.Icon size={16} style={{ color: g.color }} />{g.title}
            </h2>
            {g.note && <p className="text-xs leading-relaxed mb-2" style={{ color: "var(--text-muted)" }}>{g.note}</p>}
            <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
              {g.items.map(i => (
                <li key={g.id + i.action} className="flex items-center justify-between gap-3 py-2.5" style={{ borderColor: "var(--border)" }}>
                  <span className="text-sm" style={{ color: "var(--text-muted)" }}>{i.action}</span>
                  <span className="flex flex-wrap items-center justify-end gap-1 flex-shrink-0">
                    {i.keys.map((combo, ci) => (
                      <span key={ci} className="flex items-center gap-1">
                        {ci > 0 && <span className="text-[10px] mx-0.5" style={{ color: "var(--text-muted)" }}>or</span>}
                        {combo.map((k, ki) => (
                          <span key={ki} className="flex items-center gap-1">{ki > 0 && <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>+</span>}<Key k={k} /></span>
                        ))}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
