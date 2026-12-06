/**
 * NOKASHI Link — page side. src/intelligence/compare/link.ts
 *
 * The NOKASHI Link plugin sits last on the DAW's master. It sends the master
 * feed (16-bit stereo PCM, in ~30 ms chunks) together with the DAW transport —
 * playhead, tempo, time signature, play / stop, loop range — and the session
 * details (host, session title, track). Only the master reaches the analysis:
 * other apps playing on the computer can't get in.
 *
 * Two ways in, same messages:
 *   • inside the plugin window: the JUCE web view's native events (window.__JUCE__)
 *   • in a normal browser tab: a WebSocket to the plugin on 127.0.0.1:47811
 *     (the plugin only accepts pages from the NOKASHI site or localhost).
 *
 * Binary message: [u32 LE header length][header JSON][int16 LE interleaved PCM]
 */

export const LINK_PORT = 47811;

export interface LinkHeader {
  v: number; sr: number; ch: number; n: number; seq: number;
  ht: number | null;          // DAW time of the first sample, seconds (null = stopped / unknown)
  play: boolean;
  bpm: number | null; num: number | null; den: number | null;
  loop: [number, number] | null; // loop range in seconds while loop playback is on
}
export interface LinkSession { host: string; version?: string; session?: string; track?: string; sr?: number; plugin?: string }
export type LinkStatus = "connecting" | "open" | "closed" | "error";

interface JuceBackend { addEventListener(id: string, fn: (v: unknown) => void): unknown; removeEventListener?(token: unknown): void }
const juce = (): JuceBackend | null => {
  const w = typeof window !== "undefined" ? (window as unknown as { __JUCE__?: { backend?: JuceBackend } }) : null;
  return w?.__JUCE__?.backend ?? null;
};
/** Is this page running inside the NOKASHI Link plugin window? */
export const inPlugin = () => !!juce();

function parse(buf: ArrayBuffer): { h: LinkHeader; pcm: Int16Array } | null {
  if (buf.byteLength < 4) return null;
  const hl = new DataView(buf).getUint32(0, true);
  if (4 + hl > buf.byteLength) return null;
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))) as LinkHeader;
  const off = 4 + hl, len = (buf.byteLength - off) >> 1;
  // copy so the samples are 2-byte aligned and the buffer can be transferred to the worklet
  const pcm = new Int16Array(len);
  new Uint8Array(pcm.buffer).set(new Uint8Array(buf, off, len * 2));
  return { h, pcm };
}
function fromBase64(b64: string): ArrayBuffer {
  const s = atob(b64), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
}

export class LinkClient {
  onAudio: (h: LinkHeader, pcm: Int16Array) => void = () => {};
  onSession: (s: LinkSession) => void = () => {};
  onStatus: (s: LinkStatus, msg?: string) => void = () => {};
  private ws: WebSocket | null = null;
  private tokens: unknown[] = [];
  private closed = false;

  connect() {
    this.closed = false;
    const b = juce();
    if (b) {
      this.tokens.push(b.addEventListener("nkAudio", v => { const m = parse(fromBase64(String(v))); if (m) this.onAudio(m.h, m.pcm); }));
      this.tokens.push(b.addEventListener("nkSession", v => { try { this.onSession(typeof v === "string" ? JSON.parse(v) : (v as LinkSession)); } catch { /* bad message */ } }));
      this.onStatus("open");
      return;
    }
    this.onStatus("connecting");
    const ws = new WebSocket(`ws://127.0.0.1:${LINK_PORT}/link`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => this.onStatus("open");
    ws.onerror = () => this.onStatus("error", "Couldn't reach NOKASHI Link. Is the plugin on your master and is your DAW open? If the browser asks to allow access to devices on your local network, allow it.");
    ws.onclose = () => { if (!this.closed) this.onStatus("closed"); };
    ws.onmessage = e => {
      if (typeof e.data === "string") { try { const m = JSON.parse(e.data); if (m.type === "session") this.onSession(m); } catch { /* ignore */ } return; }
      const m = parse(e.data as ArrayBuffer); if (m) this.onAudio(m.h, m.pcm);
    };
  }

  close() {
    this.closed = true;
    const b = juce();
    if (b?.removeEventListener) for (const t of this.tokens) b.removeEventListener(t);
    this.tokens = [];
    this.ws?.close(); this.ws = null;
  }
}

/** Remembered once NOKASHI Link has streamed into this browser — later visits to Live connect by themselves. */
export const LINK_USED_KEY = "nokashi-link-used";

/** Quietly checks whether the plugin is running on this computer (no error shown if it isn't). */
export function probeLink(ms = 1500): Promise<boolean> {
  return new Promise(resolve => {
    let done = false;
    const finish = (ok: boolean, ws?: WebSocket) => { if (done) return; done = true; try { ws?.close(); } catch { /* closed */ } resolve(ok); };
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${LINK_PORT}/link`);
      ws.onopen = () => finish(true, ws);
      ws.onerror = () => finish(false, ws);
      ws.onclose = () => finish(false);
      setTimeout(() => finish(false, ws), ms);
    } catch { finish(false); }
  });
}
