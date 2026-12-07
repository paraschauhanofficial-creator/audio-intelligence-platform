"use client";
// Shared frame for Sign in / Create account.
// Music-first and minimal: a vinyl pressed into the leather, a quiet equaliser,
// one line of type — and the form sitting straight on the surface (no box).

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Sun, Moon } from "lucide-react";

export function useThemeToggle() {
  const [dark, setDark] = useState(true);
  useEffect(() => {
    setDark(!document.documentElement.classList.contains("theme-light"));
    const ob = new MutationObserver(() => setDark(!document.documentElement.classList.contains("theme-light")));
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => ob.disconnect();
  }, []);
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("theme-light", !next);
    try { localStorage.setItem("nokashi-theme", next ? "dark" : "light"); } catch { /* */ }
    setDark(next);
  };
  return { dark, toggle };
}

const BARS = 28;

export default function AuthShell({ eyebrow, title, subtitle, children, footer }: {
  eyebrow: string; title: ReactNode; subtitle: string; children: ReactNode; footer: ReactNode;
}) {
  const { dark, toggle } = useThemeToggle();
  return (
    <div className="auth-shell min-h-screen relative overflow-hidden flex flex-col" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      {/* vinyl pressed into the leather */}
      <div aria-hidden className="auth-vinyl" />
      <div aria-hidden className="auth-glow" />

      <header className="relative z-10 flex items-center justify-between px-6 md:px-12 pt-7">
        <Link href="/" className="text-[11px] md:text-xs font-semibold tracking-[0.42em] heading-brand" style={{ color: "var(--text)" }}>
          NOKASHI&nbsp;STUDIOS
        </Link>
        <button onClick={toggle} aria-label={dark ? "Switch to light" : "Switch to dark"}
          className="w-9 h-9 rounded-md flex items-center justify-center bg-[var(--surface)] border border-[var(--border)]" style={{ color: "var(--text-muted)" }}>
          {dark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
      </header>

      <main className="relative z-10 flex-1 grid lg:grid-cols-[1.15fr_1fr] items-center gap-10 px-6 md:px-12 lg:px-20 py-10">
        {/* left: the statement */}
        <section className="hidden lg:block max-w-xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.35em] mb-6" style={{ color: "var(--secondary)" }}>{eyebrow}</p>
          <h1 className="font-semibold leading-[1.02]" style={{ fontSize: "clamp(44px, 5.2vw, 76px)", letterSpacing: "-0.035em", textWrap: "balance" }}>
            {title}
          </h1>
          <p className="mt-6 text-base max-w-md leading-relaxed" style={{ color: "var(--text-muted)" }}>{subtitle}</p>
          <Equaliser />
        </section>

        {/* right: the form, straight on the leather */}
        <section className="w-full max-w-[400px] mx-auto lg:mx-0 lg:justify-self-end">
          <div className="lg:hidden mb-8">
            <p className="text-[10px] font-semibold uppercase tracking-[0.35em] mb-3" style={{ color: "var(--secondary)" }}>{eyebrow}</p>
            <h1 className="text-4xl font-semibold leading-tight" style={{ letterSpacing: "-0.03em", textWrap: "balance" }}>{title}</h1>
          </div>
          {children}
          <div className="mt-8 text-sm text-center" style={{ color: "var(--text-muted)" }}>{footer}</div>
        </section>
      </main>

      <footer className="relative z-10 px-6 md:px-12 pb-6 text-[10px] tracking-[0.3em] uppercase" style={{ color: "var(--text-muted)", opacity: 0.6 }}>
        Mix · Master · Create
      </footer>

      <style>{`
        .auth-vinyl {
          position: absolute; width: min(110vh, 980px); aspect-ratio: 1; border-radius: 9999px;
          left: -24%; bottom: -52%;
          background:
            radial-gradient(circle, var(--background) 0 1.8%, transparent 2%),
            radial-gradient(circle, color-mix(in srgb, var(--primary) 18%, var(--surface)) 0 13%, transparent 13.3%),
            repeating-radial-gradient(circle, var(--lth-hi) 0 1px, transparent 1px 5px),
            radial-gradient(circle, var(--surface) 0 70%, var(--background) 71%);
          box-shadow: inset 0 2px 6px var(--lth-hi-strong), inset 0 -18px 40px var(--lth-deep), 0 40px 80px -40px var(--lth-deep);
          opacity: .55;
          animation: auth-spin 60s linear infinite;
        }
        html.theme-light .auth-vinyl { opacity: .45; }
        .auth-glow {
          position: absolute; inset: -20% -10% auto auto; width: 70vw; height: 70vw; border-radius: 9999px;
          background: radial-gradient(circle, color-mix(in srgb, var(--primary) 16%, transparent), transparent 62%);
          filter: blur(20px); pointer-events: none;
        }
        @keyframes auth-spin { to { transform: rotate(360deg); } }
        .auth-eq span { animation: auth-eq 1.8s ease-in-out infinite; transform-origin: bottom; }
        @keyframes auth-eq { 0%, 100% { transform: scaleY(.25); } 50% { transform: scaleY(1); } }
        @media (prefers-reduced-motion: reduce) { .auth-vinyl, .auth-eq span { animation: none; } }
        .auth-field { width: 100%; height: 50px; padding: 0 16px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--text); font-size: 15px; }
        .auth-field::placeholder { color: var(--text-muted); opacity: .8; }
        .auth-primary { width: 100%; height: 50px; border-radius: 8px; font-weight: 700; letter-spacing: .02em;
          background: linear-gradient(180deg, color-mix(in srgb, var(--primary) 88%, white), var(--primary)); color: #04121a; }
        .auth-quiet { width: 100%; height: 50px; border-radius: 8px; font-weight: 600; background: var(--surface); color: var(--text); border: 1px solid var(--border); }
      `}</style>
    </div>
  );
}

function Equaliser() {
  return (
    <div className="auth-eq mt-14 flex items-end gap-[6px] h-16" aria-hidden>
      {Array.from({ length: BARS }, (_, i) => {
        // rounded so the server and the browser print the exact same numbers (raw sin/cos differ in the last digits → hydration error)
        const h = Math.round((30 + 70 * Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.21))) * 10) / 10;
        return (
          <span key={i} className="block w-[4px] rounded-full"
            style={{
              height: `${h}%`, animationDelay: `${(i * 97) % 1800}ms`,
              background: `linear-gradient(180deg, var(--primary), var(--secondary))`,
              opacity: Math.round((0.35 + 0.5 * (h / 100)) * 100) / 100,
            }} />
        );
      })}
    </div>
  );
}

export function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
    </svg>
  );
}

/** Thin "or" between Google and email. */
export function OrLine() {
  return (
    <div className="flex items-center gap-4 my-6 text-[10px] uppercase tracking-[0.3em]" style={{ color: "var(--text-muted)" }}>
      <span className="flex-1 h-px" style={{ background: "var(--border)" }} />or<span className="flex-1 h-px" style={{ background: "var(--border)" }} />
    </div>
  );
}
