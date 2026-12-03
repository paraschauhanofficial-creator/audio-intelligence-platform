"use client";
// The signed-in user's artist photo (from Artist Home: Spotify first, else YouTube/Deezer),
// used for the round avatar in the navbar and on the profile page.
// Egress-light: shows the remembered photo instantly, then re-checks with one tiny query
// (just the image URL) at most every 10 min; Artist Home announces a new photo at once
// with the "nk-avatar" event.
import { useEffect, useState } from "react";
import { supabase } from "./supabase";

const KEY = "nk-avatar:";
const TTL = 10 * 60_000;   // re-check the saved photo at most every 10 min

export function rememberAvatar(uid: string, url: string | null) {
  try { localStorage.setItem(KEY + uid, JSON.stringify({ url, at: Date.now() })); } catch { /* private mode */ }
  try { window.dispatchEvent(new CustomEvent("nk-avatar", { detail: { uid, url } })); } catch { /* */ }
}

function cached(uid: string): { url: string | null; fresh: boolean } | null {
  try {
    const raw = localStorage.getItem(KEY + uid);
    if (!raw) return null;
    const { url, at } = JSON.parse(raw) as { url: string | null; at: number };
    return { url, fresh: Date.now() - at < TTL };
  } catch { return null; }
}

export function useArtistAvatar(): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let uid: string | null = null, alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      uid = data.session?.user.id ?? null;
      if (!uid || !alive) return;
      const c = cached(uid);
      if (c) setUrl(c.url);
      if (c?.fresh) return;
      const { data: row } = await supabase.from("artist_watch").select("image").eq("user_id", uid).eq("is_me", true).maybeSingle();
      const img = (row as { image?: string | null } | null)?.image ?? null;
      rememberAvatar(uid, img);
      if (alive) setUrl(img);
    }).catch(() => {});
    const onNew = (e: Event) => { const d = (e as CustomEvent<{ uid: string; url: string | null }>).detail; if (d && d.uid === uid) setUrl(d.url); };
    window.addEventListener("nk-avatar", onNew);
    return () => { alive = false; window.removeEventListener("nk-avatar", onNew); };
  }, []);
  return url;
}
