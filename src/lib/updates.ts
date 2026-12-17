// src/lib/updates.ts — "What's new": every release, newest first. SERVER ONLY — read through /api/updates,
// which leaves out admin-only entries for everyone who isn't an admin (so their text never reaches a user's browser).
//
// To announce an update: add a release at the top with a new id (the date, e.g. "2026-12-20"). Every signed-in user
// gets one notification for it ("What's new · …") the next time they open the app, and a dot on What's new.
// Entries with audience: "admin" are shown and notified to admins only. A release with only admin entries
// notifies admins only.

export type UpdateKind = "new" | "improved" | "fixed";
export type UpdateEntry = { title: string; kind: UpdateKind; points: string[]; link?: { label: string; href: string }; audience?: "admin" };
export type Release = { id: string; date: string; title: string; entries: UpdateEntry[] };

export const RELEASES: Release[] = [
  {
    id: "2026-12-17", date: "17 December 2026",
    title: "Mix Doctor Live: see your mix in 3D",
    entries: [
      {
        title: "3D Space — where every part of your mix is heard", kind: "new",
        points: [
          "A new 3D Space tab in Mix Doctor Live puts a listener's head in the middle of your mix and shows each part — sub, bass, mids, vocal range, presence, air — as a light around it: left and right, front and back, and how high.",
          "Turn or tilt the head, or switch on Head tracking, and the panel tells you where each part is heard from at that angle.",
          "Parts that share a range but are panned apart — a guitar on the left, keys on the right — each get their own light, wide sounds spread to both sides and out-of-phase sound shows behind you. With headphones, a loaded song now plays as wide as the mix really is.",
          "Try your mix in a studio, small room, concert hall, open space or cathedral, and see the Stereo, 5.1, 7.1 and Dolby Atmos speaker layouts around you.",
          "Load a song to play it there: with Binaural and headphones you hear each part come from its place, and hear it move as you turn the head. Your song stays on your computer.",
        ],
        link: { label: "Open Mix Doctor Live", href: "/projects/compare?live=1" },
      },
    ],
  },
  {
    id: "2026-12-07", date: "7 December 2026",
    title: "Free plugins: NOKASHI EQ, Comp, Space and Echo",
    entries: [
      {
        title: "The DAW's effects, now in your own DAW", kind: "new",
        points: [
          "NOKASHI EQ (graphical EQ), NOKASHI Comp (compressor), NOKASHI Space (six reverbs from Room to Cosmic) and NOKASHI Echo (tempo-synced delay) — free, same sound as the NOKASHI DAW.",
          "One installer for Windows or macOS puts them, with NOKASHI Link, into Pro Tools, Logic, Ableton, FL Studio, Cubase, Studio One, REAPER, Bitwig and more — tick the ones you want.",
          "Each plugin window shows what it's doing: the EQ curve, the compressor's curve and gain reduction, the reverb tail and the echo repeats.",
        ],
        link: { label: "Open Plugins", href: "/projects/plugins" },
      },
    ],
  },
  {
    id: "2026-12-06", date: "6 December 2026",
    title: "Studio Session, your bills, Plugins and NOKASHI Link for every DAW",
    entries: [
      {
        title: "Studio Session — get your song made in our studio", kind: "new",
        points: [
          "Book a session from the Studio Session button in the top bar: send a scratch vocal and a brief, and our producer and mixing engineer make the song — guide track, final vocals, programming, mix and master, with 2 free revisions, in 15 days.",
          "Follow every stage with its dates, upload your files, leave notes and hear each version right on the session page. You get a notification whenever it's your turn.",
          "When the final master is delivered, download everything as one ZIP, then archive the project to clear it from your list.",
        ],
        link: { label: "Open Studio Session", href: "/projects/sessions" },
      },
      {
        title: "Your contract and bills, in one place", kind: "new",
        points: [
          "Each Studio Session shows its Contract & bill card — open or download the agreement and the invoice as a PDF.",
          "Profile → Billing & subscription (also in the account menu) shows your plan, every bill with Paid or Due, and the totals billed, paid and due.",
          "When a payment is received, the bill turns Paid everywhere and you get a notification.",
        ],
        link: { label: "Open Billing", href: "/projects/profile?tab=billing" },
      },
      {
        title: "Studio journey on your profile", kind: "new",
        points: [
          "Profile → Studio journey: your story with NOKASHI since the day you joined — tracks done, tracks in the studio, and a timeline next to the list of your tracks with their documents.",
        ],
        link: { label: "Open your profile", href: "/projects/profile?tab=journey" },
      },
      {
        title: "Plugins page and NOKASHI Link — free for everyone", kind: "new",
        points: [
          "A new Plugins section in the menu lists every NOKASHI plugin, free and paid.",
          "NOKASHI Link is free: download the installer for Windows or macOS — it puts the plugin in the right folders for Pro Tools (AAX), Logic and GarageBand (AU), Ableton, FL Studio, Cubase, Nuendo, Studio One, REAPER, Bitwig, Reason and Cakewalk (VST3), and CLAP hosts.",
          "Put it last on your master, open its window and press play — Mix Doctor Live connects by itself. Once it has connected in your browser, a Mix Doctor tab connects by itself too whenever the plugin is running.",
          "Works with mono, stereo and surround masters, any sample rate and buffer size, with zero latency.",
        ],
        link: { label: "Open Plugins", href: "/projects/plugins" },
      },
      {
        title: "A clearer menu and version numbers", kind: "improved",
        points: [
          "The ☰ button on the left opens a side menu — Create, Workspace, Plugins, Studio and Grow — that works nicely on phones. Help & support moved into the account menu.",
          "Every engine shows its version (v1.0). Small updates add 0.1, big ones add 1.0.",
          "Pro features on the home screen are clearly marked “Unlock with Pro” when your plan doesn't include them.",
          "Scrollbars now match the theme, and pages load faster — the app now runs next to its database in Mumbai.",
        ],
      },
      {
        title: "Privacy on shared computers", kind: "fixed",
        points: [
          "When a different account signs in on the same browser — or you sign out — everything the last account kept in the browser (Mix Doctor, Vocal Surgeon, Live sessions, working copies) is cleared, so every account starts fresh.",
          "A project that's been removed now says so, instead of loading forever.",
        ],
      },
      {
        title: "Clients, contracts & invoices", kind: "new", audience: "admin",
        points: [
          "Clients (admin): every client's details, journey, tracks and documents, with a contract and invoice generator — packages, prices, terms and line items all editable, Save draft → Issue (gives the number, notifies the client) → Mark paid.",
          "Running numbers per financial year (NOK-INV-2026-27-001…), shared by Studio Session bills and platform subscriptions. Changing a user to Pro or Studio drafts a subscription invoice.",
        ],
        link: { label: "Open Clients", href: "/projects/sessions/clients" },
      },
      {
        title: "FY Accounts — the Ledger", kind: "new", audience: "admin",
        points: [
          "Account book (cash basis, April–March): paid invoices arrive as income by themselves; add expenses and other income by hand. Pending bills are listed with Mark paid.",
          "Invoice register with Pending / Paid / Void, and the year-end Excel workbook and printable ledger book.",
          "One payment move anywhere — the track, Clients, the invoice or the Ledger — updates all of them, with the date received, method and reference. A track with no bill asks you to generate one; waiving a track voids its open bill.",
        ],
        link: { label: "Open the Ledger", href: "/projects/ledger" },
      },
      {
        title: "Studio Session admin and archive", kind: "new", audience: "admin",
        points: [
          "Studio Session Admin: every booking, stage controls, files, availability and blocked days.",
          "Archive & back up: a finished session is saved as a ZIP and its files are cleared from storage; unarchive by uploading the ZIP back. Sessions the artist archived wait for you on the Archive page.",
        ],
      },
    ],
  },
  {
    id: "2026-11-30", date: "30 November 2026",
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
          "AAX for Pro Tools, VST3 and AU.",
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
    id: "2026-11-29", date: "29 November 2026",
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
    id: "2026-11-28", date: "28 November 2026",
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

export const latestFor = (admin: boolean) => RELEASES.find(r => admin || r.entries.some(e => e.audience !== "admin"))?.id ?? null;
export function releasesFor(admin: boolean): Release[] {
  return RELEASES
    .map(r => ({ ...r, entries: admin ? r.entries : r.entries.filter(e => e.audience !== "admin") }))
    .filter(r => r.entries.length > 0);
}
