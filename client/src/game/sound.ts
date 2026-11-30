// sounds. positional stuff gets panned and quieter with distance like byond's playsound().
// lobby music + admin music go on their own channels so u can mute them
import type { SoundPacket } from "@vmstation/shared";

class Sound {
  ctx: AudioContext | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  volume = 0.7;
  musicOn = true;
  /** where the listener is (the eye), tile coords */
  listener = { x: 0, y: 0 };
  private music: HTMLAudioElement | null = null;
  private yt: HTMLIFrameElement | null = null;

  private audio() {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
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

  async play(s: SoundPacket) {
    if (s.channel === "admin" || s.channel === "lobby" || s.url) return this.playMusic(s);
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
      // falloff like the og: full volume up close, fading out to nothing past ~17 tiles
      vol *= Math.max(0, 1 - Math.max(0, dist - 2) / 15);
      pan = Math.max(-1, Math.min(1, dx / 8));
    }
    if (vol <= 0.001) return;
    gain.gain.value = vol;
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    src.connect(gain).connect(panner).connect(ctx.destination);
    src.start();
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
      // youtube: hidden embedded player. no new browser windows, as requested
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

  stopMusic() {
    this.music?.pause();
    this.music = null;
    this.yt?.remove();
    this.yt = null;
  }
}

export const sound = new Sound();
