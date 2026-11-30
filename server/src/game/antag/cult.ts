// the cult of Nar'Sie. ported from modules/antagonists/cult (2019 blood cult).
// draw runes in your own blood with the ritual dagger, convert the crew, sacrifice the target, summon the geometer
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Effect } from "../effects/effects";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AntagDatum, Objective, pickCandidates, possibleTargets } from "./antag";
import { registerMode } from "../gamemodes/modes";
import { registerUI } from "../ui";
import { SSticker } from "../ticker";
import { priorityAnnounce } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, shuffle, prob } from "../util";
import type { Player } from "../../net/player";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";

export const cultState = { active: false, target: null as Human | null, sacrificed: false, summonAreas: [] as string[], summoned: false };

const RUNES: Record<string, { name: string; desc: string; icon: string; cultists: number; invocation: string }> = {
  convert: { name: "Offer", desc: "Converts a non-cultist on the rune, or sacrifices them if they're the target or can't be converted. Needs 2 cultists to convert.", icon: "3", cultists: 1, invocation: "Mah'weyh pleggh at e'ntrath!" },
  teleport: { name: "Teleport", desc: "Teleports everything on it to another teleport rune.", icon: "2", cultists: 1, invocation: "Sas'so c'arta forbici!" },
  empower: { name: "Empower", desc: "Heals and refreshes the cultists standing on it.", icon: "5", cultists: 1, invocation: "H'drak v'loso, mir'kanas verbot!" },
  narsie: { name: "Summon Nar'Sie", desc: "Tears apart dimensional barriers, calling forth the Geometer. Requires 9 cultists, the sacrifice complete, and one of the summoning areas.", icon: "main1", cultists: 9, invocation: "TOC-AR NAR'SIE!!" },
};

class SacrificeObjective extends Objective {
  explanation = "Sacrifice the target.";
  constructor(owner: AntagDatum) {
    super(owner);
    if (cultState.target) this.explanation = `Sacrifice ${cultState.target.realName}, the ${cultState.target.job}, via invoking an Offer rune with their body on it and three acolytes around it.`;
  }
  check() {
    return cultState.sacrificed || !cultState.target;
  }
}
class SummonObjective extends Objective {
  explanation = "Summon Nar'Sie by invoking the rune 'Summon Nar'Sie'. The summoning can only be done in one of the designated areas.";
  constructor(owner: AntagDatum) {
    super(owner);
    if (cultState.summonAreas.length) this.explanation = `Summon Nar'Sie by invoking the rune 'Summon Nar'Sie' in ${cultState.summonAreas.map((a) => world.areas.get(a)?.name ?? a).join(", ")}. It needs nine acolytes.`;
  }
  check() {
    return cultState.summoned;
  }
}

export class Cultist extends AntagDatum {
  override id = "cultist";
  override name = "Cultist";
  override roleColor = "#960000";
  override onGain() {
    super.onGain();
    this.objectives.push(new SacrificeObjective(this), new SummonObjective(this));
    this.body!.addAction({ id: "cult_comm", name: "Communicate", icon: "icons/mob/actions/actions_cult", state: "cult_comms", use: () => this.body?.client?.send("open:say", { mode: "say" }) });
    this.body!.languages = [...new Set([...this.body!.languages, "narsie"])];
  }
  override greet() {
    super.greet();
    this.body?.toChat("<span class='cult'>You catch a glimpse of the Realm of Nar'Sie, The Geometer of Blood. You now see how flimsy your world is, you see that it should be open to the knowledge of Nar'Sie. Use your ritual dagger (use it in hand) to scribe runes. Talk to the cult with :n... er, with ',n' in their tongue.</span>");
  }
}

export function isCultist(m: Mob | null | undefined) {
  return m instanceof Human && m.antags.has("cultist");
}

export function makeCultist(h: Human) {
  if (isCultist(h)) return;
  const c = new Cultist(h);
  c.onGain();
  c.greet();
  return c;
}

/** the ritual dagger. use it in hand to draw runes */
export class RitualDagger extends Item {
  override type = "/obj/item/melee/cultblade/dagger";
  override attackSelf(user: Mob) {
    if (!isCultist(user)) {
      user.toChat("<span class='warning'>You can't make sense of the markings on the blade.</span>");
      return;
    }
    user.client?.openWindow({ id: "picker:cultrune", kind: "picker", title: "Scribe Rune", width: 300, height: 260, data: { ui: "cultrune", action: "scribe", arg: "rune", options: Object.entries(RUNES).map(([id, r]) => ({ id, name: `${r.name} - ${r.desc}` })) } });
  }
}

registerUI("cultrune", async (p, action, params) => {
  const u = p.mob;
  if (!(u instanceof Human) || !isCultist(u) || action !== "scribe") return;
  const id = String(params.rune);
  const r = RUNES[id];
  const t = u.getTurf();
  if (!r || !t || t.contents.some((c) => c instanceof Rune)) return;
  if (id === "narsie") {
    if (!cultState.sacrificed) {
      u.toChat("<span class='cultlarge'>The sacrifice is not complete. The veil is still too strong!</span>");
      return;
    }
    if (!cultState.summonAreas.includes(t.area.type)) {
      u.toChat("<span class='cultlarge'>The veil is not weak enough here. Go to one of the summoning sites.</span>");
      return;
    }
    priorityAnnounce(`Figments from an eldritch god are being summoned by someone in ${t.area.name} from an unknown dimension. Disrupt the ritual at all costs!`, "Central Command Higher Dimensional Affairs", "sound/ai/spanomalies");
  }
  u.visibleMessage(`<span class='warning'>${escapeHtml(u.name)} cuts open their arm and begins writing in their own blood!</span>`);
  u.adjustBruteLoss(0.5);
  if (!(await u.doAfter(id === "narsie" ? 500 : 40, null))) return;
  const rune = world.spawn<Rune>("/obj/effect/rune", t);
  rune.kind = id;
  rune.iconState = r.icon;
  rune.name = `rune (${r.name})`;
  log(LogCategory.Game, `${u.ckey} scribed a ${r.name} rune at ${t.area.name}`);
});

export class Rune extends Effect {
  override type = "/obj/effect/rune";
  kind = "convert";
  override initialize() {
    super.initialize();
    this.icon = "icons/obj/rune";
    this.color = "#FF0000";
    this.layer = 2.54;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (isCultist(user) || user.isType("/mob/dead")) l.push(`<span class='cult'>Name: ${escapeHtml(RUNES[this.kind]?.name ?? "?")}. ${escapeHtml(RUNES[this.kind]?.desc ?? "")}</span>`);
    return l;
  }
  cultistsNear(): Human[] {
    const out: Human[] = [];
    for (const t of world.turfsInRange(this, 1)) for (const c of t.contents) if (c instanceof Human && isCultist(c) && c.stat === Stat.Conscious) out.push(c);
    return out;
  }
  override attackHand(user: Mob) {
    if (!isCultist(user) || !(user instanceof Human)) return false;
    const r = RUNES[this.kind];
    const invokers = this.cultistsNear();
    if (invokers.length < r.cultists) {
      user.toChat(`<span class='cultitalic'>You need ${r.cultists} cultists around the rune to invoke it!</span>`);
      return true;
    }
    for (const c of invokers) c.say(r.invocation);
    this.invoke(user, invokers);
    return true;
  }
  invoke(user: Human, invokers: Human[]) {
    const t = this.getTurf()!;
    switch (this.kind) {
      case "convert": {
        const victim = t.contents.find((c) => c instanceof Human && !isCultist(c)) as Human | undefined;
        if (!victim) return;
        if (victim === cultState.target || victim.stat === Stat.Dead || victim.hasTrait(Trait.Mindshield) || (victim.job === "Chaplain")) {
          // sacrifice. needs 3 if they're still alive
          if (victim.stat !== Stat.Dead && invokers.length < 3) {
            user.toChat("<span class='cultitalic'>This sacrifice needs three acolytes!</span>");
            return;
          }
          if (victim === cultState.target) {
            cultState.sacrificed = true;
            for (const p of world.players) if (isCultist(p.mob)) p.toChat("<span class='cultlarge'>\"I accept this sacrifice. The veil grows weak. Summon me!\"</span>");
          }
          log(LogCategory.Attack, `${user.ckey} sacrificed ${victim.ckey ?? "npc"}/${victim.realName} on a cult rune`);
          victim.dust();
          return;
        }
        if (invokers.length < 2) {
          user.toChat("<span class='cultitalic'>You need at least two cultists to convert!</span>");
          return;
        }
        victim.toChat("<span class='cultlarge'>Your blood pulses. Your head throbs. The world goes red. All at once you are aware of a horrible, horrible truth. The veil of reality has been ripped away and something evil takes its place.</span>");
        victim.fullyHeal();
        makeCultist(victim);
        log(LogCategory.Game, `${user.ckey} converted ${victim.ckey}/${victim.realName} to the cult`);
        return;
      }
      case "teleport": {
        const others = [...world.atoms.values()].filter((a) => a instanceof Rune && a !== this && a.kind === "teleport") as Rune[];
        if (!others.length) {
          user.toChat("<span class='cultitalic'>There are no other teleport runes!</span>");
          return;
        }
        const dest = pick(others).getTurf();
        if (!dest) return;
        for (const c of [...t.contents]) if (!(c instanceof Rune) && !(c as any).anchored) c.forceMove(dest);
        this.playSound("sound/magic/enter_blood.ogg", 50, true);
        return;
      }
      case "empower":
        for (const c of invokers) {
          c.adjustBruteLoss(-15);
          c.adjustFireLoss(-15);
          c.adjustStaminaLoss(-50);
        }
        return;
      case "narsie":
        cultState.summoned = true;
        world.broadcast("<span class='cultlarge'>NAR'SIE HAS RISEN</span>");
        for (const p of world.players) p.sendSound({ file: "sound/creatures/narsie_rises", volume: 100 });
        log(LogCategory.Game, "Nar'Sie was summoned");
        SSticker.endRound("Nar'Sie has been summoned! The cult wins!");
        return;
    }
  }
}

/** holy water slowly deconverts cultists, like the og */
world.events.on("metabolize", (m: Mob) => {
  if (!(m instanceof Human) || !isCultist(m)) return;
  const holy = (m as any).reagents?.amount("/datum/reagent/water/holywater") ?? 0;
  if (holy > 0 && prob(Math.min(30, holy * 2))) {
    m.antags.delete("cultist");
    m.toChat("<span class='userdanger'>A cooling water washes over your mind. The whispers of the Geometer fade... You are free!</span>");
    log(LogCategory.Game, `${m.ckey} was deconverted from the cult with holy water`);
  }
});

/** cultists hear each other's ",n" speech (handled by languages) and their own chat channel */
registerType("/obj/item/melee/cultblade/dagger", RitualDagger);
registerType("/obj/effect/rune", Rune);

registerMode("cult", () => ({
  name: "cult",
  publicName: "secret",
  minPlayers: 24,
  probability: 2,
  postSetup(crew: Player[]) {
    cultState.active = true;
    cultState.sacrificed = false;
    cultState.summoned = false;
    const cultists = pickCandidates(crew, "cultist", Math.max(2, Math.min(4, Math.floor(crew.length / 8))), ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "Chaplain", "AI", "Cyborg", "Head of Personnel"]);
    const targets = possibleTargets(cultists);
    cultState.target = shuffle(targets)[0] ?? null;
    const areas = shuffle([...world.areas.values()].filter((a) => a.turfs.length > 20 && a.turfs[0].z === world.stationZ && !a.type.includes("maintenance") && !a.type.includes("space"))).slice(0, 3);
    cultState.summonAreas = areas.map((a) => a.type);
    for (const h of cultists) {
      makeCultist(h);
      const dagger = world.spawn<Item>("/obj/item/melee/cultblade/dagger", h.getTurf());
      if (!h.putInHands(dagger, false)) (h.slots.back as any)?.storageInsert?.(dagger, null, true);
    }
  },
  announce() {
    world.broadcast("<b>The current game mode is - Cult!</b><br><b>Some crewmembers are attempting to start a cult!<br>Cultists - complete your objectives. Convert crewmembers to your cause by using the offer rune. Remember - there is no you, there is only the cult.<br>Personnel - Do not let the cult succeed in its mission. Brainwashing them with holy water reverts them to whatever CentCom-allowed faith they had.</b>");
  },
}));
void Living;
