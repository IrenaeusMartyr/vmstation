// The muster board (docs/2026-12-21-frontier.md): what the lobby shows in a frontier round in place of the job list. Four
// ships side by side, each with who she is and the posts aboard her. A click signs for a post before the round, and
// goes straight to it once the round is on.
import type { LobbyPacket, MusterFaction, MusterPacket, MusterPost } from "@vmstation/shared";
import { h } from "../../ui/dom";
import { clock } from "./parts";

type Send = (action: string, extra?: Record<string, unknown>) => void;
/** The post being read about, kept while the board is drawn again */
let reading: { faction: string; post: string } | null = null;
const bar = (label: string, part: number) => [h("span", null, label), h("i", null, h("i", { style: `width:${Math.round(Math.min(1, part) * 100)}%;height:100%` }))];

function shipCard(M: MusterPacket, F: MusterFaction, playing: boolean, send: Send, brief: HTMLElement) {
  const mine = M.mine?.faction === F.id;
  const post = (P: MusterPost) => {
    const full = P.slots >= 0 && P.filled >= P.slots;
    const held = mine && M.mine?.post === P.id;
    const read = () => {
      reading = { faction: F.id, post: P.id };
      brief.replaceChildren(h("b", { style: `color:${F.color}` }, `${P.title}, ${P.duty.toLowerCase()}. `), P.brief);
    };
    if (reading?.faction === F.id && reading.post === P.id) read();
    return h("button", {
      class: `post${P.officer ? " officer" : ""}${held ? " mine" : ""}`, disabled: P.banned || (!!F.closed && !held) || (full && !held), onmouseenter: read, onfocus: read,
      onclick: () => (held ? send("muster_leave") : send("muster", { faction: F.id, post: P.id })), title: P.banned ? "You are banned from this post" : "",
    }, h("span", null, P.title), h("span", { class: "n" }, P.slots < 0 ? `${P.filled}` : `${P.filled}/${P.slots}`), P.holders.length > 0 && h("small", null, P.holders.join(", ")));
  };
  const S = F.ship;
  return h("section", { class: `ship${mine ? " mine" : ""}`, style: `--c:${F.color}` },
    h("div", null, h("h2", null, F.name), h("div", { class: "motto" }, F.motto), h("p", { class: "desc" }, F.desc), playing && h("p", { style: "color:var(--fr-lamp)" }, `${F.influence} influence`)),
    h("div", { class: "hull" }, h("b", null, S.name), h("span", { style: "color:var(--fr-dim)" }, ` ${S.hull}, with the ${F.cutter.hull} ${F.cutter.name}`), h("p", { class: "desc" }, S.desc),
      h("div", { class: "stats" }, ...bar("Hull", S.integrity / 130), ...bar("Shields", S.shields / 100), ...bar("Sensors", S.sensors / 7))),
    h("div", { class: "posts" }, F.closed && h("div", { class: "closed" }, F.closed), ...F.posts.map(post)),
  );
}

export function musterBoard(d: LobbyPacket, M: MusterPacket, send: Send): HTMLElement {
  const playing = d.phase === "playing";
  const brief = h("div", { class: "brief" }, playing ? "The ships are out. Pick a post and you will be aboard in a moment." : "Pick a ship and a post. You can change your mind until she sails.");
  const mine = M.mine ? M.factions.find((f) => f.id === M.mine!.faction) : null;
  const titled = mine?.posts.find((p) => p.id === M.mine!.post)?.title;
  const ships = h("div", { class: "ships", "data-scroll": "ships" }, ...M.factions.map((F) => shipCard(M, F, playing, send, brief)));
  return h("div", { class: "muster" },
    h("header", null,
      h("div", null, h("h1", null, "The Lantern Reach"), h("p", null, `Four crews, one old star and more worlds than any of them can hold. The first to ${M.target} influence takes it.`)),
      M.secondsLeft !== null && h("div", { class: "clock" }, "The survey closes in", h("br"), h("b", { style: "font-size:22px" }, clock(M.secondsLeft)))),
    ships,
    h("footer", null,
      brief,
      mine && h("b", { style: `color:${mine.color}` }, `Signed on as ${titled}`),
      h("button", { onclick: () => send("manual") }, "How to play"),
      h("button", { onclick: () => send("setup") }, "Set up character"),
      playing && h("button", { onclick: () => send("manifest") }, "Crew manifest"),
      h("button", { onclick: () => send("ready", { state: "observe" }) }, "Watch"),
      d.newPolls !== undefined && h("button", { onclick: () => send("polls") }, d.newPolls ? "Polls (new)" : "Polls"),
    ),
  );
}
