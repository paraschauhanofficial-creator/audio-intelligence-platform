// src/lib/studioDocs.ts
// Contracts (agreements) and invoices for Studio Session clients.
// The defaults below come from the Nokashi Studios package & terms message; every value is editable
// per document in the generator, and the admin can save their own defaults (studio_doc_settings).

export type DocKind = "contract" | "invoice";
export type DocStatus = "draft" | "issued" | "paid" | "void";

export type Party = { name: string; email: string; phone: string; address: string; gstin: string };
export type Pkg = { id: string; name: string; price: number; unit: "per track" | "per month"; tracks: number; note: string };
export type Item = { desc: string; qty: number; rate: number };

export type DocCategory = "studio_session" | "platform" | "other";
export const CATEGORY_LABEL: Record<DocCategory, string> = { studio_session: "Studio Session", platform: "Platform subscription", other: "Other" };

export type DocData = {
  category: DocCategory;        // what it's for: a Studio Session track, a NOKASHI platform plan, or anything else (billing & ledger group by this)
  studio: Party;
  client: Party;
  date: string;                 // YYYY-MM-DD
  // contract
  pkg: Pkg;
  months: number;               // for monthly packages
  startDate: string;
  sessionIds: string[];         // linked Studio Sessions (tracks)
  tracks: string[];             // track titles shown in the document
  turnaround: string;
  revisionPolicy: string[];
  paymentTerms: string[];
  extraTerms: string;
  // invoice
  dueDate: string;
  items: Item[];
  discount: number;
  taxPct: number;               // GST etc. — 0 by default
  paid: number;
  /** the studio waived what was left (track marked "No charge"): the bill keeps its number, settled at what was actually received */
  waived?: { on: string; amount: number; prevDiscount: number } | null;
  paymentDetails: string;       // bank / UPI
  notes: string;
};

export type StudioDoc = {
  id: string; user_id: string; kind: DocKind; status: DocStatus; number: string | null; title: string;
  data: DocData; total: number; issued_at: string | null; paid_at: string | null; created_at: string; updated_at: string;
};

export type Defaults = {
  studio: Party; packages: Pkg[]; extraChangeFee: number; turnaround: string;
  revisionPolicy: string[]; paymentTerms: string[]; paymentDetails: string; invoiceNotes: string; dueDays: number;
};

export const PACKAGES: Pkg[] = [
  { id: "single", name: "Single Track", price: 15000, unit: "per track", tracks: 1, note: "" },
  { id: "two", name: "2-Track Monthly Package", price: 25000, unit: "per month", tracks: 2, note: "Up to 2 tracks per month." },
  { id: "four", name: "4-Track Monthly Package", price: 40000, unit: "per month", tracks: 4, note: "Up to 4 tracks per month." },
  { id: "sub", name: "Monthly Subscription", price: 50000, unit: "per month", tracks: 6,
    note: "Up to 6 tracks per month. Designed for an ongoing production workflow; the final subscription fee may vary depending on the specific production requirements and scope of work." },
];

export const DEFAULTS: Defaults = {
  studio: { name: "Nokashi Studios", email: "", phone: "", address: "", gstin: "" },
  packages: PACKAGES,
  extraChangeFee: 500,
  turnaround: "Each track is delivered within 15 days of production starting, following the Studio Session stages on the NOKASHI platform.",
  revisionPolicy: [
    "Up to 2 rounds of revisions per track are included in the agreed fee.",
    "Any replacement, alteration, or modification after the 2 included revision rounds will be charged at ₹500 per change.",
    "Major changes that substantially alter the original production, arrangement, or scope may be quoted separately.",
    "Once a track is approved as final, any subsequent modification will be treated as additional work and charged accordingly.",
  ],
  paymentTerms: [
    "Full payment is required before production begins.",
    "Production will commence only after payment has been received and all required reference materials/instructions have been provided.",
    "Once production has commenced, the order cannot be cancelled, and the amount paid will be non-refundable, irrespective of the stage of completion.",
  ],
  paymentDetails: "",
  invoiceNotes: "Full payment is required before production begins. Payments are non-refundable once production has commenced.",
  dueDays: 7,
};

export const emptyParty = (): Party => ({ name: "", email: "", phone: "", address: "", gstin: "" });
export const todayISO = () => new Date().toISOString().slice(0, 10);
export const plusDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

export const inr = (n: number) => {
  const v = Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  const s = Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
  return (v < 0 ? "−₹" : "₹") + s;   // ₹1,15,848.50 · −₹42,000
};
export const fmtDate = (iso: string) => iso ? new Date(iso + (iso.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : "—";

/** contract value: per-track packages × tracks, monthly packages × months */
export function contractValue(d: DocData) {
  return d.pkg.unit === "per month" ? d.pkg.price * Math.max(1, d.months || 1) : d.pkg.price * Math.max(1, d.tracks.length || 1);
}
export function invoiceTotals(d: DocData) {
  const subtotal = d.items.reduce((n, i) => n + (Number(i.qty) || 0) * (Number(i.rate) || 0), 0);
  const afterDiscount = Math.max(0, subtotal - (Number(d.discount) || 0));
  const tax = Math.round(afterDiscount * (Number(d.taxPct) || 0)) / 100;
  const total = Math.round((afterDiscount + tax) * 100) / 100;
  const balance = Math.round((total - (Number(d.paid) || 0)) * 100) / 100;
  return { subtotal, afterDiscount, tax, total, balance };
}
export const docTotal = (kind: DocKind, d: DocData) => kind === "invoice" ? invoiceTotals(d).total : contractValue(d);

/** the invoice lines a package produces */
export function itemsFor(pkg: Pkg, months: number, tracks: string[]): Item[] {
  if (pkg.unit === "per month") return [{ desc: `${pkg.name} — up to ${pkg.tracks} track${pkg.tracks === 1 ? "" : "s"} per month`, qty: Math.max(1, months || 1), rate: pkg.price }];
  if (tracks.length) return tracks.map(t => ({ desc: `${pkg.name} — “${t}”`, qty: 1, rate: pkg.price }));
  return [{ desc: pkg.name, qty: 1, rate: pkg.price }];
}

export function newDoc(kind: DocKind, defs: Defaults, client: Partial<Party>, tracks: { id: string; title: string }[]): DocData {
  const pkg = { ...defs.packages[0] };
  const date = todayISO();
  const titles = tracks.map(t => t.title);
  return {
    category: "studio_session",
    studio: { ...defs.studio }, client: { ...emptyParty(), ...client }, date,
    pkg, months: 1, startDate: date, sessionIds: tracks.map(t => t.id), tracks: titles,
    turnaround: defs.turnaround, revisionPolicy: [...defs.revisionPolicy], paymentTerms: [...defs.paymentTerms], extraTerms: "",
    dueDate: plusDays(date, defs.dueDays), items: kind === "invoice" ? itemsFor(pkg, 1, titles) : [], discount: 0, taxPct: 0, paid: 0,
    paymentDetails: defs.paymentDetails, notes: defs.invoiceNotes,
  };
}

/** keep a stored document readable even if fields were added later */
export function normalize(d: Partial<DocData> | null | undefined, defs: Defaults = DEFAULTS): DocData {
  const base = newDoc("contract", defs, {}, []);
  return { ...base, ...(d ?? {}), category: (["studio_session", "platform", "other"] as const).includes(d?.category as DocCategory) ? d!.category as DocCategory : "studio_session", studio: { ...base.studio, ...(d?.studio ?? {}) }, client: { ...base.client, ...(d?.client ?? {}) }, pkg: { ...base.pkg, ...(d?.pkg ?? {}) },
    items: Array.isArray(d?.items) ? d!.items : [], revisionPolicy: Array.isArray(d?.revisionPolicy) ? d!.revisionPolicy : base.revisionPolicy,
    paymentTerms: Array.isArray(d?.paymentTerms) ? d!.paymentTerms : base.paymentTerms, sessionIds: Array.isArray(d?.sessionIds) ? d!.sessionIds : [], tracks: Array.isArray(d?.tracks) ? d!.tracks : [] };
}
export function normalizeDefaults(x: Partial<Defaults> | null | undefined): Defaults {
  return { ...DEFAULTS, ...(x ?? {}), studio: { ...DEFAULTS.studio, ...(x?.studio ?? {}) },
    packages: Array.isArray(x?.packages) && x!.packages.length ? x!.packages : DEFAULTS.packages,
    revisionPolicy: Array.isArray(x?.revisionPolicy) ? x!.revisionPolicy : DEFAULTS.revisionPolicy,
    paymentTerms: Array.isArray(x?.paymentTerms) ? x!.paymentTerms : DEFAULTS.paymentTerms };
}

/** Settle an invoice as "No charge": the unpaid balance is waived, the total becomes what was already received (₹0 if nothing). */
export function waiveData(d: DocData, on: string): DocData {
  if (d.waived) return d;
  const t = invoiceTotals(d);
  const target = Math.max(0, Number(d.paid) || 0);               // keep only what was actually received
  const tax = (Number(d.taxPct) || 0) / 100;
  const after = Math.round((target / (1 + tax)) * 100) / 100;
  const discount = Math.max(0, Math.round((t.subtotal - after) * 100) / 100);
  return { ...d, discount, waived: { on, amount: Math.max(0, Math.round((t.total - target) * 100) / 100), prevDiscount: Number(d.discount) || 0 } };
}
/** Undo the waiver (track back to payment pending) */
export function unwaiveData(d: DocData): DocData {
  if (!d.waived) return d;
  return { ...d, discount: d.waived.prevDiscount ?? 0, waived: null };
}

export const KIND_LABEL: Record<DocKind, string> = { contract: "Contract", invoice: "Invoice" };
export const STATUS_LABEL: Record<DocStatus, string> = { draft: "Draft", issued: "Issued", paid: "Paid", void: "Void" };

/** NOKASHI platform plans as sold on the Upgrade page (per month) — used for platform-subscription invoices and Billing */
export const PLATFORM_PLANS: Record<string, { name: string; price: number }> = {
  free: { name: "Free", price: 0 }, pro: { name: "Pro", price: 1799 }, studio: { name: "Studio", price: 4599 },
};
