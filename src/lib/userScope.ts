// src/lib/userScope.ts — what this browser remembers belongs to ONE account.
// Mix Doctor, Mix Doctor Live, Vocal Surgeon, Grow, DAW working copies etc. keep things in this browser
// (localStorage, IndexedDB, Cache Storage). When a different account signs in on the same browser — or
// anyone signs out — all of it is cleared, so a new ID always starts fresh. Kept: the theme only
// (and the downloaded AI models, which hold no user data).
//
// Runs (1) as an inline script in <head> before any page reads its saved state, and (2) right after
// sign-in / sign-out, which happen without a page reload.

const OWNER = "nk-owner";
const KEEP = ["nokashi-theme", OWNER];
const DBS = ["nokashi-audio", "nokashi-vocal-work", "nokashi-live"];
const KEEP_CACHES = ["nokashi-models-v1"];

/** Remove everything this browser saved for the last account. */
export function clearUserData() {
  try {
    const ls = window.localStorage;
    Object.keys(ls).forEach(k => { if (/^(nokashi-|nk-)/.test(k) && !KEEP.includes(k)) ls.removeItem(k); });
    ls.removeItem(OWNER);
  } catch { /* storage blocked */ }
  try { sessionStorage.removeItem("nokashi-login-notified"); } catch { /* */ }
  DBS.forEach(d => { try { indexedDB.deleteDatabase(d); } catch { /* */ } });
  try { void caches.keys().then(ns => ns.forEach(n => { if (/^nokashi-/.test(n) && !KEEP_CACHES.includes(n)) void caches.delete(n); })); } catch { /* */ }
}

/** Call right after a successful sign-in: a different account than last time → start fresh. */
export function scopeToUser(userId: string | null | undefined) {
  if (!userId) return;
  try {
    if (window.localStorage.getItem(OWNER) === userId) return;
    clearUserData();
    window.localStorage.setItem(OWNER, userId);
  } catch { /* */ }
}

/** Same check, as plain ES5 for the inline <head> script (reads the signed-in id from Supabase's saved session). */
export const USER_SCOPE_SCRIPT = `try{(function(){var ls=localStorage,k=Object.keys(ls).filter(function(x){return /^sb-.+-auth-token$/.test(x)})[0];if(!k)return;var v=JSON.parse(ls.getItem(k)||"null"),uid=v&&v.user&&v.user.id;if(!uid||ls.getItem("${OWNER}")===uid)return;var keep=${JSON.stringify(KEEP)};Object.keys(ls).forEach(function(x){if(/^(nokashi-|nk-)/.test(x)&&keep.indexOf(x)<0)ls.removeItem(x)});try{sessionStorage.removeItem("nokashi-login-notified")}catch(e){}${JSON.stringify(DBS)}.forEach(function(d){try{indexedDB.deleteDatabase(d)}catch(e){}});try{caches.keys().then(function(ns){ns.forEach(function(n){if(/^nokashi-/.test(n)&&${JSON.stringify(KEEP_CACHES)}.indexOf(n)<0)caches.delete(n)})})}catch(e){}ls.setItem("${OWNER}",uid)})()}catch(e){}`;
