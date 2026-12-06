"use client";
import { useRouter } from "next/navigation";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/music/client";
import { Wrench, CreditCard, UserCog, MessageSquareHeart, CircleEllipsis, Send, CheckCircle2, Clock } from "lucide-react";

const ACCENT = "#00B7FF";

const CATEGORIES = [
  { key: "technical", label: "Technical issue", Icon: Wrench },
  { key: "billing", label: "Billing", Icon: CreditCard },
  { key: "account", label: "Account", Icon: UserCog },
  { key: "feedback", label: "Feedback", Icon: MessageSquareHeart },
  { key: "other", label: "Other", Icon: CircleEllipsis },
] as const;

type CategoryKey = (typeof CATEGORIES)[number]["key"];

interface TicketRow {
  id: string;
  category: string;
  subject: string;
  status: string;
  created_at: string;
}

const STATUS_STYLES: Record<string, { label: string; color: string }> = {
  open: { label: "Open", color: "#00B7FF" },
  in_progress: { label: "In progress", color: "#F0A500" },
  resolved: { label: "Resolved", color: "#2DD4BF" },
  closed: { label: "Closed", color: "#9CA3AF" },
};

export default function ContactSupportPage() {
  const [category, setCategory] = useState<CategoryKey>("technical");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const [tickets, setTickets] = useState<TicketRow[]>([]);

  const router = useRouter();
  const loadTickets = async () => {
    try { const r = await api<{ tickets?: TicketRow[] }>("/api/support"); setTickets((r.tickets ?? []).slice(0, 10)); }
    catch { /* signed out */ }
  };

  useEffect(() => { loadTickets(); }, []);   // eslint-disable-line react-hooks/set-state-in-effect

  // every request becomes a conversation: it opens in My requests, where our replies arrive
  const handleSubmit = async () => {
    setError("");
    if (subject.trim().length < 3) { setError("Give your request a short subject (at least 3 characters)."); return; }
    if (message.trim().length < 10) { setError("Tell us a bit more — at least 10 characters helps us help you."); return; }
    setSubmitting(true);
    try {
      const r = await api<{ ticket: { id: string } }>("/api/support", { method: "POST", body: JSON.stringify({ action: "create", category, subject: subject.trim(), message: message.trim() }) });
      setSubject(""); setMessage(""); setSubmitted(true);
      router.push(`/projects/help/requests?id=${r.ticket.id}`);
    } catch (e) {
      setError((e as Error).message || "Couldn't send your request. Try again in a moment.");
    } finally { setSubmitting(false); }
  };

  return (
    <div className="max-w-2xl">
      {submitted ? (
        <div className="rounded-2xl p-8 text-center mb-8"
          style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}>
          <CheckCircle2 size={36} className="mx-auto mb-3" style={{ color: "#2DD4BF" }} />
          <h2 className="text-lg font-semibold mb-1"
            style={{ color: "var(--text)", fontFamily: "var(--font-heading)" }}>
            Request sent
          </h2>
          <p className="text-sm mb-5" style={{ color: "var(--text-muted)" }}>
            We&rsquo;ve got it. Our reply arrives in <b>My requests</b> and as a notification.
          </p>
          <button
            onClick={() => setSubmitted(false)}
            className="text-sm font-medium"
            style={{ color: ACCENT }}
          >
            Send another request
          </button>
        </div>
      ) : (
        <div className="space-y-6 mb-10">
          <div className="rounded-xl px-4 py-3 text-sm flex flex-wrap items-center gap-x-4 gap-y-1" style={{ border: "1px solid var(--border)", color: "var(--text-muted)" }}>
            <span>Quick answers first?</span>
            <Link href="/projects/help/faqs" className="font-medium" style={{ color: ACCENT }}>FAQs</Link>
            <Link href="/projects/help/guide" className="font-medium" style={{ color: ACCENT }}>User guide</Link>
            <Link href="/projects/help/shortcuts" className="font-medium" style={{ color: ACCENT }}>Keyboard shortcuts</Link>
          </div>
          {/* Category */}
          <div>
            <p className="text-sm font-medium mb-2" style={{ color: "var(--text)" }}>
              What&rsquo;s this about?
            </p>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map(({ key, label, Icon }) => {
                const active = category === key;
                return (
                  <button
                    key={key}
                    onClick={() => setCategory(key)}
                    className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors"
                    style={{
                      color: active ? ACCENT : "var(--text-muted)",
                      border: `1px solid ${active ? `${ACCENT}66` : "var(--border)"}`,
                      backgroundColor: active ? `${ACCENT}12` : "transparent",
                    }}
                  >
                    <Icon size={14} />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Subject */}
          <div>
            <label className="text-sm font-medium block mb-2" style={{ color: "var(--text)" }}>
              Subject
            </label>
            <input
              type="text"
              value={subject}
              onChange={e => setSubject(e.target.value)}
              maxLength={150}
              placeholder="Stems upload stuck at 90%"
              className="w-full px-4 py-3 rounded-xl text-sm outline-none transition-colors"
              style={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--text)" }}
              onFocus={e => (e.currentTarget.style.borderColor = ACCENT)}
              onBlur={e => (e.currentTarget.style.borderColor = "var(--border)")}
            />
          </div>

          {/* Message */}
          <div>
            <label className="text-sm font-medium block mb-2" style={{ color: "var(--text)" }}>
              Details
            </label>
            <textarea
              value={message}
              onChange={e => setMessage(e.target.value)}
              maxLength={4000}
              rows={6}
              placeholder="What happened, what you expected, which tool (AI project, DAW, Vocal Surgeon, Mix Doctor, DeMix…), the project name, and your browser."
              className="w-full px-4 py-3 rounded-xl text-sm outline-none transition-colors resize-y"
              style={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--text)" }}
              onFocus={e => (e.currentTarget.style.borderColor = ACCENT)}
              onBlur={e => (e.currentTarget.style.borderColor = "var(--border)")}
            />
            <p className="text-[11px] mt-1 text-right" style={{ color: "var(--text-muted)" }}>
              {message.length}/4000
            </p>
          </div>

          {error && (
            <p className="text-sm px-4 py-3 rounded-lg"
              style={{ color: "#FF6B4A", backgroundColor: "#FF6B4A12", border: "1px solid #FF6B4A40" }}>
              {error}
            </p>
          )}

          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: ACCENT }}
          >
            <Send size={15} />
            {submitting ? "Sending..." : "Send request"}
          </button>
        </div>
      )}

      {/* Previous tickets */}
      {tickets.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wide mb-3"
            style={{ color: "var(--text-muted)" }}>
            Your recent requests
          </h2>
          <p className="text-[12px] -mt-2 mb-3" style={{ color: "var(--text-muted)" }}>Open one to see our reply and write back — or see them all in <Link href="/projects/help/requests" style={{ color: ACCENT }}>My requests</Link>.</p>
          <div className="rounded-xl overflow-hidden" style={{ border: "1px solid var(--border)" }}>
            {tickets.map((t, i) => {
              const status = STATUS_STYLES[t.status] ?? STATUS_STYLES.open;
              return (
                <button key={t.id} onClick={() => router.push(`/projects/help/requests?id=${t.id}`)}
                  className="w-full text-left flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[color:var(--card)]"
                  style={{ borderTop: i === 0 ? "none" : "1px solid var(--border)" }}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: "var(--text)" }}>
                      {t.subject}
                    </p>
                    <p className="text-[11px] mt-0.5 flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}>
                      <Clock size={11} />
                      {new Date(t.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      <span>·</span>
                      <span className="capitalize">{t.category}</span>
                    </p>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-1 rounded-full flex-shrink-0"
                    style={{ color: status.color, backgroundColor: `${status.color}15`, border: `1px solid ${status.color}40` }}>
                    {status.label}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}