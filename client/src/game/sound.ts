// sounds. Positional stuff gets panned and quieter with distance like byond's playsound().
// Lobby music + admin music go on their own channels so you can mute them
import type { SoundPacket } from "@vmstation/shared";

class Sound {
  ctx: AudioContext | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  volume = 0.7;
  musicOn = true;
  /** Original SOUND_AMBIENCE: the random area sounds */
  ambienceOn = true;
  /** Original SOUND_SHIP_AMBIENCE: the looping station hum */
  shipAmbienceOn = true;
  /** Sounds playing on a named channel (ambience, buzz). a new sound on a channel replaces the old one, like byond channels */
  private channels = new Map<string, AudioBufferSourceNode>();
  /** Where the listener is (the eye), tile coords */
  listener = { x: 0, y: 0 };
  private music: HTMLAudioElement | null = null;
  private yt: HTMLIFrameElement | null = null;

  private audio() {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /**
   * Call from a click: browsers only allow audio after the player has interacted with the page.
   * Plays one silent sample so the context is definitely running. Resolves true if audio is allowed.
   */
  /** Browsers keep sound blocked until the player clicks or presses something: unlock on that first gesture, and
   *  start any music that was refused before it */
  unlockOnGesture() {
    const go = () => {
      window.removeEventListener("pointerdown", go, true);
      window.removeEventListener("keydown", go, true);
      void this.unlock().then(() => {
        if (this.music?.paused) void this.music.play().catch(() => {});
        if (this.jukebox?.audio?.paused) void this.jukebox.audio.play().catch(() => {});
      });
    };
    window.addEventListener("pointerdown", go, true);
    window.addEventListener("keydown", go, true);
  }

  async unlock(): Promise<boolean> {
    try {
      const ctx = this.audio();
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, 22050);
      src.connect(ctx.destination);
      src.start();
      await ctx.resume();
      return ctx.state === "running";
    } catch {
      return false;
    }
  }

  private load(file: string) {
    let p = this.buffers.get(file);
    if (!p) {
      p = fetch(`/assets/${file}.ogg`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
        .then((b) => this.audio().decodeAudioData(b))
        .catch(() => null);
      this.buffers.set(file, p);
    }
    return p;
  }

  /** Per channel: when the queued (wait = 1) sounds end, in audio context time, and the chain that keeps them in order */
  private queueEnd = new Map<string, number>();
  private queueChain = new Map<string, Promise<void>>();

  async play(s: SoundPacket) {
    if (s.wait && s.channel) return this.queue(s);
    if (s.channel === "jukebox") return this.playJukebox(s);
    if (s.channel === "admin" || s.channel === "lobby" || s.url) return this.playMusic(s);
    if (s.channel && s.stop) return this.stopChannel(s.channel);
    if (s.channel === "ambience" && !this.ambienceOn) return;
    if (s.channel === "buzz" && !this.shipAmbienceOn) return;
    if (!s.file) return;
    const buf = await this.load(s.file);
    if (!buf) return;
    const ctx = this.audio();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (s.vary) src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const gain = ctx.createGain();
    let vol = (s.volume / 100) * this.volume;
    let pan = 0;
    if (s.x !== undefined && s.y !== undefined) {
      const dx = s.x - this.listener.x;
      const dy = s.y - this.listener.y;
      const dist = Math.hypot(dx, dy);
      // Falloff like the original: full volume up close, fading out to nothing past ~17 tiles
      vol *= Math.max(0, 1 - Math.max(0, dist - 2) / 15);
      pan = Math.max(-1, Math.min(1, dx / 8));
    }
    if (vol <= 0.001) return;
    gain.gain.value = vol;
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    src.connect(gain).connect(panner).connect(ctx.destination);
    if (s.loop) src.loop = true;
    if (s.channel) {
      this.stopChannel(s.channel);
      this.channels.set(s.channel, src);
      src.onended = () => {
        if (this.channels.get(s.channel!) === src) this.channels.delete(s.channel!);
      };
    }
    src.start();
  }

  /** A sound with wait set: plays when the channel's queued sounds have finished */
  private queue(s: SoundPacket) {
    const ch = s.channel!;
    const prev = this.queueChain.get(ch) ?? Promise.resolve();
    const next = prev.then(async () => {
      const buf = await this.load(s.file);
      if (!buf) return;
      const ctx = this.audio();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = (s.volume / 100) * this.volume;
      src.connect(gain).connect(ctx.destination);
      const start = Math.max(ctx.currentTime, this.queueEnd.get(ch) ?? 0);
      this.queueEnd.set(ch, start + buf.duration);
      src.start(start);
    });
    this.queueChain.set(ch, next.catch(() => {}));
    return next;
  }

  stopChannel(ch: string) {
    const old = this.channels.get(ch);
    if (!old) return;
    this.channels.delete(ch);
    try {
      old.stop();
    } catch {
      // Already stopped
    }
  }

  private playMusic(s: SoundPacket) {
    if (s.stop) {
      this.stopMusic();
      return;
    }
    if (!this.musicOn) return;
    this.stopMusic();
    const url = s.url ?? `/assets/${s.file}.ogg`;
    const yt = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/);
    if (yt) {
      // youtube: hidden embedded player. No new browser windows, as requested
      const f = document.createElement("iframe");
      f.src = `https://www.youtube-nocookie.com/embed/${yt[1]}?autoplay=1&controls=0`;
      f.allow = "autoplay";
      f.style.cssText = "position:fixed; width:1px; height:1px; left:-10px; bottom:0; border:0";
      document.body.append(f);
      this.yt = f;
      return;
    }
    const a = new Audio(url);
    a.volume = Math.min(1, (s.volume / 100) * this.volume);
    a.loop = !!s.loop;
    void a.play().catch(() => {});
    this.music = a;
  }

  // ---- jukebox: its own channel, gets quieter as you walk away from the box ----
  private jukebox: { audio: HTMLAudioElement | null; yt: HTMLIFrameElement | null; x: number; y: number; volume: number } | null = null;
  private playJukebox(s: SoundPacket) {
    this.stopJukebox();
    if (s.stop || !s.url || !this.musicOn) return;
    const yt = s.url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/);
    const jb = { audio: null as HTMLAudioElement | null, yt: null as HTMLIFrameElement | null, x: s.x ?? 0, y: s.y ?? 0, volume: s.volume / 100 };
    if (yt) {
      // youtube can't be faded from out here, so it just plays while you're in range
      const f = document.createElement("iframe");
      f.src = `https://www.youtube-nocookie.com/embed/${yt[1]}?autoplay=1&controls=0${s.loop ? `&loop=1&playlist=${yt[1]}` : ""}`;
      f.allow = "autoplay";
      f.style.cssText = "position:fixed; width:1px; height:1px; left:-10px; bottom:0; border:0";
      document.body.append(f);
      jb.yt = f;
    } else {
      const a = new Audio(s.url);
      a.loop = !!s.loop;
      void a.play().catch(() => {});
      jb.audio = a;
    }
    this.jukebox = jb;
    this.updateJukebox();
  }
  /** Call when the listener moves */
  updateJukebox() {
    const jb = this.jukebox;
    if (!jb?.audio) return;
    const dist = Math.hypot(jb.x - this.listener.x, jb.y - this.listener.y);
    jb.audio.volume = Math.max(0, Math.min(1, jb.volume * this.volume * (1 - Math.max(0, dist - 2) / 10)));
  }
  stopJukebox() {
    this.jukebox?.audio?.pause();
    this.jukebox?.yt?.remove();
    this.jukebox = null;
  }

  stopMusic() {
    this.music?.pause();
    this.music = null;
    this.yt?.remove();
    this.yt = null;
  }
}

export const sound = new Sound();
