/**
 * Vocal Surgeon — the one player for the whole page.
 *
 * Every layer (the take, optionally the reference) starts sample-locked at the
 * same offset. `play()` always stops whatever was playing first, so two takes
 * can never sound at once. Gains can change live (A/B level match, reference
 * level) and a loop region repeats seamlessly by restarting at its start.
 */
export interface Layer { buffer: AudioBuffer; gain: number; key?: string }

export class VocalPlayer {
  private ctx: AudioContext | null = null;
  private srcs: { node: AudioBufferSourceNode; gain: GainNode; key?: string }[] = [];
  private startAt = 0;
  private offset = 0;
  private dur = 0;
  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private layers: Layer[] = [];
  loop: { start: number; end: number } | null = null;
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
    if (!layers.length) return;
    const ctx = this.context();
    this.layers = layers;
    // the take (first layer) sets the length; the reference song never outlives it
    this.dur = layers[0].buffer.duration;
    if (this.loop && (from < this.loop.start || from >= this.loop.end - 0.02)) from = this.loop.start;
    if (from >= this.dur - 0.05) from = 0;
    this.offset = from;
    const when = ctx.currentTime + 0.03;
    this.startAt = when;
    for (const l of layers) {
      if (from >= l.buffer.duration) continue;
      const node = ctx.createBufferSource(), gain = ctx.createGain();
      node.buffer = l.buffer; gain.gain.value = l.gain;
      node.connect(gain).connect(ctx.destination);
      node.start(when, from);
      if (this.srcs.length) node.stop(when + (this.dur - from)); // extra layers end with the take
      this.srcs.push({ node, gain, key: l.key });
    }
    const first = this.srcs[0]?.node;
    if (first) first.onended = () => {
      if (this.srcs[0]?.node !== first || !this.playing) return;
      this.halt(); // stops every layer, the reference song included
      this.offset = 0; this.playing = false; this.onEnd?.();
    };
    this.playing = true;
    if (this.loop) {
      const ms = Math.max(50, (this.loop.end - from) * 1000);
      this.loopTimer = setTimeout(() => { if (this.playing && this.loop) this.play(this.layers, this.loop.start); }, ms);
    }
  }

  /** Change a layer's level while it plays (by key). */
  setGain(key: string, gain: number) {
    for (const s of this.srcs) if (s.key === key) s.gain.gain.setTargetAtTime(gain, this.ctx!.currentTime, 0.015);
    this.layers = this.layers.map(l => (l.key === key ? { ...l, gain } : l));
  }

  private halt() {
    if (this.loopTimer) { clearTimeout(this.loopTimer); this.loopTimer = null; }
    for (const s of this.srcs) { s.node.onended = null; try { s.node.stop(); } catch { /* not started */ } s.node.disconnect(); }
    this.srcs = [];
  }

  pause() { this.offset = this.pos(); this.halt(); this.playing = false; }
  stop() { this.halt(); this.playing = false; }
  seek(t: number, layers?: Layer[]) {
    this.offset = Math.max(0, t);
    if (this.playing && layers) this.play(layers, this.offset);
  }
  dispose() { this.halt(); this.playing = false; this.ctx?.close(); this.ctx = null; }
}
