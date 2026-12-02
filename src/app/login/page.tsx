"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { signIn, signInWithGoogle } from "@/lib/auth";
import AuthShell, { GoogleIcon, OrLine } from "@/components/AuthShell";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState("");

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    const { error } = await signIn(email, password);
    if (error) { setError(error.message); setBusy(false); return; }
    if (!rememberMe) sessionStorage.setItem("sessionOnly", "true");
    else localStorage.removeItem("sessionOnly");
    window.location.href = "/projects";
  };

  const handleGoogleLogin = async () => {
    setGoogleLoading(true); setError("");
    const { error } = await signInWithGoogle();
    // On success the browser goes to Google, so nothing else happens here.
    if (error) { setError(error.message); setGoogleLoading(false); }
  };

  return (
    <AuthShell
      eyebrow="Welcome back"
      title="Where every sound finds its place."
      subtitle="Pick up where you left off — your sessions, mixes and masters are waiting, exactly as you left them."
      footer={<>New here? <Link href="/signup" className="font-semibold hover:underline" style={{ color: "var(--primary)" }}>Create an account</Link></>}
    >
      <button type="button" onClick={handleGoogleLogin} disabled={googleLoading}
        className="auth-quiet bg-[var(--surface)] rounded-full flex items-center justify-center gap-3 disabled:opacity-60">
        {googleLoading ? <Loader2 size={17} className="animate-spin" /> : <GoogleIcon />}
        {googleLoading ? "Opening Google…" : "Continue with Google"}
      </button>

      <OrLine />

      <form onSubmit={handleLogin} className="space-y-3.5">
        <input type="email" required autoComplete="email" placeholder="Email" aria-label="Email"
          className="auth-field" value={email} onChange={e => setEmail(e.target.value)} />
        <input type="password" required autoComplete="current-password" placeholder="Password" aria-label="Password"
          className="auth-field" value={password} onChange={e => setPassword(e.target.value)} />

        <div className="flex items-center justify-between pt-1">
          <button type="button" role="switch" aria-checked={rememberMe} onClick={() => setRememberMe(v => !v)}
            className="flex items-center gap-2.5 text-sm" style={{ color: "var(--text-muted)" }}>
            <span className="relative w-9 h-5 rounded-full transition-colors"
              style={{ background: rememberMe ? "var(--primary)" : "var(--surface)", boxShadow: "inset 0 1px 3px var(--lth-lo)" }}>
              <span className="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                style={{ left: rememberMe ? 18 : 2, background: "var(--text)", boxShadow: "0 1px 2px var(--lth-deep)" }} />
            </span>
            Keep me signed in
          </button>
        </div>

        {error && <p className="text-sm rounded-xl px-4 py-2.5" style={{ color: "#F87171", background: "color-mix(in srgb, #F87171 10%, transparent)" }}>{error}</p>}

        <button type="submit" disabled={busy} className="auth-primary bg-[var(--primary)] rounded-full mt-2 flex items-center justify-center gap-2 disabled:opacity-60">
          {busy && <Loader2 size={17} className="animate-spin" />}Sign in
        </button>
      </form>
    </AuthShell>
  );
}
