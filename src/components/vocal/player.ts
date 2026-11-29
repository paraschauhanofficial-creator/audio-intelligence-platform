/**
 * Vocal Surgeon — tiny A/B player. One AudioContext, any number of buffers
 * started sample-locked at the same offset (vocal + optional backing). Switching
 * A/B while playing restarts at the current position, so the comparison is
 * instant and in time.
 */
export interface Layer { buffer: AudioBuffer; gain: number }

export class VocalPlayer {
  private ctx: AudioContext | null = null;
  private srcs: AudioBufferSourceNode[] = [];
  private startAt = 0;
  private offset = 0;
  private dur = 0;
  playing = false;
  onEnd: (() => void) | null = null;

  private context() {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  }

  pos(): number {
    if (!this.playing || !this.ctx) return this.offset;
    return Math.min(this.dur, this.offset + (this.ctx.currentTime - this.startAt));
  }

  play(layers: Layer[], from = this.pos()) {
    this.halt();
    const ctx = this.context();
    this.dur = Math.max(...layers.map(l => l.buffer.duration));
    if (from >= this.dur - 0.05) from = 0;
    this.offset = from;
    const when = ctx.currentTime + 0.03;
    this.startAt = when;
    for (const l of layers) {
      if (from >= l.buffer.duration) continue;
      const s = ctx.createBufferSource(), g = ctx.createGain();
      s.buffer = l.buffer; g.gain.value = l.gain;
      s.connect(g).connect(ctx.destination);
      s.start(when, from);
      this.srcs.push(s);
    }
    const first = this.srcs[0];
    if (first) first.onended = () => { if (this.srcs[0] === first && this.playing) { this.offset = 0; this.playing = false; this.srcs = []; this.onEnd?.(); } };
    this.playing = true;
  }

  private halt() {
    for (const s of this.srcs) { s.onended = null; try { s.stop(); } catch { /* not started */ } }
    this.srcs = [];
  }

  pause() { this.offset = this.pos(); this.halt(); this.playing = false; }
  seek(t: number, layers?: Layer[]) {
    this.offset = Math.max(0, t);
    if (this.playing && layers) this.play(layers, this.offset);
  }
  dispose() { this.halt(); this.playing = false; this.ctx?.close(); this.ctx = null; }
}
