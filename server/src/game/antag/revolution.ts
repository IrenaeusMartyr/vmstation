// the revolution. ported from modules/antagonists/revolution. head revs flash people into the revolution,
// mindshields stop it (and deconvert). kill or exile the heads of staff to win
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

const HEADS = ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"];

export const revState = { active: false, headrevs: [] as Human[], revs: [] as Human[] };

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
  override id = "rev";
  override name = "Revolutionary";
  override roleColor = "#c00";
  head = false;
  override onGain() {
    super.onGain();
    this.objectives.push(new KillHeadsObjective(this));
    (this.head ? revState.headrevs : revState.revs).push(this.body!);
    if (this.head) this.name = "Head Revolutionary";
  }
  override greet() {
    if (this.head) super.greet();
    else this.body?.toChat("<span class='userdanger'>You are now a revolutionary! Help your cause. Do not harm your fellow freedom fighters. You can identify your comrades by... well, they'll tell you. Help them kill the heads to win the revolution!</span>");
    const all = [...revState.headrevs, ...revState.revs].filter((h) => h !== this.body).map((h) => escapeHtml(h.realName));
    if (all.length) this.body?.toChat(`<span class='notice'>Your comrades: ${all.join(", ")}</span>`);
  }
}

export function isRev(m: Mob) {
  return m instanceof Human && m.antags.has("rev");
}

export function convert(h: Human, by: Human | null) {
  if (h.antags.has("rev") || h.hasTrait(Trait.Mindshield) || (h.job && HEADS.includes(h.job))) return false;
  const r = new Revolutionary(h);
  r.onGain();
  r.greet();
  log(LogCategory.Game, `${by?.ckey ?? "?"} converted ${h.ckey}/${h.realName} to the revolution`);
  return true;
}

export function deconvert(h: Human) {
  const r = h.antags.get("rev") as Revolutionary | undefined;
  if (!r || r.head) return;
  h.antags.delete("rev");
  revState.revs = revState.revs.filter((x) => x !== h);
  h.toChat("<span class='userdanger'>You have been brainwashed! You are no longer a revolutionary! Your memory is hazy from the time you were a rebel...</span>");
  h.visibleMessage(`<span class='notice'>${escapeHtml(h.name)} looks like they just remembered their real allegiance!</span>`);
}

// flashing someone as a head rev converts them
world.events.on("flashed", (target: Mob, user: Mob | null, targeted: boolean) => {
  if (!targeted || !revState.active || !(target instanceof Human) || !(user instanceof Human)) return;
  const r = user.antags.get("rev") as Revolutionary | undefined;
  if (!r?.head) return;
  if (target.hasTrait(Trait.Mindshield)) {
    user.toChat("<span class='warning'>They're too close-minded to be converted!</span>");
    return;
  }
  convert(target, user);
});

/** mindshield implanter. sec gets these in the og (via outfit). implanting a rev deconverts them */
export class MindshieldImplanter extends BaseItem {
  override type = "/obj/item/implanter/mindshield";
  used = false;
  override async attack(target: Mob, user: Mob) {
    if (this.used || !(target instanceof Human)) return;
    if (target !== user) {
      target.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} is attempting to implant ${escapeHtml(target.name)}.</span>`);
      if (!(await user.doAfter(50, target))) return;
    }
    this.used = true;
    this.iconState = "implanter0";
    target.traits.add(Trait.Mindshield);
    target.toChat("<span class='notice'>You feel a sense of peace and security. You are now protected from brainwashing.</span>");
    deconvert(target);
    log(LogCategory.Game, `${user.ckey} mindshielded ${target.ckey}/${target.realName}`);
  }
}
registerType("/obj/item/implanter/mindshield", MindshieldImplanter);

// security and the captain get mindshields at roundstart like the og outfits
world.events.on("roundStart", () => {
  for (const m of world.mobs) if (m instanceof Human && m.job && ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "Head of Personnel"].includes(m.job)) m.traits.add(Trait.Mindshield);
});

class RevolutionSubsystem extends Subsystem {
  override name = "revolution";
  override wait = 50;
  override priority = 86;
  override fire() {
    if (!revState.active || SSticker.phase !== "playing") return;
    const hs = heads();
    if (hs.length && hs.every((h) => h.stat === Stat.Dead || h.z !== world.stationZ)) {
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

registerMode("revolution", () => ({
  name: "revolution",
  publicName: "secret",
  minPlayers: 20,
  probability: 2,
  postSetup(crew: Player[]) {
    revState.active = true;
    revState.headrevs = [];
    revState.revs = [];
    const n = Math.max(1, Math.min(3, Math.floor(crew.length / 8)));
    for (const h of pickCandidates(crew, "revolutionary", n, [...HEADS, "Warden", "Security Officer", "Detective", "AI", "Cyborg"])) {
      const r = new Revolutionary(h);
      r.head = true;
      r.onGain();
      const flash = world.spawn<Item>("/obj/item/assembly/flash/handheld", h.getTurf());
      if (!h.putInHands(flash, false)) (h.slots.back as any)?.storageInsert?.(flash, null, true);
      r.greet();
    }
    void JOBS;
  },
  announce() {
    world.broadcast("<b>The current game mode is - Revolution!</b><br><b>Some crewmembers are attempting to start a revolution!<br>Revolutionaries - Kill the Captain, HoP, HoS, CE, RD and CMO. Convert other crewmembers (excluding the heads of staff, and security officers) to your cause by flashing them. Protect your leaders.<br>Personnel - Protect the heads of staff. Kill the leaders of the revolution, and brainwash the other revolutionaries (by implanting them with mindshields).</b>");
  },
}));
