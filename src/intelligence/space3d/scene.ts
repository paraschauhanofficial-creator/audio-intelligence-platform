/**
 * 3D Sound Space — scene + audio (src/intelligence/space3d/scene.ts)
 * Draws the sphere, axes, a turnable dummy head, the speaker layout, the room and one glowing
 * source per band (three.js, MIT — we have no 3D renderer of our own). Placement comes from
 * ./engine (our maths). Audio comes either from Mix Doctor Live (a tap on its graph — visual only,
 * the DAW plays the sound) or from a song on this computer (played here, with rooms + binaural).
 * Loaded only when the 3D Space tab opens.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { SPACE_BANDS, SPACE_MODES, SPACE_ROOMS, SPOTS, newPlace, placeBand, decayBand, heardFrom, roomImpulse, type SpaceMode, type SpaceRoom, type BandPlace, type StereoSpectrum } from "./engine";

const TEAL = 0x2dd4bf;
const R = 2.2;                       // sphere radius, metres
const FFT = 4096;

export interface SpaceReadout {
  band: number; name: string; color: string; heard: string; az: number; el: number; dist: number; width: number; corr: number; level: number;
  x: number; y: number; z: number; source: "live" | "file" | "none"; playing: boolean; time: number; duration: number; fileName: string;
  /** every light of the selected band: where it is heard and its share of the band */
  spots: { heard: string; share: number; kind: string }[];
}

/** One stereo spectrum tap: L, R, mid and side analysers on the full signal. */
interface Tap { an: AnalyserNode[]; spec: StereoSpectrum & { L: Float32Array<ArrayBuffer>; R: Float32Array<ArrayBuffer>; M: Float32Array<ArrayBuffer>; S: Float32Array<ArrayBuffer> } }
/** Binaural preview: each band's left and right signal through its own HRTF panner. */
interface BinBand { pL: PannerNode; pR: PannerNode }

const toWorld = (az: number, el: number, dist: number) => {
  const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
  return new THREE.Vector3(Math.sin(a) * Math.cos(e) * dist, Math.sin(e) * dist, -Math.cos(a) * Math.cos(e) * dist); // −z = front
};

function textSprite(text: string, size = 26, color = "#bff9f3") {
  const c = document.createElement("canvas"), g = c.getContext("2d")!;
  g.font = `600 ${size}px Inter, Segoe UI, sans-serif`;
  const w = Math.ceil(g.measureText(text).width) + 16;
  c.width = w; c.height = size + 14;
  g.font = `600 ${size}px Inter, Segoe UI, sans-serif`; g.fillStyle = color; g.textBaseline = "middle"; g.fillText(text, 8, c.height / 2);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  s.scale.set((w / c.height) * 0.22, 0.22, 1);
  return s;
}

export class SpaceScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private head = new THREE.Group();
  private speakers = new THREE.Group();
  private roomGrp = new THREE.Group();
  private sphereGrp = new THREE.Group();
  private floor = new THREE.Group();
  private srcs: { band: number; g: THREE.Group; core: THREE.Mesh; glow: THREE.Mesh; cloud: THREE.Points; beam: THREE.Line; seeds: number[][] }[] = [];
  private place: BandPlace[] = SPACE_BANDS.map(newPlace);
  private raf = 0; private last = 0; private t = 0; private lastRead = 0; private ro: ResizeObserver;

  mode: SpaceMode = "stereo"; room: SpaceRoom = "studio"; sel = 3; yaw = 0; pitch = 0; follow = false;

  // audio
  private live: { ctx: AudioContext; tap: Tap; nodes: AudioNode[] } | null = null;
  private file: { ctx: AudioContext; tap: Tap; bin: BinBand[]; input: GainNode; stereo: GainNode; binaural: GainNode; dry: GainNode; wet: GainNode; conv: ConvolverNode; buffer: AudioBuffer | null; src: AudioBufferSourceNode | null; startAt: number; offset: number; playing: boolean; name: string } | null = null;

  constructor(private host: HTMLElement, private onRead: (r: SpaceReadout) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.scene.fog = new THREE.FogExp2(0x041416, 0.035);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 200);
    this.camera.position.set(1.4, 2.4, 6.4);            // behind the listener: left on screen is left in the mix
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.minDistance = 2.5; this.controls.maxDistance = 16; this.controls.target.set(0, 0.15, 0);
    this.build();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host); this.resize();
    this.renderer.domElement.addEventListener("click", this.onClick);
    this.raf = requestAnimationFrame(this.frame);
  }

  // ── building the scene ──────────────────────────────────────────────────
  private build() {
    const s = this.scene;
    s.add(new THREE.AmbientLight(0x8ffcf0, 0.35));
    const key = new THREE.DirectionalLight(0xbff9f3, 1.1); key.position.set(3, 5, 4); s.add(key);
    const rim = new THREE.DirectionalLight(TEAL, 1.4); rim.position.set(-4, 2, -4); s.add(rim);
    const lm = (o: number) => new THREE.LineBasicMaterial({ color: TEAL, transparent: true, opacity: o });
    const ring = (radius: number, y: number, o: number) => { const pts: THREE.Vector3[] = []; for (let i = 0; i <= 128; i++) { const t = (i / 128) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(t) * radius, y, Math.sin(t) * radius)); } return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lm(o)); };
    for (let i = -3; i <= 3; i++) { const y = (i / 4) * R; this.sphereGrp.add(ring(Math.sqrt(R * R - y * y), y, i === 0 ? 0.55 : 0.13)); }
    for (let m = 0; m < 12; m++) { const pts: THREE.Vector3[] = []; const t = (m / 12) * Math.PI * 2; for (let i = 0; i <= 64; i++) { const p = -Math.PI / 2 + (i / 64) * Math.PI; pts.push(new THREE.Vector3(Math.cos(p) * Math.cos(t) * R, Math.sin(p) * R, Math.cos(p) * Math.sin(t) * R)); } this.sphereGrp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lm(0.07))); }
    s.add(this.sphereGrp);
    for (let r = 0.6; r <= 3.2; r += 0.65) this.floor.add(ring(r, -R * 0.78, 0.12));
    s.add(this.floor);
    s.add(new THREE.Mesh(new THREE.SphereGeometry(R, 48, 32), new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.035, side: THREE.BackSide, depthWrite: false })));
    const axis = (dir: THREE.Vector3, len: number, name: string, sub: string) => {
      const a = new THREE.ArrowHelper(dir, new THREE.Vector3(), len, TEAL, 0.12, 0.06);
      (a.line.material as THREE.LineBasicMaterial).transparent = true; (a.line.material as THREE.LineBasicMaterial).opacity = 0.45; s.add(a);
      const l = textSprite(name); l.position.copy(dir.clone().multiplyScalar(len + 0.28)); s.add(l);
      const t = textSprite(sub, 18, "#7fbfb8"); t.position.copy(dir.clone().multiplyScalar(len + 0.28)).add(new THREE.Vector3(0, -0.2, 0)); s.add(t);
    };
    axis(new THREE.Vector3(1, 0, 0), R + 0.35, "X+", "(Right)"); axis(new THREE.Vector3(-1, 0, 0), R + 0.35, "X−", "(Left)");
    axis(new THREE.Vector3(0, 0, -1), R + 0.35, "Y+", "(Front)"); axis(new THREE.Vector3(0, 0, 1), R + 0.35, "Y−", "(Back)");
    axis(new THREE.Vector3(0, 1, 0), R + 0.25, "Z+", "(Height)"); axis(new THREE.Vector3(0, -1, 0), R * 0.78, "Z−", "(Below)");

    // dummy head — faces −z (front); turns with the listener
    const skin = new THREE.MeshPhysicalMaterial({ color: 0x1f6f69, emissive: 0x1aa596, emissiveIntensity: 0.55, roughness: 0.35, metalness: 0.1, clearcoat: 0.6, transparent: true, opacity: 0.92 });
    const prof = [[0.0, 0.62], [0.2, 0.6], [0.33, 0.52], [0.4, 0.38], [0.41, 0.22], [0.39, 0.08], [0.35, -0.05], [0.3, -0.16], [0.22, -0.24], [0.16, -0.3], [0.15, -0.45], [0.17, -0.62], [0.32, -0.75], [0.5, -0.82]].map(([x, y]) => new THREE.Vector2(x, y));
    const skull = new THREE.Mesh(new THREE.LatheGeometry(prof, 64), skin); skull.scale.set(0.95, 1, 1.12); this.head.add(skull);
    const wire = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), new THREE.MeshBasicMaterial({ color: 0x5eead4, wireframe: true, transparent: true, opacity: 0.18 })); wire.scale.set(0.97, 1.01, 1.14); this.head.add(wire);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 24), skin); nose.rotation.x = -Math.PI / 2; nose.position.set(0, 0.1, -0.53); this.head.add(nose);
    for (const sd of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.03, 12, 32), skin); ear.position.set(sd * 0.4, 0.12, 0.02); ear.rotation.y = Math.PI / 2; ear.scale.set(1, 1.5, 1); this.head.add(ear);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 16), new THREE.MeshBasicMaterial({ color: 0x5eead4 })); eye.position.set(sd * 0.14, 0.24, -0.46); this.head.add(eye);
    }
    this.head.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0.12, -0.55), 0.55, 0x5eead4, 0.1, 0.06));
    this.head.position.y = 0.05; s.add(this.head);
    s.add(this.speakers, this.roomGrp);

    SPACE_BANDS.forEach((b, bi) => { for (let j = 0; j < SPOTS; j++) {
      const g = new THREE.Group();
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 16), new THREE.MeshBasicMaterial({ color: b.color }));
      const glow = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16), new THREE.MeshBasicMaterial({ color: b.color, transparent: true, opacity: 0.18, depthWrite: false }));
      g.add(core, glow);
      const N = 45;
      const cloud = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3)), new THREE.PointsMaterial({ color: b.color, size: 0.035, transparent: true, opacity: 0.7, depthWrite: false }));
      const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: b.color, transparent: true, opacity: 0.25 }));
      s.add(g, cloud, beam);
      this.srcs.push({ band: bi, g, core, glow, cloud, beam, seeds: Array.from({ length: N }, () => [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1]) });
    } });
    this.setMode(this.mode); this.setRoom(this.room);
  }

  // ── settings ────────────────────────────────────────────────────────────
  setMode(m: SpaceMode) {
    this.mode = m;
    this.speakers.clear();
    for (const [az, el, name] of SPACE_MODES[m].sp) {
      const p = toWorld(az, el, R * 0.92);
      const sp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 24, 16), new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.85 })); sp.position.copy(p); this.speakers.add(sp);
      const halo = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.19, 32), new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.5, side: THREE.DoubleSide })); halo.position.copy(p); halo.lookAt(0, 0, 0); this.speakers.add(halo);
      const l = textSprite(name, 20, "#9fe9df"); l.scale.multiplyScalar(0.72); l.position.copy(p.clone().multiplyScalar(1.12)).add(new THREE.Vector3(0, 0.16, 0)); this.speakers.add(l);
    }
    if (this.file) { const bin = m === "binaural"; this.file.binaural.gain.value = bin ? 1 : 0; this.file.stereo.gain.value = bin ? 0 : 1; }
  }
  setRoom(r: SpaceRoom) {
    this.room = r;
    this.roomGrp.clear();
    const room = SPACE_ROOMS[r];
    if (room.size) {
      const [w, h, d] = room.size.map(v => v * 0.5);
      const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)), new THREE.LineBasicMaterial({ color: TEAL, transparent: true, opacity: 0.18 }));
      box.position.y = h / 2 - R * 0.78; this.roomGrp.add(box);
    }
    if (this.file) { this.file.conv.buffer = roomImpulse(this.file.ctx, room.decay); this.file.wet.gain.value = room.wet; this.file.dry.gain.value = 1 - room.wet * 0.5; }
  }

  // ── audio: live tap (visual only) ───────────────────────────────────────
  /** Stereo spectrum tap on `from`: analysers for L, R, mid (L+R)/2 and side (L−R)/2. */
  private makeTap(ctx: BaseAudioContext, from: AudioNode, keep: AudioNode[]): Tap {
    const split = ctx.createChannelSplitter(2); from.connect(split); keep.push(split);
    const an = () => { const a = ctx.createAnalyser(); a.fftSize = FFT; a.smoothingTimeConstant = 0.6; keep.push(a); return a; };
    const aL = an(), aR = an(), aM = an(), aS = an();
    split.connect(aL, 0); split.connect(aR, 1);
    const g = (v: number) => { const n = ctx.createGain(); n.gain.value = v; n.channelCount = 1; n.channelCountMode = "explicit"; keep.push(n); return n; };
    const lm = g(0.5), rm = g(0.5), ls = g(0.5), rs = g(-0.5), mid = g(1), side = g(1);
    split.connect(lm, 0); split.connect(rm, 1); split.connect(ls, 0); split.connect(rs, 1);
    lm.connect(mid); rm.connect(mid); ls.connect(side); rs.connect(side); mid.connect(aM); side.connect(aS);
    const n = FFT / 2, f = () => new Float32Array(n);
    return { an: [aL, aR, aM, aS], spec: { L: f(), R: f(), M: f(), S: f(), sampleRate: ctx.sampleRate, fftSize: FFT } };
  }
  private readTap(t: Tap) { t.an[0].getFloatFrequencyData(t.spec.L); t.an[1].getFloatFrequencyData(t.spec.R); t.an[2].getFloatFrequencyData(t.spec.M); t.an[3].getFloatFrequencyData(t.spec.S); }
  /** Binaural preview of a song: per band, its left and its right signal each through an HRTF panner. */
  private makeBinaural(ctx: BaseAudioContext, from: AudioNode, out: AudioNode): BinBand[] {
    const split = ctx.createChannelSplitter(2); from.connect(split);
    return SPACE_BANDS.map(b => {
      const chain = (ch: number) => {
        const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = b.lo; hp.Q.value = 0.7;
        const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = Math.min(b.hi, ctx.sampleRate / 2 - 100); lp.Q.value = 0.7;
        const pan = ctx.createPanner(); pan.panningModel = "HRTF"; pan.distanceModel = "inverse"; pan.refDistance = 1;
        split.connect(hp, ch); hp.connect(lp); lp.connect(pan); pan.connect(out);
        return pan;
      };
      return { pL: chain(0), pR: chain(1) };
    });
  }
  /** Show the sound Mix Doctor Live is hearing. Nothing is played here — the DAW plays it. */
  attachLive(ctx: AudioContext, node: AudioNode) {
    this.detachLive();
    if (this.file?.playing) this.pause();
    const keep: AudioNode[] = [];
    const tap = this.makeTap(ctx, node, keep);
    // analysers must be pulled: route through a silent gain
    const mute = ctx.createGain(); mute.gain.value = 0; mute.connect(ctx.destination); keep.push(mute);
    tap.an.forEach(a => a.connect(mute));
    this.live = { ctx, tap, nodes: keep };
  }
  detachLive() {
    if (!this.live) return;
    for (const n of this.live.nodes) { try { n.disconnect(); } catch { /* gone */ } }
    this.live = null;
  }

  // ── audio: a song on this computer (played here) ────────────────────────
  private ensureFileCtx() {
    if (this.file) return this.file;
    const ctx = new AudioContext();
    const input = ctx.createGain(), stereo = ctx.createGain(), binaural = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), conv = ctx.createConvolver();
    input.connect(stereo); stereo.connect(dry); dry.connect(ctx.destination); stereo.connect(conv); conv.connect(wet); wet.connect(ctx.destination); binaural.connect(ctx.destination);
    const tap = this.makeTap(ctx, input, []);
    const bin = this.makeBinaural(ctx, input, binaural);
    this.file = { ctx, tap, bin, input, stereo, binaural, dry, wet, conv, buffer: null, src: null, startAt: 0, offset: 0, playing: false, name: "" };
    this.setMode(this.mode); this.setRoom(this.room);
    return this.file;
  }
  async loadFile(f: File) {
    const fx = this.ensureFileCtx();
    this.pause(); fx.offset = 0;
    fx.buffer = await fx.ctx.decodeAudioData(await f.arrayBuffer());
    fx.name = f.name.replace(/\.[^.]+$/, "");
    this.play();
  }
  get hasFile() { return !!this.file?.buffer; }
  play() {
    const fx = this.file; if (!fx?.buffer) return;
    if (fx.ctx.state === "suspended") void fx.ctx.resume();
    const src = fx.ctx.createBufferSource(); src.buffer = fx.buffer; src.loop = true; src.connect(fx.input);
    fx.startAt = fx.ctx.currentTime - fx.offset; src.start(0, fx.offset % fx.buffer.duration);
    fx.src = src; fx.playing = true;
  }
  pause() {
    const fx = this.file; if (!fx?.playing || !fx.src) return;
    fx.offset = fx.ctx.currentTime - fx.startAt; try { fx.src.stop(); } catch { /* stopped */ } fx.src.disconnect(); fx.src = null; fx.playing = false;
  }
  toggle() { if (this.file?.playing) this.pause(); else this.play(); }
  get playing() { return !!this.file?.playing; }

  // ── frame ───────────────────────────────────────────────────────────────
  private onClick = (e: MouseEvent) => {
    const rc = this.renderer.domElement.getBoundingClientRect();
    const mp = new THREE.Vector2(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(mp, this.camera);
    const hit = ray.intersectObjects(this.srcs.map(s => s.glow))[0];
    if (hit) { const h = this.srcs.find(s => s.glow === hit.object); if (h) this.sel = h.band; }
  };
  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.renderer.domElement.style.width = "100%"; this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  private frame = (now: number) => {
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0.016); this.last = now; this.t += dt;
    const fx = this.file, tap: Tap | null = fx?.playing ? fx.tap : this.live ? this.live.tap : null;
    if (tap) this.readTap(tap);
    SPACE_BANDS.forEach((b, k) => { const p = this.place[k]; if (tap) placeBand(p, b, tap.spec, dt, this.room, R * 0.95); else decayBand(p, dt); });
    if (this.follow) { const v = this.camera.position.clone().sub(this.controls.target); this.yaw = Math.round((Math.atan2(-v.x, -v.z) * 180) / Math.PI); }
    this.head.rotation.set((-this.pitch * Math.PI) / 180, (-this.yaw * Math.PI) / 180, 0, "YXZ");
    const inv = this.head.quaternion.clone().invert();
    const wetSpread = SPACE_ROOMS[this.room].wet * 0.5;
    this.srcs.forEach((s, i) => {
      const p = this.place[s.band], sp = p.spots[i % SPOTS], first = i % SPOTS === 0;
      const lv = tap ? sp.level : first ? Math.max(sp.level, 0.25) : sp.level;   // idle: one dim light per band
      s.g.position.lerp(toWorld(sp.az, sp.el, sp.dist), 0.25);
      const sc = 0.35 + lv * 1.0; s.core.scale.setScalar(sc * (s.band === this.sel ? 1.25 : 1)); s.glow.scale.setScalar(sc * (1 + (sp.kind === "direct" ? 0 : 0.5)));
      s.g.visible = lv > 0.05;
      s.cloud.visible = s.beam.visible = s.g.visible;
      const pos = s.cloud.geometry.attributes.position.array as Float32Array, spread = 0.1 + (sp.kind === "direct" ? 0.05 : 0.3) + wetSpread;
      s.seeds.forEach((sd, j) => { const w = this.t * 0.6 + j; pos[j * 3] = s.g.position.x + (sd[0] + Math.sin(w) * 0.2) * spread; pos[j * 3 + 1] = s.g.position.y + (sd[1] * 0.5 + Math.cos(w * 1.3) * 0.1) * spread; pos[j * 3 + 2] = s.g.position.z + (sd[2] + Math.cos(w) * 0.2) * spread; });
      s.cloud.geometry.attributes.position.needsUpdate = true; (s.cloud.material as THREE.PointsMaterial).opacity = 0.15 + lv * 0.7;
      const bp = s.beam.geometry.attributes.position.array as Float32Array; bp[0] = 0; bp[1] = 0.15; bp[2] = 0; bp[3] = s.g.position.x; bp[4] = s.g.position.y; bp[5] = s.g.position.z; s.beam.geometry.attributes.position.needsUpdate = true;
      (s.beam.material as THREE.LineBasicMaterial).opacity = 0.05 + lv * 0.35;
    });
    // binaural: each band's left signal sits at its left-most light, its right signal at its right-most (never narrower than the speakers)
    if (fx && this.mode === "binaural") {
      const t0 = fx.ctx.currentTime;
      fx.bin.forEach((bb, k) => {
        const on = this.place[k].spots.filter(x => x.share > 0.05);
        const azs = on.length ? on.map(x => x.az) : [0];
        const elv = this.place[k].el, dist = this.place[k].dist;
        const set = (pn: PannerNode, az: number) => {
          const w = toWorld(az - this.yaw, elv - this.pitch, dist);
          pn.positionX.setTargetAtTime(w.x, t0, 0.05); pn.positionY.setTargetAtTime(w.y, t0, 0.05); pn.positionZ.setTargetAtTime(w.z, t0, 0.05);
        };
        set(bb.pL, Math.min(-30, ...azs)); set(bb.pR, Math.max(30, ...azs));
      });
    }
    this.sphereGrp.rotation.y += dt * 0.02; this.floor.rotation.y -= dt * 0.03;
    this.controls.update(); this.renderer.render(this.scene, this.camera);
    if (now - this.lastRead > 100) { this.lastRead = now; this.emitRead(inv); }
    this.raf = requestAnimationFrame(this.frame);
  };
  private emitRead(inv: THREE.Quaternion) {
    const i = this.sel, p = this.place[i], b = SPACE_BANDS[i];
    const mainJ = p.spots.reduce((a, x, j) => (x.share > p.spots[a].share ? j : a), 0);
    const s = this.srcs[i * SPOTS + mainJ];
    const relAz = (az: number) => Math.round(((((az - this.yaw + 180) % 360) + 360) % 360) - 180);
    const rel = s.g.position.clone().applyQuaternion(inv);
    const az = Math.round((Math.atan2(rel.x, -rel.z) * 180) / Math.PI);
    const el = Math.round((Math.atan2(rel.y - 0.15, Math.hypot(rel.x, rel.z)) * 180) / Math.PI);
    const fx = this.file;
    this.onRead({
      band: i, name: b.name, color: `#${b.color.toString(16).padStart(6, "0")}`, heard: heardFrom(az), az, el, dist: p.dist, width: Math.min(1, p.width), corr: p.corr, level: p.level,
      x: s.g.position.x, y: -s.g.position.z, z: s.g.position.y,
      source: fx?.playing ? "file" : this.live ? "live" : "none", playing: !!fx?.playing,
      time: fx?.buffer ? ((fx.playing ? fx.ctx.currentTime - fx.startAt : fx.offset) % fx.buffer.duration) : 0, duration: fx?.buffer?.duration ?? 0, fileName: fx?.name ?? "",
      spots: p.spots.filter(x => x.share > 0.05 && x.level > 0.03).sort((a, c) => c.share - a.share).map(x => ({ heard: heardFrom(relAz(x.az)), share: x.share, kind: x.kind })),
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf); this.ro.disconnect();
    this.renderer.domElement.removeEventListener("click", this.onClick);
    this.detachLive(); this.pause();
    if (this.file) void this.file.ctx.close().catch(() => {});
    this.controls.dispose(); this.renderer.dispose(); this.renderer.domElement.remove();
    this.scene.traverse(o => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach(x => x.dispose()); });
  }
}
