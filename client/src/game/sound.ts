// Sounds. What has a place comes from its direction and fades with the distance, as BYOND's 3D sound does it.
// Lobby music and admin music each have their own player, so neither stops the other, and an adminhelp's sound (on the
// admin channel, as in the original) doesn't stop the music. The server only sends them to those whose preferences want them
import type { SoundPacket } from "@vmstation/shared";

const YOUTUBE_ID = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/;
const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const YOUTUBE_EMBED = `${YOUTUBE_EMBED_ORIGIN}/embed`;
/** YouTube's embedded player refuses to play (error 153) when it is sent no referrer, and the page's Referrer-Policy
 *  (same-origin, security_headers.ts) sends none to other sites. The player alone is sent this site's address */
const YOUTUBE_REFERRER: ReferrerPolicy = "strict-origin-when-cross-origin";

/** get_rand_frequency(): the pitches a sound that varies plays at, in Hz */
const RANDOM_HZ_LOW = 32000;
const RANDOM_HZ_HIGH = 55000;

/** A decoded file, and the sample rate it was recorded at, which the browser forgets as it decodes it */
interface Sample {
  buffer: AudioBuffer;
  rate: number;
}

/** The sample rate in an Ogg Vorbis file's identification header: the packet type and "vorbis", a version, the channels */
function vorbisRate(file: ArrayBuffer): number | null {
  const head = new Uint8Array(file, 0, Math.min(file.byteLength, 128));
  const at = String.fromCharCode(...head).indexOf("\x01vorbis");
  return at >= 0 && at + 16 <= head.length ? new DataView(file).getUint32(at + 12, true) : null;
}

function backwards(ctx: AudioContext, b: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(b.numberOfChannels, b.length, b.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).slice().reverse(), c);
  return out;
}

class Sound {
  ctx: AudioContext | null = null;
  private buffers = new Map<string, Promise<Sample | null>>();
  volume = 0.7;
  /** Sounds playing on a named channel (ambience, buzz). a new sound on a channel replaces the old one, like byond channels */
  private channels = new Map<string, AudioBufferSourceNode>();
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
        .then(async (b) => {
          const rate = vorbisRate(b);
          const buffer = await this.audio().decodeAudioData(b);
          return { buffer, rate: rate ?? buffer.sampleRate };
        })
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
    const sample = await this.load(s.file);
    if (!sample) return;
    const ctx = this.audio();
    const src = ctx.createBufferSource();
    const pitch = s.vary ? RANDOM_HZ_LOW + Math.random() * (RANDOM_HZ_HIGH - RANDOM_HZ_LOW) : s.frequency;
    const speed = pitch ? (Math.abs(pitch) > 100 ? pitch / sample.rate : pitch) : 1;
    src.buffer = speed < 0 ? backwards(ctx, sample.buffer) : sample.buffer;
    src.playbackRate.value = Math.abs(speed);
    const gain = ctx.createGain();
    gain.gain.value = (s.volume / 100) * this.volume;
    src.connect(gain).connect(this.placed(ctx, s)).connect(ctx.destination);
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

  /** Where it comes from: ahead is north, and everything is a tile overhead. Past its falloff distance a sound fades in
   *  proportion to the distance */
  private placed(ctx: AudioContext, s: SoundPacket): AudioNode {
    if (s.dx === undefined || s.dy === undefined) return ctx.createStereoPanner();
    return new PannerNode(ctx, {
      panningModel: "equalpower",
      distanceModel: "inverse",
      refDistance: s.falloff ?? 1,
      rolloffFactor: 1,
      positionX: s.dx,
      positionY: 1,
      positionZ: -s.dy,
    });
  }

  /** A sound with wait set: plays when the channel's queued sounds have finished */
  private queue(s: SoundPacket) {
    const ch = s.channel!;
    const prev = this.queueChain.get(ch) ?? Promise.resolve();
    const next = prev.then(async () => {
      const sample = await this.load(s.file);
      if (!sample) return;
      const ctx = this.audio();
      const src = ctx.createBufferSource();
      src.buffer = sample.buffer;
      const gain = ctx.createGain();
      gain.gain.value = (s.volume / 100) * this.volume;
      src.connect(gain).connect(ctx.destination);
      const start = Math.max(ctx.currentTime, this.queueEnd.get(ch) ?? 0);
      this.queueEnd.set(ch, start + sample.buffer.duration);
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
      f.referrerPolicy = YOUTUBE_REFERRER;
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

  // ---- jukebox: its own channel, as loud wherever you are near the box ----
  private jukebox: { audio: HTMLAudioElement | null; yt: HTMLIFrameElement | null } | null = null;
  private playJukebox(s: SoundPacket) {
    this.stopJukebox();
    if (s.stop || !s.url) return;
    const yt = s.url.match(YOUTUBE_ID);
    const jb = { audio: null as HTMLAudioElement | null, yt: null as HTMLIFrameElement | null };
    if (yt) {
      const f = document.createElement("iframe");
      f.src = `${YOUTUBE_EMBED}/${yt[1]}?autoplay=1&controls=0${s.loop ? `&loop=1&playlist=${yt[1]}` : ""}`;
      f.allow = "autoplay";
      f.referrerPolicy = YOUTUBE_REFERRER;
      f.style.cssText = "position:fixed; width:1px; height:1px; left:-10px; bottom:0; border:0";
      document.body.append(f);
      jb.yt = f;
    } else {
      const a = new Audio(s.url);
      a.loop = !!s.loop;
      a.volume = Math.min(1, (s.volume / 100) * this.volume);
      void a.play().catch(() => {});
      jb.audio = a;
    }
    this.jukebox = jb;
  }
  stopJukebox() {
    this.jukebox?.audio?.pause();
    this.jukebox?.yt?.remove();
    this.jukebox = null;
  }
}

export const sound = new Sound();
