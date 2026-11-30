// the lobby screen that sits over the map before you join. title screen, ready button, latejoin menu
import type { LobbyPacket } from "@vmstation/shared";
import { C2S } from "@vmstation/shared";
import { h, clear } from "../ui/dom";
import { net } from "./net";

class Lobby {
  el!: HTMLElement;
  data: LobbyPacket | null = null;
  visible = false;
  showJobs = false;

  mount(parent: HTMLElement) {
    this.el = h("div", { class: "lobby", style: "display:none" });
    parent.append(this.el);
  }

  set(d: LobbyPacket) {
    this.data = d;
    this.render();
  }

  show(v: boolean) {
    this.visible = v;
    this.el.style.display = v ? "flex" : "none";
    if (v) this.render();
  }

  private canvas: HTMLCanvasElement | null = null;
  /** the animated default title screen (icons/default_title.dmi, 20 frames in a 5 wide grid) */
  private titleCanvas() {
    if (this.canvas) return this.canvas;
    const c = h("canvas", { width: "480", height: "480", style: "position:absolute; inset:0; width:100%; height:100%; object-fit:cover; image-rendering:pixelated" }) as HTMLCanvasElement;
    const img = new Image();
    img.src = "/assets/icons/default_title.png";
    let frame = 0;
    const ctx = c.getContext("2d")!;
    setInterval(() => {
      if (!img.complete || !this.visible) return;
      ctx.drawImage(img, (frame % 5) * 480, Math.floor(frame / 5) * 480, 480, 480, 0, 0, 480, 480);
      frame = (frame + 1) % 20;
    }, 500);
    this.canvas = c;
    return c;
  }

  private send(action: string, extra: Record<string, unknown> = {}) {
    net.send(C2S.lobby, { action, ...extra });
  }

  render() {
    const d = this.data;
    if (!d || !this.visible) return;
    clear(this.el);
    if (d.titleScreen) {
      this.el.style.backgroundImage = `url("${d.titleScreen.replace(/"/g, "")}")`;
    } else {
      this.el.style.backgroundImage = "";
      this.el.append(this.titleCanvas());
    }
    if (d.tip) this.el.append(h("div", { class: "lobby-tip", style: "z-index:1" }, h("b", null, "Tip of the round: "), d.tip));
    const m = h("div", { class: "lobby-menu", style: "position:relative; z-index:1" },
      h("div", { class: "title" }, "New Player Options"),
      h("div", { class: "info" }, `Map: ${d.map}  Round: ${d.roundId || "-"}  Players: ${d.players}`),
      d.phase === "lobby" ? h("div", { class: "info" }, `Game starts in: ${d.timeLeft}s`) : h("div", { class: "info" }, `Mode: ${d.mode}`),
      h("button", { onclick: () => this.send("setup") }, "Setup Character"),
    );
    if (d.phase === "lobby") {
      m.append(h("button", { class: d.ready ? "selected" : "", onclick: () => this.send("ready", { ready: !d.ready }) }, d.ready ? "Ready ✔ (click to unready)" : "Ready Up"));
    } else if (d.canJoinLate) {
      m.append(h("button", { onclick: () => { this.showJobs = !this.showJobs; this.render(); } }, "Join Game!"));
      m.append(h("button", { onclick: () => this.send("manifest") }, "View the Crew Manifest"));
    }
    m.append(h("button", { onclick: () => this.send("observe") }, "Observe"));
    m.append(h("button", { onclick: () => this.send("polls") }, "Show Player Polls"));
    if (this.showJobs && d.jobs) {
      const list = h("div", { class: "joblist" });
      let dept = "";
      for (const j of d.jobs) {
        if (j.department !== dept) {
          dept = j.department;
          list.append(h("div", { style: "font-weight:bold; margin-top:6px" }, dept));
        }
        const full = j.slots >= 0 && j.filled >= j.slots;
        list.append(h("div", null, h("button", { disabled: full || !!j.banned, style: "width:100%; text-align:left", onclick: () => this.send("join", { job: j.title }) }, `${j.title} (${j.filled}${j.slots >= 0 ? "/" + j.slots : ""})${j.banned ? ` - ${j.banned}` : ""}`)));
      }
      m.append(list);
    }
    this.el.append(m);
  }
}

export const lobby = new Lobby();
