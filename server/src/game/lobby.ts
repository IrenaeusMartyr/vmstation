// The lobby. ready up, observe, latejoin, open character setup
import type { Player } from "../net/player";
import { S2C } from "@vmstation/shared";
import { SSticker } from "./ticker";
import { prefsWindowData } from "./preferences";
import { openPolls } from "./polls";
import { escapeHtml } from "../engine/atom";

export function lobbyAction(p: Player, action: string, payload: Record<string, unknown>) {
  switch (action) {
    case "ready": {
      if (!p.inLobby || SSticker.phase !== "lobby") return;
      // Ready | Not Ready | Observe, like the original new player panel
      const state = payload.state === "ready" || payload.state === "observe" ? payload.state : payload.ready === true ? "ready" : "notready";
      p.ready = state === "ready";
      p.readyObserve = state === "observe";
      p.send(S2C.lobby, SSticker.lobbyPacket(p));
      return;
    }
    case "observe":
      if (p.inLobby) SSticker.observe(p);
      return;
    case "join":
      if (typeof payload.job === "string") void SSticker.joinLate(p, payload.job);
      return;
    case "setup":
      p.openWindow({ id: "prefs", kind: "prefs", title: "Character Setup", width: 760, height: 620, data: prefsWindowData(p) });
      return;
    case "manifest":
      p.openWindow({
        id: "manifest",
        kind: "html",
        title: "Crew Manifest",
        width: 400,
        height: 500,
        data: { html: SSticker.manifest.length ? `<table class='manifest'>${SSticker.manifest.map((m) => `<tr><td>${escapeHtml(m.name)}</td><td>${escapeHtml(m.job)}</td></tr>`).join("")}</table>` : "<i>Nobody yet.</i>" },
      });
      return;
    case "polls":
      void openPolls(p);
      return;
    case "refresh":
      p.send(S2C.lobby, SSticker.lobbyPacket(p));
      return;
  }
}
