// Jellypeople and their branches, from species_types/jellypeople.dm: jellypeople live on their slime jelly blood,
// regrow limbs from it and eat their own limbs when it runs low. Slimepeople split into spare bodies and hop
// between them, even after death. Stargazers send thoughts and link minds. Luminescents are in luminescents.ts.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Human } from "./human";
import { Living, GRAB_AGGRESSIVE } from "./living";
import { Species, registerSpecies } from "./species";
import { getNumLegs } from "./limbs";
import { getMissingLimbs, regenerateLimb, regenerateLimbs } from "./bodyparts";
import { getDNA, updateappearance, domutcheck } from "../genetics/dna";
import { InnateAction, ActionCheck } from "../action";
import { antiMagicCheck } from "../combat/anti_magic";
import { registerUI } from "../ui";
import { prompts } from "../input";
import { followLink } from "./observer";
import { log, LogCategory } from "../../log";
import { pick, prob, pThem } from "../util";
import { mindOf, type Mind } from "../mind";

export const BLOOD_VOLUME_SLIME_SPLIT = 1120;
const BLOOD_VOLUME_NORMAL = 560;
const BLOOD_VOLUME_OKAY = 336;
const BLOOD_VOLUME_BAD = 224;
const NUTRITION_LEVEL_STARVING = 150;
const NUTRITION_LEVEL_WELL_FED = 450;
const SLIME_ICONS = "icons/mob/actions/actions_slime";

/** isjellyperson() */
export const isJelly = (m: unknown): m is Human => m instanceof Human && m.species instanceof JellySpecies;
/** isslimeperson() */
const isSlimeperson = (m: unknown): m is Human => m instanceof Human && m.species instanceof SlimeSpecies;

/** GLOB.dead_mob_list */
const deadMobList = () => [...world.mobs].filter((M) => M.stat === Stat.Dead);

/** sanitize(): what a typed message is allowed to be */
const sanitize = (t: string | null) => e((t ?? "").trim());

// ---- jellypeople ----
/** /datum/action/innate/regenerate_limbs */
class RegenerateLimbsAction extends InnateAction {
  override name = "Regenerate Limbs";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "slimeheal";
  override iconIcon = SLIME_ICONS;
  override backgroundIconState = "bg_alien";
  override isAvailable(): boolean {
    if (!super.isAvailable()) return false;
    const H = this.owner as Human;
    if (getMissingLimbs(H).length < 1) return false;
    return H.bloodVolume >= BLOOD_VOLUME_OKAY + 40;
  }
  override activate() {
    const H = this.owner as Human;
    let limbsToHeal = getMissingLimbs(H);
    if (limbsToHeal.length < 1) {
      H.toChat("<span class='notice'>You feel intact enough as it is.</span>");
      return;
    }
    H.toChat(`<span class='notice'>You focus intently on your missing ${limbsToHeal.length >= 2 ? "limbs" : "limb"}...</span>`);
    if (H.bloodVolume >= 40 * limbsToHeal.length + BLOOD_VOLUME_OKAY) {
      regenerateLimbs(H);
      H.bloodVolume -= 40 * limbsToHeal.length;
      H.toChat("<span class='notice'>...and after a moment you finish reforming!</span>");
      return;
    } else if (H.bloodVolume >= 40) {
      // We can partially heal some limbs
      while (H.bloodVolume >= BLOOD_VOLUME_OKAY + 40) {
        const healedLimb = pick(limbsToHeal);
        if (healedLimb) regenerateLimb(H, healedLimb);
        limbsToHeal = limbsToHeal.filter((x) => x !== healedLimb);
        H.bloodVolume -= 40;
      }
      H.toChat("<span class='warning'>...but there is not enough of you to fix everything! You must attain more mass to heal completely!</span>");
      return;
    }
    H.toChat("<span class='warning'>...but there is not enough of you to go around! You must attain more mass to heal!</span>");
  }
}

/** /datum/species/jelly: entirely alien beings that seem to be made entirely out of gel */
export class JellySpecies extends Species {
  regenerateLimbs: RegenerateLimbsAction | null = null;
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    this.regenerateLimbs?.remove(C);
    C.removeLanguage("slime");
    C.faction = C.faction.filter((f) => f !== "slime");
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    C.faction = C.faction.filter((f) => f !== "slime");
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    C.grantLanguage("slime");
    this.regenerateLimbs = new RegenerateLimbsAction();
    this.regenerateLimbs.grant(C);
    if (!C.faction.includes("slime")) C.faction.push("slime");
  }
  override specLife(H: Human) {
    // can't farm slime jelly from a dead slime/jelly person indefinitely
    if (H.stat === Stat.Dead) return;
    if (!H.bloodVolume) {
      H.bloodVolume += 5;
      H.adjustBruteLoss(5);
      H.toChat("<span class='danger'>You feel empty!</span>");
    }
    if (H.bloodVolume < BLOOD_VOLUME_NORMAL && H.nutrition >= NUTRITION_LEVEL_STARVING) {
      H.bloodVolume += 3;
      H.adjustNutrition(-2.5);
    }
    if (H.bloodVolume < BLOOD_VOLUME_OKAY && prob(5)) H.toChat("<span class='danger'>You feel drained!</span>");
    if (H.bloodVolume < BLOOD_VOLUME_BAD) this.cannibalizeBody(H);
    this.regenerateLimbs?.updateButtonIcon();
  }
  /** Cannibalize_Body() */
  private cannibalizeBody(H: Human) {
    const missing = getMissingLimbs(H);
    let limbsToConsume = ["r_arm", "l_arm", "r_leg", "l_leg"].filter((l) => !missing.includes(l));
    if (!limbsToConsume.length) {
      H.losebreath++;
      return;
    }
    // Legs go before arms
    if (getNumLegs(H, false)) limbsToConsume = limbsToConsume.filter((l) => l !== "r_arm" && l !== "l_arm");
    const consumedLimb = H.getBodypart(pick(limbsToConsume));
    if (!consumedLimb) return;
    consumedLimb.dropLimb();
    H.toChat(`<span class='userdanger'>Your ${e(consumedLimb.name)} is drawn back into your body, unable to maintain its shape!</span>`);
    consumedLimb.qdel();
    H.bloodVolume += 20;
  }
}
registerSpecies("/datum/species/jelly", JellySpecies);

// ---- slimepeople: able to split like slimes, retaining a single mind that can swap between bodies at will, even after death ----
/** /datum/action/innate/split_body */
class SplitBodyAction extends InnateAction {
  override name = "Split Body";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "slimesplit";
  override iconIcon = SLIME_ICONS;
  override backgroundIconState = "bg_alien";
  override isAvailable(): boolean {
    if (!super.isAvailable()) return false;
    return (this.owner as Human).bloodVolume >= BLOOD_VOLUME_SLIME_SPLIT;
  }
  override activate() {
    void this.split();
  }
  private async split() {
    const H = this.owner as Human;
    if (!isSlimeperson(H)) return;
    H.visibleMessage(`<span class='notice'>${e(H.name)} gains a look of concentration while standing perfectly still.</span>`, "<span class='notice'>You focus intently on moving your body while standing perfectly still...</span>");
    H.notransform = true;
    if (await H.doAfter(6000, H, { needHands: false })) {
      if (H.bloodVolume >= BLOOD_VOLUME_SLIME_SPLIT) this.makeDupe();
      else H.toChat("<span class='warning'>...but there is not enough of you to go around! You must attain more mass to split!</span>");
    } else H.toChat("<span class='warning'>...but fail to stand perfectly still!</span>");
    H.notransform = false;
  }
  /** make_dupe() */
  makeDupe() {
    const H = this.owner as Human;
    const spare = world.spawn<Human>("/mob/living/carbon/human", H.loc);
    spare.underwear = "Nude";
    getDNA(H).transferIdentity(spare, true);
    spare.features.mcolor = pick(["FFFFFF", "7F7F7F", "7FFF7F", "7F7FFF", "FF7F7F", "7FFFFF", "FF7FFF", "FFFF7F"]);
    spare.realName = getDNA(spare).realName;
    spare.name = getDNA(spare).realName;
    updateappearance(spare, true, true);
    domutcheck(spare);
    spare.step(pick([1, 2, 4, 8]));
    H.bloodVolume *= 0.45;
    H.notransform = false;
    const originDatum = H.species as SlimeSpecies;
    if (!originDatum.bodies.includes(spare)) originDatum.bodies.push(spare);
    (spare.species as SlimeSpecies).bodies = originDatum.bodies;
    world.events.emit("transferTraitDatums", H, spare);
    mindOf(H).transferTo(spare);
    spare.visibleMessage(`<span class='warning'>${e(H.name)} distorts as a new body "steps out" of ${pThem(H)}.</span>`, "<span class='notice'>...and after a moment of disorentation, you're besides yourself!</span>");
  }
}

/** /datum/action/innate/swap_body */
export class SwapBodyAction extends InnateAction {
  override name = "Swap Body";
  override checkFlags = ActionCheck.None;
  override buttonIconState = "slimeswap";
  override iconIcon = SLIME_ICONS;
  override backgroundIconState = "bg_alien";
  override activate() {
    const owner = this.owner;
    if (!isSlimeperson(owner)) {
      owner?.toChat("<span class='warning'>You are not a slimeperson.</span>");
      this.remove(owner);
    } else this.uiInteract(owner);
  }
  /** ui_interact(): the slime_swap_body window, with ui_data()'s bodies */
  private uiInteract(user: Human) {
    const SS = user.species as SlimeSpecies;
    const options: { id: string; name: string }[] = [];
    for (const body of [...SS.bodies]) {
      if (body.destroyed || !isSlimeperson(body)) {
        SS.bodies.splice(SS.bodies.indexOf(body), 1);
        continue;
      }
      const stat = body.stat === Stat.Conscious ? "Conscious" : body.stat === Stat.Unconscious ? "Unconscious" : body.stat === Stat.Dead ? "Dead" : "error";
      const occupied = body === user ? "owner" : mindOf(body).active ? "stranger" : "available";
      const swappable = occupied === "available" && this.canSwap(body);
      options.push({ id: String(body.id), name: `${body.name}: ${stat}, ${body.getTurf()?.area?.name ?? "somewhere"}, ${body.bloodVolume} jelly (${swappable ? "available" : occupied === "available" ? "unavailable" : occupied})` });
    }
    user.client?.openWindow({ id: "picker:slimeswap", kind: "picker", title: this.name, width: 400, height: 400, data: { ui: "slimeswap", action: "swap", arg: "ref", options } });
  }
  /** ui_act("swap") */
  uiAct(params: Record<string, unknown>) {
    const H = this.owner;
    if (!isSlimeperson(H)) return;
    if (!mindOf(H).active) return;
    const SS = H.species as SlimeSpecies;
    const selected = SS.bodies.find((b) => String(b.id) === String(params.ref));
    if (!selected || !this.canSwap(selected)) return;
    H.client?.closeWindow?.("picker:slimeswap");
    this.swapToDupe(mindOf(H), selected);
  }
  /** can_swap() */
  canSwap(dupe: Human): boolean {
    const H = this.owner;
    if (!isSlimeperson(H)) return false;
    const SS = H.species as SlimeSpecies;
    // Is there a body? Is it a slimeperson?
    if (dupe.destroyed || !isSlimeperson(dupe)) {
      const i = SS.bodies.indexOf(dupe);
      if (i >= 0) SS.bodies.splice(i, 1);
      return false;
    }
    // Is it alive? Is it awake?
    if (dupe.stat === Stat.Dead || dupe.stat !== Stat.Conscious) return false;
    // Is it unoccupied?
    if (mindOf(dupe).active) return false;
    // Do we actually own it?
    return SS.bodies.includes(dupe);
  }
  /** swap_to_dupe() */
  swapToDupe(M: Mind, dupe: Human) {
    // sanity check
    if (!this.canSwap(dupe)) return;
    const current = M.current as Living;
    if (current.stat === Stat.Conscious) current.visibleMessage(`<span class='notice'>${e(current.name)} stops moving and starts staring vacantly into space.</span>`, "<span class='notice'>You stop moving this body...</span>");
    else current.toChat("<span class='notice'>You abandon this body...</span>");
    world.events.emit("transferTraitDatums", current, dupe);
    M.transferTo(dupe);
    dupe.visibleMessage(`<span class='notice'>${e(dupe.name)} blinks and looks around.</span>`, "<span class='notice'>...and move this one instead.</span>");
  }
}
registerUI("slimeswap", (p, action, params) => {
  const H = p.mob;
  if (action !== "swap" || !isSlimeperson(H)) return;
  (H.species as SlimeSpecies).swapBody?.uiAct(params);
});

/** /datum/species/jelly/slime */
export class SlimeSpecies extends JellySpecies {
  slimeSplit: SplitBodyAction | null = null;
  bodies: Human[] = [];
  swapBody: SwapBodyAction | null = null;
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    this.slimeSplit?.remove(C);
    this.swapBody?.remove(C);
    // This means that the other bodies maintain a link, so if someone mindswapped into them, they'd still be shared.
    const i = this.bodies.indexOf(C);
    if (i >= 0) this.bodies.splice(i, 1);
    this.bodies = [];
    C.bloodVolume = Math.min(C.bloodVolume, BLOOD_VOLUME_NORMAL);
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    this.slimeSplit = new SplitBodyAction();
    this.slimeSplit.grant(C);
    this.swapBody = new SwapBodyAction();
    this.swapBody.grant(C);
    if (!this.bodies.length) this.bodies = [C];
    else if (!this.bodies.includes(C)) this.bodies.push(C);
  }
  override specDeath(_gibbed: boolean, H: Human) {
    if (!this.slimeSplit || !this.swapBody) return;
    if (!mindOf(H).active) return;
    const availableBodies = this.bodies.filter((L) => L !== H && this.swapBody!.canSwap(L));
    if (!availableBodies.length) return;
    this.swapBody.swapToDupe(mindOf(H), pick(availableBodies));
  }
  /** If you're cloned you get your body pool back */
  override copyPropertiesFrom(oldSpecies: Species) {
    this.bodies = (oldSpecies as SlimeSpecies).bodies;
  }
  override specLife(H: Human) {
    if (H.bloodVolume >= BLOOD_VOLUME_SLIME_SPLIT) {
      if (prob(5)) H.toChat("<span class='notice'>You feel very bloated!</span>");
    } else if (H.nutrition >= NUTRITION_LEVEL_WELL_FED) {
      H.bloodVolume += 3;
      H.adjustNutrition(-2.5);
    }
    super.specLife(H);
  }
}
registerSpecies("/datum/species/jelly/slime", SlimeSpecies);

// ---- stargazers ----
/** /datum/action/innate/linked_speech */
class LinkedSpeechAction extends InnateAction {
  override name = "Slimelink";
  override desc = "Send a psychic message to everyone connected to your slime link.";
  override buttonIconState = "link_speech";
  override iconIcon = SLIME_ICONS;
  override backgroundIconState = "bg_alien";
  constructor(readonly species: StargazerSpecies) {
    super();
  }
  override activate() {
    void this.send();
  }
  private async send() {
    const H = this.owner as Living;
    if (!this.species || !this.species.linkedMobs.includes(H)) {
      H.toChat("<span class='warning'>The link seems to have been severed...</span>");
      this.remove(H);
      return;
    }
    const message = sanitize(await prompts.text(H, "Slime Telepathy", "Message:", 1024));
    if (!this.species || !this.species.linkedMobs.includes(H)) {
      H.toChat("<span class='warning'>The link seems to have been severed...</span>");
      this.remove(H);
      return;
    }
    if (H.destroyed || H.stat === Stat.Dead) {
      this.species.unlinkMob(H);
      return;
    }
    if (message) this.species.linkedSay(H, message);
  }
}

/** /datum/action/innate/project_thought */
class ProjectThoughtAction extends InnateAction {
  override name = "Send Thought";
  override desc = "Send a private psychic message to someone you can see.";
  override buttonIconState = "send_mind";
  override iconIcon = SLIME_ICONS;
  override backgroundIconState = "bg_alien";
  override activate() {
    void this.send();
  }
  private async send() {
    const H = this.owner as Human;
    if (H.stat === Stat.Dead) return;
    if (!(H.species instanceof StargazerSpecies)) return;
    const options = world.oview(H, 7).filter((Ms): Ms is Living => Ms instanceof Living);
    const choice = await prompts.choose(H, "Send thought to?", options.map((M) => M.name));
    const M = options.find((x) => x.name === choice);
    if (!M) return;
    if (antiMagicCheck(M, false, false, true, 0)) {
      H.toChat(`<span class='notice'>As you try to communicate with ${e(M.name)}, you're suddenly stopped by a vision of a massive tinfoil wall that streches beyond visible range. It seems you've been foiled.</span>`);
      return;
    }
    const msg = sanitize(await prompts.text(H, "Telepathy", "Message:", 1024));
    if (msg) projectThought(H, M, msg);
  }
}

/** project_thought's message, once it's written */
export function projectThought(H: Human, M: Living, msg: string) {
  if (antiMagicCheck(M, false, false, true, 0)) {
    H.toChat(`<span class='notice'>As you try to communicate with ${e(M.name)}, you're suddenly stopped by a vision of a massive tinfoil wall that streches beyond visible range. It seems you've been foiled.</span>`);
    return;
  }
  log(LogCategory.Say, `${H.userkey ?? "npc"}/${H.name} -> ${M.userkey ?? "npc"}/${M.name} (slime telepathy): ${msg}`);
  M.toChat(`<span class='notice'>You hear an alien voice in your head... </span><font color=#008CA2>${msg}</font>`);
  H.toChat(`<span class='notice'>You telepathically said: "${msg}" to ${e(M.name)}</span>`);
  for (const dead of deadMobList()) {
    if (!dead.isType("/mob/dead/observer")) continue;
    dead.toChat(`${followLink(H)} <span class='name'>${e(H.name)}</span> <span class='alertalien'>Slime Telepathy --> </span> ${followLink(M)} <span class='name'>${e(M.name)}</span> <span class='noticealien'>${msg}</span>`);
  }
}

/** /datum/action/innate/link_minds */
class LinkMindsAction extends InnateAction {
  override name = "Link Minds";
  override desc = "Link someone's mind to your Slime Link, allowing them to communicate telepathically with other linked minds.";
  override buttonIconState = "mindlink";
  override iconIcon = SLIME_ICONS;
  override backgroundIconState = "bg_alien";
  constructor(readonly species: StargazerSpecies) {
    super();
  }
  override activate() {
    void this.link();
  }
  private async link() {
    const H = this.owner as Human;
    if (!(H.species instanceof StargazerSpecies)) return;
    if (!H.pulling || !(H.pulling instanceof Living) || H.grabState < GRAB_AGGRESSIVE) {
      H.toChat("<span class='warning'>You need to aggressively grab someone to link minds!</span>");
      return;
    }
    const target = H.pulling;
    H.toChat(`<span class='notice'>You begin linking ${e(target.name)}'s mind to yours...</span>`);
    target.toChat("<span class='warning'>You feel a foreign presence within your mind...</span>");
    if (await H.doAfter(6000, target)) {
      if (H.pulling !== target || H.grabState < GRAB_AGGRESSIVE) return;
      if (this.species.linkMob(target)) H.toChat(`<span class='notice'>You connect ${e(target.name)}'s mind to your slime link!</span>`);
      else {
        H.toChat(`<span class='warning'>You can't seem to link ${e(target.name)}'s mind...</span>`);
        target.toChat("<span class='warning'>The foreign presence leaves your mind.</span>");
      }
    }
  }
}

/** /datum/species/jelly/stargazer */
export class StargazerSpecies extends JellySpecies {
  projectThought: ProjectThoughtAction | null = null;
  linkMinds: LinkMindsAction | null = null;
  linkedMobs: (Living | null)[] = [];
  linkedActions: (LinkedSpeechAction | null)[] = [];
  slimelinkOwner: Human | null = null;
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    for (const M of [...this.linkedMobs]) if (M) this.unlinkMob(M);
    this.projectThought?.remove(C);
    this.linkMinds?.remove(C);
  }
  override specDeath(gibbed: boolean, H: Human) {
    super.specDeath(gibbed, H);
    for (const M of [...this.linkedMobs]) if (M) this.unlinkMob(M);
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    this.projectThought = new ProjectThoughtAction();
    this.projectThought.grant(C);
    this.linkMinds = new LinkMindsAction(this);
    this.linkMinds.grant(C);
    this.slimelinkOwner = C;
    this.linkMob(C);
  }
  /** link_mob() */
  linkMob(M: Living): boolean {
    if (M.destroyed || M.stat === Stat.Dead) return false;
    // mindshield implant, no dice
    if (M.hasTrait(Trait.Mindshield)) return false;
    if (antiMagicCheck(M, false, false, true, 0)) return false;
    if (this.linkedMobs.includes(M)) return false;
    this.linkedMobs.push(M);
    M.toChat(`<span class='notice'>You are now connected to ${e(this.slimelinkOwner?.realName ?? "")}'s Slime Link.</span>`);
    const action = new LinkedSpeechAction(this);
    this.linkedActions.push(action);
    action.grant(M);
    return true;
  }
  /** unlink_mob() */
  unlinkMob(M: Living) {
    const linkId = this.linkedMobs.indexOf(M);
    if (linkId < 0) return;
    this.linkedActions[linkId]?.remove(M);
    M.toChat(`<span class='notice'>You are no longer connected to ${e(this.slimelinkOwner?.realName ?? "")}'s Slime Link.</span>`);
    this.linkedMobs[linkId] = null;
    this.linkedActions[linkId] = null;
  }
  /** The linked_speech message, once it's written */
  linkedSay(H: Living, message: string) {
    const msg = `<i><font color=#008CA2>[${e(this.slimelinkOwner?.realName ?? "")}'s Slime Link] <b>${e(H.name)}:</b> ${message}</font></i>`;
    log(LogCategory.Say, `${H.userkey ?? "npc"}/${H.name} (slime link of ${this.slimelinkOwner?.realName}): ${message}`);
    for (const M of [...this.linkedMobs]) {
      if (!M) continue;
      if (M.destroyed || M.stat === Stat.Dead) {
        this.unlinkMob(M);
        continue;
      }
      M.toChat(msg);
    }
    for (const M of deadMobList()) M.toChat(`${followLink(H)} ${msg}`);
  }
}
registerSpecies("/datum/species/jelly/stargazer", StargazerSpecies);

