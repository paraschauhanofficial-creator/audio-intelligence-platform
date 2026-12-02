"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { signUp, signInWithGoogle } from "@/lib/auth";
import AuthShell, { GoogleIcon, OrLine } from "@/components/AuthShell";

export default function SignupPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const { error } = await signUp(email, password);
    setBusy(false);
    if (error) { setMsg({ ok: false, text: error.message }); return; }
    setMsg({ ok: true, text: "Account created. Check your email to confirm it, then sign in." });
  };

  const handleGoogleSignup = async () => {
    setGoogleLoading(true); setMsg(null);
    const { error } = await signInWithGoogle();
    // With Google, creating an account and signing in are the same step.
    if (error) { setMsg({ ok: false, text: error.message }); setGoogleLoading(false); }
  };

  return (
    <AuthShell
      eyebrow="Start creating"
      title="Your sound, beautifully finished."
      subtitle="Write, mix, master and release — one studio that listens with you, from the first idea to the final master."
      footer={<>Already have an account? <Link href="/login" className="font-semibold hover:underline" style={{ color: "var(--primary)" }}>Sign in</Link></>}
    >
      <button type="button" onClick={handleGoogleSignup} disabled={googleLoading}
        className="auth-quiet bg-[var(--surface)] rounded-full flex items-center justify-center gap-3 disabled:opacity-60">
        {googleLoading ? <Loader2 size={17} className="animate-spin" /> : <GoogleIcon />}
        {googleLoading ? "Opening Google…" : "Continue with Google"}
      </button>

      <OrLine />

      <form onSubmit={handleSignup} className="space-y-3.5">
        <input type="email" required autoComplete="email" placeholder="Email" aria-label="Email"
          className="auth-field" value={email} onChange={e => setEmail(e.target.value)} />
        <input type="password" required minLength={6} autoComplete="new-password" placeholder="Password (6+ characters)" aria-label="Password"
          className="auth-field" value={password} onChange={e => setPassword(e.target.value)} />

        {msg && <p className="text-sm rounded-xl px-4 py-2.5" style={msg.ok
          ? { color: "var(--secondary)", background: "color-mix(in srgb, var(--secondary) 10%, transparent)" }
          : { color: "#F87171", background: "color-mix(in srgb, #F87171 10%, transparent)" }}>{msg.text}</p>}

        <button type="submit" disabled={busy} className="auth-primary bg-[var(--primary)] rounded-full mt-2 flex items-center justify-center gap-2 disabled:opacity-60">
          {busy && <Loader2 size={17} className="animate-spin" />}Create account
        </button>
      </form>
    </AuthShell>
  );
}
