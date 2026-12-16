// sounds. Positional stuff gets panned and quieter with distance like byond's playsound().
// Lobby music and admin music each have their own player, so neither stops the other, and an adminhelp's sound (on the
// admin channel, as in the original) doesn't stop the music. The server only sends them to those whose preferences want them
import type { SoundPacket } from "@vmstation/shared";

const YOUTUBE_ID = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/;
const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const YOUTUBE_EMBED = `${YOUTUBE_EMBED_ORIGIN}/embed`;

class Sound {
  ctx: AudioContext | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  volume = 0.7;
  /** Sounds playing on a named channel (ambience, buzz). a new sound on a channel replaces the old one, like byond channels */
  private channels = new Map<string, AudioBufferSourceNode>();
  /** Where the listener is (the eye), tile coords */
  listener = { x: 0, y: 0 };
  /** The title music, or the jingle as the world reboots: one takes over from the other */
  private lobbyMusic: HTMLAudioElement | null = null;
  /** Music an admin plays from a url: a direct file, or a youtube video in a hidden embedded player */
  private adminMusic: HTMLAudioElement | null = null;
  private adminYt: HTMLIFrameElement | null = null;
  /** The admin music volume preference, 0 to 1 */
  private adminMusicVolume = 0.25;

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
        // What has played to its end counts as paused too, and isn't to start again
        for (const a of [this.lobbyMusic, this.adminMusic, this.jukebox?.audio]) if (a?.paused && !a.ended) void a.play().catch(() => {});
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
    if (s.channel === "lobby") return this.playLobbyMusic(s);
    if (s.url) return this.playAdminMusic(s);
    if (s.stop) {
      if (!s.channel) return this.stopAll();
      if (s.channel === "admin") this.stopAdminMusic();
      return this.stopChannel(s.channel);
    }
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

  private playLobbyMusic(s: SoundPacket) {
    this.stopLobbyMusic();
    if (s.stop) return;
    const a = new Audio(`/assets/${s.file}.ogg`);
    a.volume = Math.min(1, (s.volume / 100) * this.volume);
    a.loop = !!s.loop;
    void a.play().catch(() => {});
    this.lobbyMusic = a;
  }

  private stopLobbyMusic() {
    this.lobbyMusic?.pause();
    this.lobbyMusic = null;
  }

  /** Admin music, at the player's admin music volume */
  private playAdminMusic(s: SoundPacket) {
    this.stopAdminMusic();
    const url = s.url!;
    const yt = url.match(YOUTUBE_ID);
    if (yt) {
      // youtube: a hidden embedded player, no new browser windows. Its volume is set through the player's API
      const f = document.createElement("iframe");
      f.src = `${YOUTUBE_EMBED}/${yt[1]}?autoplay=1&controls=0&enablejsapi=1`;
      f.allow = "autoplay";
      f.style.cssText = "position:fixed; width:1px; height:1px; left:-10px; bottom:0; border:0";
      // the player takes commands once it has loaded and is listening; ask a few times while it starts up
      f.addEventListener("load", () => {
        for (const ms of [0, 500, 1500, 3000]) window.setTimeout(() => this.applyYoutubeVolume(f), ms);
      });
      document.body.append(f);
      this.adminYt = f;
      return;
    }
    const a = new Audio(url);
    a.volume = this.adminMusicVolume;
    a.loop = !!s.loop;
    void a.play().catch(() => {});
    this.adminMusic = a;
  }

  private applyYoutubeVolume(f: HTMLIFrameElement) {
    const post = (msg: object) => f.contentWindow?.postMessage(JSON.stringify(msg), YOUTUBE_EMBED_ORIGIN);
    post({ event: "listening" });
    post({ event: "command", func: "setVolume", args: [Math.round(this.adminMusicVolume * 100)] });
  }

  /** The admin music volume preference changed, 0 to 100 */
  setAdminMusicVolume(percent: number) {
    this.adminMusicVolume = Math.max(0, Math.min(100, percent)) / 100;
    if (this.adminMusic) this.adminMusic.volume = this.adminMusicVolume;
    if (this.adminYt) this.applyYoutubeVolume(this.adminYt);
  }

  stopAdminMusic() {
    this.adminMusic?.pause();
    this.adminMusic = null;
    this.adminYt?.remove();
    this.adminYt = null;
  }

  /** sound(null) with no channel: everything stops. So does a new connection to the server, which starts what it wants heard */
  stopAll() {
    for (const ch of [...this.channels.keys()]) this.stopChannel(ch);
    this.stopLobbyMusic();
    this.stopAdminMusic();
    this.stopJukebox();
  }

  // ---- jukebox: its own channel, gets quieter as you walk away from the box ----
  private jukebox: { audio: HTMLAudioElement | null; yt: HTMLIFrameElement | null; x: number; y: number; volume: number } | null = null;
  private playJukebox(s: SoundPacket) {
    this.stopJukebox();
    if (s.stop || !s.url) return;
    const yt = s.url.match(YOUTUBE_ID);
    const jb = { audio: null as HTMLAudioElement | null, yt: null as HTMLIFrameElement | null, x: s.x ?? 0, y: s.y ?? 0, volume: s.volume / 100 };
    if (yt) {
      // youtube can't be faded from out here, so it just plays while you're in range
      const f = document.createElement("iframe");
      f.src = `${YOUTUBE_EMBED}/${yt[1]}?autoplay=1&controls=0${s.loop ? `&loop=1&playlist=${yt[1]}` : ""}`;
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
}

export const sound = new Sound();
