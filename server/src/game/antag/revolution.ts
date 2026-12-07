// The revolution. Ported from modules/antagonists/revolution. head revs flash people into the revolution,
// mindshields stop it (and deconvert). Kill or exile the heads of staff to win
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Item as BaseItem } from "../../engine/item";
import { Human } from "../mobs/human";
import { AntagDatum, Objective, pickCandidates } from "./antag";
import { registerMode } from "../gamemodes/modes";
import { SSticker } from "../ticker";
import { Subsystem, Master } from "../../controllers/master";
import { JOBS } from "../jobs";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { mindOf } from "../mind";
import { mindswapResistantRoles } from "../spells/wizard_spells";

const HEADS = ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"];

export const revState = { active: false, headrevs: [] as Human[], revs: [] as Human[], endWhenHeadsDead: true, speedyEndsAt: 0, speedyDone: false };

function heads(): Human[] {
  return [...world.mobs].filter((m): m is Human => m instanceof Human && !!m.job && HEADS.includes(m.job));
}

class KillHeadsObjective extends Objective {
  explanation = "Assassinate or exile every head of staff on the station.";
  check() {
    return heads().every((h) => h.stat === Stat.Dead || h.z !== world.stationZ);
  }
}

export class Revolutionary extends AntagDatum {
  override name = "Revolutionary";
  override roleColor = "#c00";
  head = false;
  override onGain() {
    this.objectives.push(new KillHeadsObjective(this));
    (this.head ? revState.headrevs : revState.revs).push(this.body!);
    if (this.head) this.name = "Head Revolutionary";
    super.onGain();
  }
  override greet() {
    if (this.head) this.announceRole();
    else this.body?.toChat("<span class='userdanger'>You are now a revolutionary! Help your cause. Do not harm your fellow freedom fighters. You can identify your comrades by... well, they'll tell you. Help them kill the heads to win the revolution!</span>");
    const all = [...revState.headrevs, ...revState.revs].filter((h) => h !== this.body).map((h) => escapeHtml(h.realName));
    if (all.length) this.body?.toChat(`<span class='notice'>Your comrades: ${all.join(", ")}</span>`);
  }
}

export function isRev(m: Mob) {
  return m instanceof Human && !!m.mind?.hasAntagDatum(Revolutionary);
}

export function convert(h: Human, by: Human | null) {
  if (h.mind?.hasAntagDatum(Revolutionary) || h.hasTrait(Trait.Mindshield) || (h.job && HEADS.includes(h.job))) return false;
  mindOf(h).addAntagDatum(new Revolutionary());
  log(LogCategory.Game, `${by?.ckey ?? "?"} converted ${h.ckey}/${h.realName} to the revolution`);
  return true;
}

export function deconvert(h: Human) {
  const r = h.mind?.hasAntagDatum(Revolutionary);
  if (!r || r.head) return;
  r.onRemoval();
  revState.revs = revState.revs.filter((x) => x !== h);
  h.toChat("<span class='userdanger'>You have been brainwashed! You are no longer a revolutionary! Your memory is hazy from the time you were a rebel...</span>");
  h.visibleMessage(`<span class='notice'>${escapeHtml(h.name)} looks like they just remembered their real allegiance!</span>`);
}

// terrible_conversion_proc(): a head revolutionary's flash converts whoever it blinds
world.events.on("revFlashCheck", (user: Mob, out: { isHead: boolean }) => {
  const r = user.mind?.hasAntagDatum(Revolutionary);
  if (revState.active && r?.head) out.isHead = true;
});
world.events.on("revFlashConvert", (target: Mob, user: Mob, out: { converted: boolean }) => {
  if (!(target instanceof Human) || !(user instanceof Human)) return;
  out.converted = convert(target, user);
});

// Security and the captain get mindshields at roundstart like the original outfits
world.events.on("roundStart", () => {
  for (const m of world.mobs) if (m instanceof Human && m.job && ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "Head of Personnel"].includes(m.job)) m.traits.add(Trait.Mindshield);
});

class RevolutionSubsystem extends Subsystem {
  override name = "revolution";
  override wait = 50;
  override priority = 86;
  override fire() {
    if (!revState.active || SSticker.phase !== "playing") return;
    // speedy_revolution: twenty minutes in, every nuke on the station arms itself
    if (revState.speedyEndsAt && Date.now() > revState.speedyEndsAt && !revState.speedyDone) {
      revState.speedyDone = true;
      world.events.emit("speedyRevolutionNukes");
    }
    const hs = heads();
    if (revState.endWhenHeadsDead && hs.length && hs.every((h) => h.stat === Stat.Dead || h.z !== world.stationZ)) {
      SSticker.endRound("The heads of staff were killed or exiled! The revolutionaries win!");
      revState.active = false;
      return;
    }
    if (revState.headrevs.length && revState.headrevs.every((h) => h.destroyed || h.stat === Stat.Dead || h.z !== world.stationZ)) {
      SSticker.endRound("The heads of staff managed to stop the revolution!");
      revState.active = false;
    }
  }
}
Master.add(new RevolutionSubsystem());

/** The revolution modes: plain, extended (it doesn't end when the heads die) and speedy (nukes after 20 minutes) */
function revolutionMode(id: string, opts: { endWhenHeadsDead: boolean; speedy: boolean }) {
  registerMode(id, () => ({
    name: id,
    publicName: "secret",
    minPlayers: 20,
    probability: id === "revolution" ? 2 : 0,
    postSetup(crew: Player[]) {
      revState.active = true;
      revState.headrevs = [];
      revState.revs = [];
      revState.endWhenHeadsDead = opts.endWhenHeadsDead;
      revState.speedyEndsAt = opts.speedy ? Date.now() + 20 * 60 * 1000 : 0;
      revState.speedyDone = false;
      const n = Math.max(1, Math.min(3, Math.floor(crew.length / 8)));
      for (const h of pickCandidates(crew, "revolutionary", n, [...HEADS, "Warden", "Security Officer", "Detective", "AI", "Cyborg"])) {
        const r = new Revolutionary();
        r.head = true;
        const flash = world.spawn<Item>("/obj/item/assembly/flash/handheld", h.getTurf());
        if (!h.putInHands(flash, false)) (h.slots.back as any)?.storageInsert?.(flash, null, true);
        mindOf(h).addAntagDatum(r);
      }
      void JOBS;
    },
    announce() {
      world.broadcast("<b>The current game mode is - Revolution!</b><br><b>Some crewmembers are attempting to start a revolution!<br>Revolutionaries - Kill the Captain, HoP, HoS, CE, RD and CMO. Convert other crewmembers (excluding the heads of staff, and security officers) to your cause by flashing them. Protect your leaders.<br>Personnel - Protect the heads of staff. Kill the leaders of the revolution, and brainwash the other revolutionaries (by implanting them with mindshields).</b>");
    },
  }));
}
revolutionMode("revolution", { endWhenHeadsDead: true, speedy: false });
revolutionMode("extended_revolution", { endWhenHeadsDead: false, speedy: false });
revolutionMode("speedy_revolution", { endWhenHeadsDead: false, speedy: true });

// mind_transfer: a revolutionary's mind resists the swap
mindswapResistantRoles.push(Revolutionary);
