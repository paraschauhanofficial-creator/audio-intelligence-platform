// Client helper for the error boundaries: send a crash to /api/client-error (never throws).
// Also spots "the app was updated while this page was open" errors, which a reload fixes.

export const isStaleBuild = (e: unknown) =>
  /ChunkLoadError|Loading chunk|Loading CSS chunk|dynamically imported module|Importing a module script failed|error loading dynamically imported module/i
    .test(`${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? ""}`);

export async function reportCrash(error: Error & { digest?: string }, extra: { reloaded?: boolean } = {}) {
  try {
    let auth: Record<string, string> = {};
    try {
      const { supabase } = await import("./supabase");
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) auth = { Authorization: `Bearer ${data.session.access_token}` };
    } catch { /* not signed in */ }
    await fetch("/api/client-error", {
      method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({
        message: `${error?.name && error.name !== "Error" ? error.name + ": " : ""}${error?.message ?? String(error)}`,
        stack: error?.stack ?? null, digest: error?.digest ?? null,
        path: typeof location !== "undefined" ? location.pathname + location.search : null, ...extra,
      }),
    });
  } catch { /* offline */ }
}
