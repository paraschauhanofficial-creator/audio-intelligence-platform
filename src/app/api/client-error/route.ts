/**
 * POST /api/client-error — a page crashed in someone's browser.
 * The error boundaries (app/projects/error.tsx, app/global-error.tsx) send the message,
 * a short stack, the page and the browser, so Admin → Studio watch → Security shows
 * what actually broke (e.g. on an iPhone we can't test here). Sign-in is optional;
 * logEvent throttles to one entry per person/IP and page per minute.
 */
import { logEvent } from "@/lib/security-log";

const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : null);

function browserOf(ua: string | null): string {
  if (!ua) return "unknown";
  const os = /iPhone|iPad/.test(ua) ? (/iPad/.test(ua) ? "iPad" : "iPhone") : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "other";
  const v = ua.match(/Version\/([\d.]+).*Safari/)?.[1];
  const br = /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : v ? `Safari ${v}` : "browser";
  return `${br} · ${os}`;
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return Response.json({ ok: false }, { status: 400 });
  const path = str(body.path, 300);
  await logEvent(req, {
    kind: "page_error", severity: "medium", path, resolveUser: true,
    detail: {
      message: str(body.message, 400) ?? "Unknown error",
      stack: str(body.stack, 900),
      digest: str(body.digest, 80),
      browser: browserOf(req.headers.get("user-agent")),
      reloaded: body.reloaded === true,
    },
  });
  return Response.json({ ok: true });
}
