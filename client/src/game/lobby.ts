// The lobby screen that sits over the map before you join. title screen, ready button, latejoin menu
import type { LobbyPacket } from "@vmstation/shared";
import { C2S } from "@vmstation/shared";
import { h, clear } from "../ui/dom";
import { scheduleBox } from "../ui/schedule";
import { titleCanvas } from "../ui/title_screen";
import { net } from "./net";
import { musterBoard } from "./frontier/muster";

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
    if (d.openLateChoices) this.showJobs = true;
    this.render();
  }

  show(v: boolean) {
    this.visible = v;
    this.el.style.display = v ? "flex" : "none";
    if (v) this.render();
  }

  private canvas: HTMLCanvasElement | null = null;
  private titleCanvas() {
    return (this.canvas ??= titleCanvas({ style: "position:absolute; inset:0; width:100%; height:100%; object-fit:cover; image-rendering:pixelated" }, () => this.visible));
  }

  private send(action: string, extra: Record<string, unknown> = {}) {
    net.send(C2S.lobby, { action, ...extra });
  }

  render() {
    const d = this.data;
    if (!d || !this.visible) return;
    // The board keeps its place when somebody signs on elsewhere
    const scrolled = this.el.querySelector(".muster .ships")?.scrollTop ?? 0;
    clear(this.el);
    if (d.titleScreen) {
      this.el.style.backgroundImage = `url("${d.titleScreen.replace(/"/g, "")}")`;
    } else {
      this.el.style.backgroundImage = "";
      this.el.append(this.titleCanvas());
    }
    // A frontier round has the muster board: four ships and the posts aboard them
    this.el.classList.toggle("frontier", !!d.muster);
    if (d.muster) this.el.append(musterBoard(d, d.muster, (action, extra) => this.send(action, extra)));
    else this.el.append(this.playerOptions(d));
    if (d.schedule?.enabled) this.el.append(this.serverSchedule(d.schedule));
    const ships = this.el.querySelector(".muster .ships");
    if (ships) ships.scrollTop = scrolled;
    if (this.showJobs && d.lateJoin && !d.muster) this.el.append(this.lateChoices(d.lateJoin));
  }

  /** new_player_panel(): the 250x265 "New Player Options" browser popup */
  private playerOptions(d: LobbyPacket) {
    const link = (text: string, fn: () => void) => h("button", { onclick: fn }, text);
    const p = (...c: (Node | string)[]) => h("p", null, ...c);
    const body = h("div", { class: "win-body", style: "text-align:center" }, p(link("Setup Character", () => this.send("setup"))));
    if (d.phase === "lobby" || d.phase === "setup") {
      const state = d.readyState ?? (d.ready ? "ready" : "notready");
      const opt = (label: string, s: string) => (state === s ? h("b", null, label) : link(label, () => this.send("ready", { state: s })));
      body.append(p("[ ", opt("Ready", "ready"), " | ", opt("Not Ready", "notready"), " | ", opt("Observe", "observe"), " ]"));
    } else {
      body.append(
        p(link("View the Crew Manifest", () => this.send("manifest"))),
        p(link("Join Game!", () => this.send("late_join"))),
        p(link("Observe", () => this.send("ready", { state: "observe" }))),
      );
    }
    if (d.newPolls) body.append(p(h("b", null, link("Show Player Polls", () => this.send("polls")), " (NEW!)")));
    else if (d.newPolls === false) body.append(p(link("Show Player Polls", () => this.send("polls"))));
    return h("div", { class: "win theme-browser lobby-options" },
      h("div", { class: "win-title", style: "justify-content:center" }, h("span", { class: "t", style: "text-align:center" }, "New Player Options")),
      body,
    );
  }

  /** The server schedule (which /vm/station adds): when the server closes or opens, and its next openings */
  private serverSchedule(info: NonNullable<LobbyPacket["schedule"]>) {
    return h("div", { class: "win theme-browser lobby-schedule" },
      h("div", { class: "win-title", style: "justify-content:center" }, h("span", { class: "t", style: "text-align:center" }, "Server Schedule")),
      h("div", { class: "win-body" }, scheduleBox(info, () => {})),
    );
  }

  /** LateChoices(): the "Choose Profession" popup */
  private lateChoices(lj: NonNullable<LobbyPacket["lateJoin"]>) {
    const cols: HTMLElement[] = [h("td", { valign: "top" }), h("td", { valign: "top" }), h("td", { valign: "top" })];
    lj.categories.forEach((c, i) => {
      const fs = h("fieldset", { style: `width:185px; border:2px solid ${c.color}; display:inline-block; margin:2px` },
        h("legend", { align: "center", style: `color:${c.color}` }, c.name),
        ...(c.jobs.length
          ? c.jobs.map((j) => h("button", { class: `job${j.command ? " command" : ""}`, onclick: () => { this.showJobs = false; this.send("join", { job: j.title }); } }, j.priority ? h("span", { class: "priority" }, `${j.title} (${j.filled})`) : `${j.title} (${j.filled})`))
          : [h("span", { class: "nopositions" }, "No positions open.")]),
      );
      cols[Math.floor(i / 3)].append(fs, h("br"));
    });
    return h("div", { class: "win theme-browser lobby-late" },
      h("div", { class: "win-title" }, h("span", { class: "t" }, "Choose Profession"), h("button", { onclick: () => { this.showJobs = false; this.render(); } }, "X")),
      h("div", { class: "win-body" },
        h("div", { class: "notice" }, `Round Duration: ${lj.roundDuration}`),
        lj.notice ? h("div", { class: "notice", style: "color:#b00e0e" }, lj.notice) : "",
        h("table", null, h("tr", null, ...cols)),
      ),
    );
  }
}

export const lobby = new Lobby();
