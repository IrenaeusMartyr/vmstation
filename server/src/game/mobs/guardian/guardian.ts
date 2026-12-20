// Guardians and holoparasites (simple_animal/guardian/guardian.dm and _onclick/hud/guardian.dm): a spirit bound to
// its summoner. It hides inside them, manifests to fight, can't stray past its range, passes the damage it takes on
// to them, and dies with them.
import type { HudPacket, Overlay } from "@vmstation/shared";
import { escapeHtml as e, ColourPriority, type Atom } from "../../../engine/atom";
import { Mob, Stat } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { initial } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import { log, LogCategory } from "../../../log";
import { addVerb } from "../../verb_registry";
import { prompts } from "../../input";
import { pollGhostCandidates } from "../../ghost_poll";
import { setUserkey } from "../../mind";
import { followLink } from "../observer";
import { Living } from "../living";
import { Carbon, Human } from "../human";
import { HostileAnimal } from "../simple";
import { pick, pThem, strippedInput, displayTimeText } from "../../util";
import { Changeling } from "../../antag/changeling";
import { GuardianName, possibleNames } from "./naming";

/** ROLE_PAI: the role ban that keeps a ghost out of guardians as well as pAIs */
const ROLE_PAI = "pAI";
/** POLL_IGNORE_HOLOPARASITE */
const POLL_IGNORE_HOLOPARASITE = "holoparasite";
/** HEALTH_THRESHOLD_DEAD */
const HEALTH_THRESHOLD_DEAD = -100;
/** GUARDIAN_HANDS_LAYER */
const GUARDIAN_HANDS_LAYER = 1;
/** ui_health */
const UI_HEALTH = "EAST-1:28,CENTER-1:15";

/** The screen buttons of the guardian HUD */
export enum GuardianButton {
  Manifest = "guardian_manifest",
  Recall = "guardian_recall",
  ToggleMode = "guardian_togglemode",
  ToggleLight = "guardian_togglelight",
  Communicate = "guardian_communicate",
}

type ScreenObj = NonNullable<HudPacket["screenObjs"]>[number];

/** The toggle buttons a guardian's HUD can have (toggle_button_type) */
const TOGGLE_BUTTONS: Record<string, Omit<ScreenObj, "id" | "loc">> = {
  "/obj/screen/guardian/ToggleMode": { icon: "icons/mob/guardian", state: "toggle", name: "Toggle Mode", desc: "Switch between ability modes.", clickable: true },
  "/obj/screen/guardian/ToggleMode/Inactive": { icon: "icons/mob/guardian", state: "notoggle", name: "Toggle Mode", desc: "Switch between ability modes.", clickable: true },
  "/obj/screen/guardian/ToggleMode/Assassin": { icon: "icons/mob/guardian", state: "stealth", name: "Toggle Stealth", desc: "Enter or exit stealth.", clickable: true },
};

/** get_dist() between two turfs; off the same level is too far */
export function getDist(a: Atom | null, b: Atom | null): number {
  if (!a || !b || a.z !== b.z) return Infinity;
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** GLOB.parasites: all currently existing/living guardians */
export const parasites = new Set<Guardian>();

/** hasparasites(): the guardians the mob is a summoner for */
export function hasParasites(L: Mob): Guardian[] {
  return [...parasites].filter((G) => G.summoner === L);
}

// wabbajack_act(): the summoner's new body
world.events.on("wabbajacked", (old: Mob, newMob: Living) => {
  for (const G of hasParasites(old)) {
    G.summoner = newMob;
    G.recall();
    G.toChat("<span class='holoparasite'>Your summoner has changed form!</span>");
  }
});

/** /mob/living/simple_animal/hostile/guardian */
export class Guardian extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/guardian";
  /** if the summoner has reset the guardian already */
  reset = false;
  cooldown = 0;
  summoner: Living | null = null;
  /** how far from the user the spirit can be */
  range = 10;
  /** what sort of toggle button the hud uses */
  toggleButtonType = "/obj/screen/guardian/ToggleMode/Inactive";
  nameDatum = new GuardianName();
  playstyleString = "<span class='holoparasite bold'>You are a standard Guardian. You shouldn't exist!</span>";
  magicFluffString = "<span class='holoparasite'>You draw the Coder, symbolizing bugs and errors. This shouldn't happen! Submit a bug report!</span>";
  techFluffString = "<span class='holoparasite'>BOOT SEQUENCE COMPLETE. ERROR MODULE LOADED. THIS SHOULDN'T HAPPEN. Submit a bug report!</span>";
  carpFluffString = "<span class='holoparasite'>CARP CARP CARP SOME SORT OF HORRIFIC BUG BLAME THE CODERS CARP CARP CARP</span>";
  override bubbleIcon = "guardian";
  /** Initialize(mapload, theme) */
  private initialTheme: string | null = null;

  override initialize() {
    parasites.add(this);
    this.setthemename(this.initialTheme);
    super.initialize();
  }

  override destroy() {
    parasites.delete(this);
    super.destroy();
  }

  /** setthemename(): set the guardian's theme to something cool! */
  setthemename(pickedtheme: string | null) {
    if (!pickedtheme) pickedtheme = pick(["magic", "tech", "carp"]);
    this.nameDatum = pick(possibleNames(pickedtheme, this.nameDatum));
    this.updatetheme(pickedtheme);
  }

  /** updatetheme(): update the guardian's theme to whatever its datum is */
  updatetheme(theme: string) {
    const N = this.nameDatum;
    this.name = `${N.prefixname} ${N.suffixcolour}`;
    this.realName = this.name;
    this.iconLiving = N.parasiteicon;
    this.iconState = N.parasiteicon;
    this.iconDead = N.parasiteicon;
    this.bubbleIcon = N.bubbleicon;
    if (N.stainself) this.addAtomColour(N.colour, ColourPriority.Fixed);
    // Special case holocarp, because #snowflake code
    if (theme === "carp") {
      this.speakEmote = ["gnashes"];
      this.desc = "A mysterious fish that stands by its charge, ever vigilant.";
      this.attacktext = "bites";
      this.attackSound = "sound/weapons/bite.ogg";
    }
  }

  /** Login(): if we have a mind, set its name to ours when it logs in */
  override possessedBy(player: Parameters<Mob["possessedBy"]>[0]) {
    super.possessedBy(player);
    if (this.mind) this.mind.name = this.realName;
    const S = this.summoner;
    if (!S) {
      this.toChat("<span class='holoparasite bold'>For some reason, somehow, you have no summoner. Please report this bug immediately.</span>");
      return;
    }
    this.toChat(`<span class='holoparasite'>You are <font color="${this.nameDatum.colour}"><b>${e(this.realName)}</b></font>, bound to serve ${e(S.realName)}.</span>`);
    this.toChat(`<span class='holoparasite'>You are capable of manifesting or recalling to your master with the buttons on your HUD. You will also find a button to communicate with ${pThem(S)} privately there.</span>`);
    this.toChat(`<span class='holoparasite'>While personally invincible, you will die if ${e(S.realName)} does, and any damage dealt to you will have a portion passed on to ${pThem(S)} as you feed upon ${pThem(S)} to sustain yourself.</span>`);
    this.toChat(this.playstyleString);
  }

  /** Life(): dies if the summoner dies */
  override life(seconds: number) {
    super.life(seconds);
    // update_health_hud(), med_hud_set_health() and med_hud_set_status(): the summoner's health on our displays
    this.updateHud();
    const S = this.summoner;
    if (S && !S.destroyed) {
      if (S.stat === Stat.Dead) {
        this.forceMove(S.loc);
        this.toChat("<span class='danger'>Your summoner has died!</span>");
        this.visibleMessage(`<span class='danger'><B>${e(this.name)} dies along with its user!</B></span>`);
        S.visibleMessage(`<span class='danger'><B>${e(S.name)}'s body is completely consumed by the strain of sustaining ${e(this.name)}!</B></span>`);
        for (const W of [...S.contents]) {
          if (!(W instanceof Item)) continue;
          const dropped = S instanceof Human ? S.dropItemToGround(W) : S.dropItem(W);
          if (!dropped) W.qdel();
        }
        S.dust();
        this.death(true);
        this.qdel();
      }
    } else {
      this.toChat("<span class='danger'>Your summoner has died!</span>");
      this.visibleMessage(`<span class='danger'><B>${e(this.name)} dies along with its user!</B></span>`);
      this.death(true);
      this.qdel();
    }
    this.snapback();
  }

  /** The summoner's health as the guardian's displays show it */
  summonerHealth(): number {
    const S = this.summoner!;
    if (S instanceof Carbon) return Math.floor((Math.abs(HEALTH_THRESHOLD_DEAD - S.health) / Math.abs(HEALTH_THRESHOLD_DEAD - S.maxHealth)) * 100);
    return Math.round(((S.health / S.maxHealth) * 100) / 0.5) * 0.5;
  }

  /** Stat() */
  override statTabs() {
    const tabs = super.statTabs();
    let status = tabs.find((t) => t.name === "Status");
    if (!status) tabs.push((status = { name: "Status", lines: [] }));
    if (this.summoner) status.lines.push(["Summoner Health", `${this.summonerHealth()}%`]);
    if (this.cooldown >= world.time) status.lines.push(["Manifest/Recall Cooldown Remaining", displayTimeText(this.cooldown - world.time)]);
    return tabs;
  }

  /** Move(): returns to summoner if they move out of range */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.snapback();
  }

  /** snapback() */
  snapback() {
    const S = this.summoner;
    if (!S || getDist(S.getTurf(), this.getTurf()) <= this.range) return;
    this.toChat(`<span class='holoparasite'>You moved out of range, and were pulled back! You can only move ${this.range} meters from ${e(S.realName)}!</span>`);
    this.visibleMessage(`<span class='danger'>${e(this.name)} jumps back to its user.</span>`);
    if (S.loc?.isType("/obj/effect")) this.recall(true);
    else {
      world.spawn("/obj/effect/temp_visual/guardian/phase/out", this.loc);
      this.forceMove(S.loc);
      world.spawn("/obj/effect/temp_visual/guardian/phase", this.loc);
    }
  }

  /** is_deployed() */
  isDeployed(): boolean {
    return this.loc !== this.summoner;
  }

  /** AttackingTarget() */
  override attackTarget(t: Atom): boolean {
    if (!this.isDeployed()) {
      this.toChat("<span class='danger'><B>You must be manifested to attack!</span></B>");
      return false;
    }
    return super.attackTarget(t);
  }

  override death(gibbed = false) {
    this.dropAllHeld();
    super.death(gibbed);
    if (this.summoner) {
      this.summoner.toChat(`<span class='danger'><B>Your ${e(this.name)} died somehow!</span></B>`);
      this.summoner.death();
    }
  }

  /** adjustHealth(): the spirit is invincible, but passes on damage to the summoner */
  override adjustHealth(amount: number, _update = true, _forced = false): number {
    const S = this.summoner;
    if (S) {
      if (this.loc === S) return 0;
      S.adjustBruteLoss(amount);
      if (amount > 0) {
        S.toChat(`<span class='danger'><B>Your ${e(this.name)} is under attack! You take damage!</span></B>`);
        S.visibleMessage(`<span class='danger'><B>Blood sprays from ${e(S.name)} as ${e(this.name)} takes damage!</B></span>`);
        if (S.stat === Stat.Unconscious) {
          S.toChat(`<span class='danger'><B>Your body can't take the strain of sustaining ${e(this.name)} in this condition, it begins to fall apart!</span></B>`);
          S.adjustCloneLoss(amount * 0.5); // dying hosts take 50% bonus damage as cloneloss
        }
      }
      this.updateHud();
    }
    return amount;
  }

  override exAct(severity: number) {
    switch (severity) {
      case 1:
        this.gib();
        return;
      case 2:
        this.adjustBruteLoss(60);
        break;
      case 3:
        this.adjustBruteLoss(30);
        break;
    }
  }

  override gib() {
    if (this.summoner) {
      this.summoner.toChat(`<span class='danger'><B>Your ${e(this.name)} was blown up!</span></B>`);
      this.summoner.gib();
    }
    this.ghostize();
    this.qdel();
  }

  /** update_inv_hands(): the held items in the hands, the right one first */
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    for (const [index, hand] of [[1, "r"], [0, "l"]] as const) {
      const I = this.held[index];
      if (I) for (const ov of I.inhandOverlays(hand)) o.push({ ...ov, layer: GUARDIAN_HANDS_LAYER });
    }
    return o;
  }

  /** Manifest() */
  manifest(forced = false): boolean {
    const S = this.summoner;
    if (!S || S.loc?.isType("/obj/effect") || (this.cooldown > world.time && !forced)) return false;
    if (this.loc === S) {
      this.forceMove(S.loc);
      world.spawn("/obj/effect/temp_visual/guardian/phase", this.loc);
      this.cooldown = world.time + 1000;
      this.resetPerspective(null);
      return true;
    }
    return false;
  }

  /** Recall() */
  recall(forced = false): boolean {
    const S = this.summoner;
    if (!S || this.loc === S || (this.cooldown > world.time && !forced)) return false;
    world.spawn("/obj/effect/temp_visual/guardian/phase/out", this.loc);
    this.forceMove(S);
    this.cooldown = world.time + 1000;
    return true;
  }

  /** ToggleMode() */
  toggleMode(_forced = false) {
    this.toChat("<span class='danger'><B>You don't have another mode!</span></B>");
  }

  /** ToggleLight() */
  toggleLight() {
    if (this.lightRange < 3) {
      this.toChat("<span class='notice'>You activate your light.</span>");
      this.lightRange = 3;
    } else {
      this.toChat("<span class='notice'>You deactivate your light.</span>");
      this.lightRange = 0;
    }
  }

  /** Communicate() */
  async communicate() {
    const S = this.summoner;
    if (!S) return;
    const input = strippedInput(await prompts.text(this, "Guardian", "Please enter a message to tell your summoner.", 1024, ""));
    if (!input) return;
    const preliminaryMessage = `<span class='holoparasite bold'>${e(input)}</span>`; // apply basic color/bolding
    const myMessage = `<font color="${this.nameDatum.colour}"><b><i>${e(this.name)}:</i></b></font> ${preliminaryMessage}`; // add source, color source with the guardian's color
    S.toChat(myMessage);
    for (const para of hasParasites(S)) para.toChat(myMessage);
    for (const M of deadMobs()) M.toChat(`${followLink(this)} ${myMessage}`);
    log(LogCategory.Say, `${this.userkey}/(${this.name}) [guardian] ${input}`);
  }

  /** hasmatchingsummoner(): whether the other guardian shares our summoner */
  hasmatchingsummoner(G: Atom): boolean {
    return G instanceof Guardian && G.summoner === this.summoner;
  }

  /** canSuicide() */
  canSuicide(): boolean {
    return false;
  }

  /** Clicking the HUD's buttons (obj/screen/guardian/Click()) */
  override useAction(id: string) {
    switch (id) {
      case GuardianButton.Manifest:
        this.manifest();
        return;
      case GuardianButton.Recall:
        this.recall();
        return;
      case GuardianButton.ToggleMode:
        this.toggleMode();
        return;
      case GuardianButton.ToggleLight:
        this.toggleLight();
        return;
      case GuardianButton.Communicate:
        void this.communicate();
        return;
    }
    super.useAction(id);
  }

  /** obj/screen/healths/guardian with update_health_hud()'s maptext */
  protected healthsScreen(): ScreenObj {
    const text = this.summoner ? `${this.summonerHealth()}%` : undefined;
    return { id: "healths", icon: "icons/mob/guardian", state: "base", loc: UI_HEALTH, name: "summoner health", text, textColor: "#efeeef" };
  }

  protected button(id: GuardianButton, loc: string): ScreenObj {
    switch (id) {
      case GuardianButton.Manifest:
        return { id, loc, icon: "icons/mob/guardian", state: "manifest", name: "Manifest", desc: "Spring forth into battle!", clickable: true };
      case GuardianButton.Recall:
        return { id, loc, icon: "icons/mob/guardian", state: "recall", name: "Recall", desc: "Return to your user.", clickable: true };
      case GuardianButton.ToggleMode:
        return { id, loc, ...(TOGGLE_BUTTONS[this.toggleButtonType] ?? TOGGLE_BUTTONS["/obj/screen/guardian/ToggleMode"]) };
      case GuardianButton.ToggleLight:
        return { id, loc, icon: "icons/mob/guardian", state: "light", name: "Toggle Light", desc: "Glow like star dust.", clickable: true };
      case GuardianButton.Communicate:
        return { id, loc, icon: "icons/mob/guardian", state: "communicate", name: "Communicate", desc: "Communicate telepathically with your user.", clickable: true };
    }
  }

  /** datum/hud/guardian */
  override hudData(): HudPacket {
    const screenObjs: ScreenObj[] = [
      this.healthsScreen(),
      this.button(GuardianButton.Manifest, "CENTER+0:16,SOUTH+0:5"), // ui_hand_position(2)
      this.button(GuardianButton.Recall, "CENTER-1:16,SOUTH+0:5"), // ui_hand_position(1)
      this.button(GuardianButton.ToggleMode, "CENTER+1:18,SOUTH:5"), // ui_storage1
      this.button(GuardianButton.ToggleLight, "WEST:6,SOUTH:5"), // ui_inventory
      this.button(GuardianButton.Communicate, "CENTER-2:14,SOUTH:5"), // ui_back
    ];
    return { kind: "guardian", intent: this.intent, screenObjs, actions: this.actionButtons(), alerts: this.thrownAlerts() };
  }
}

/** GLOB.dead_mob_list */
function deadMobs(): Mob[] {
  return [...world.mobs].filter((M) => M.stat === Stat.Dead);
}

// ---- the summoner's verbs ----

/** The summoners who have each of the Guardian verbs */
const summonerVerbs = {
  comm: new WeakSet<Mob>(),
  recall: new WeakSet<Mob>(),
  reset: new WeakSet<Mob>(),
};

/** guardian_comm() */
async function guardianComm(L: Living) {
  const input = strippedInput(await prompts.text(L, "Message", "Please enter a message to tell your guardian.", 1024, ""));
  if (!input) return;
  const preliminaryMessage = `<span class='holoparasite bold'>${e(input)}</span>`; // apply basic color/bolding
  const myMessage = `<span class='holoparasite bold'><i>${e(L.name)}:</i> ${preliminaryMessage}</span>`; // add source, color source with default grey...
  L.toChat(myMessage);
  for (const G of hasParasites(L)) G.toChat(`<font color="${G.nameDatum.colour}"><b><i>${e(L.name)}:</i></b></font> ${preliminaryMessage}`);
  for (const M of deadMobs()) M.toChat(`${followLink(L)} ${myMessage}`);
  log(LogCategory.Say, `${L.userkey}/(${L.name}) [guardian] ${input}`);
}

/** guardian_recall() */
function guardianRecall(L: Living) {
  for (const G of hasParasites(L)) G.recall();
}

/** guardian_reset() */
async function guardianReset(L: Living) {
  const guardians = hasParasites(L).filter((P) => !P.reset); // clear out guardians that are already reset
  if (!guardians.length) {
    summonerVerbs.reset.delete(L);
    return;
  }
  const names = guardians.map((G) => G.name);
  const picked = await prompts.choose(L, "Pick the guardian you wish to reset", names);
  const G = picked === null ? null : guardians[names.indexOf(picked)];
  if (!G) {
    L.toChat(`<span class='holoparasite'>You decide not to reset ${guardians.length > 1 ? "any of your guardians" : "your guardian"}.</span>`);
    return;
  }
  L.toChat(`<span class='holoparasite'>You attempt to reset <font color="${G.nameDatum.colour}"><b>${e(G.realName)}</b></font>'s personality...</span>`);
  const candidates = await pollGhostCandidates(`Do you want to play as ${L.realName}'s ${G.realName}?`, ROLE_PAI, { pollTime: 10000 });
  if (!candidates.length) {
    L.toChat(`<span class='holoparasite'>There were no ghosts willing to take control of <font color="${G.nameDatum.colour}"><b>${e(G.realName)}</b></font>. Looks like you're stuck with it for now.</span>`);
    return;
  }
  const C = pick(candidates);
  G.toChat("<span class='holoparasite'>Your user reset you, and your body was taken over by a ghost. Looks like they weren't happy with your performance.</span>");
  L.toChat(`<span class='holoparasite bold'>Your <font color="${G.nameDatum.colour}">${e(G.realName)}</font> has been successfully reset.</span>`);
  log(LogCategory.Admin, `${C.userkey} has taken control of (${G.name})`);
  G.ghostize(false);
  G.setthemename(G.nameDatum.theme); // give it a new color, to show it's a new person
  setUserkey(G, C.userkey);
  G.reset = true;
  switch (G.nameDatum.theme) {
    case "tech":
      L.toChat(`<span class='holoparasite'><font color="${G.nameDatum.colour}"><b>${e(G.realName)}</b></font> is now online!</span>`);
      break;
    case "magic":
      L.toChat(`<span class='holoparasite'><font color="${G.nameDatum.colour}"><b>${e(G.realName)}</b></font> has been summoned!</span>`);
      break;
  }
  guardians.splice(guardians.indexOf(G), 1);
  if (!guardians.length) summonerVerbs.reset.delete(L);
}

addVerb({ name: "guardian_comm", label: "Communicate", category: "Guardian", available: (p) => !!p.mob && summonerVerbs.comm.has(p.mob), run: (p) => void guardianComm(p.mob as Living) });
addVerb({ name: "guardian_recall", label: "Recall Guardian", category: "Guardian", available: (p) => !!p.mob && summonerVerbs.recall.has(p.mob), run: (p) => guardianRecall(p.mob as Living) });
addVerb({ name: "guardian_reset", label: "Reset Guardian Player (One Use)", category: "Guardian", available: (p) => !!p.mob && summonerVerbs.reset.has(p.mob), run: (p) => void guardianReset(p.mob as Living) });
addVerb({ name: "guardian_showtype", label: "Check Guardian Type", category: "Guardian", available: (p) => p.mob instanceof Guardian, run: (p) => p.mob!.toChat((p.mob as Guardian).playstyleString) });

// ---- creation ----

/** The guardian types the creators offer, by the names they offer them under */
const GUARDIAN_TYPES: Record<string, string> = {
  Chaos: "/mob/living/simple_animal/hostile/guardian/fire",
  Standard: "/mob/living/simple_animal/hostile/guardian/punch",
  Ranged: "/mob/living/simple_animal/hostile/guardian/ranged",
  Support: "/mob/living/simple_animal/hostile/guardian/healer",
  Explosive: "/mob/living/simple_animal/hostile/guardian/bomb",
  Lightning: "/mob/living/simple_animal/hostile/guardian/beam",
  Protector: "/mob/living/simple_animal/hostile/guardian/protector",
  Charger: "/mob/living/simple_animal/hostile/guardian/charger",
  Assassin: "/mob/living/simple_animal/hostile/guardian/assassin",
  Dextrous: "/mob/living/simple_animal/hostile/guardian/dextrous",
  Gravitokinetic: "/mob/living/simple_animal/hostile/guardian/gravitokinetic",
};

/** /obj/item/guardiancreator: the tarot deck, the holoparasite injector and the holocarp fishsticks */
export class GuardianCreator extends Item {
  override type = "/obj/item/guardiancreator";
  used = false;
  theme = "magic";
  mobName = "Guardian Spirit";
  useMessage = "<span class='holoparasite'>You shuffle the deck...</span>";
  usedMessage = "<span class='holoparasite'>All the cards seem to be blank now.</span>";
  failureMessage = "<span class='holoparasite bold'>..And draw a card! It's...blank? Maybe you should try again later.</span>";
  lingFailure = "<span class='holoparasite bold'>The deck refuses to respond to a souless creature such as you.</span>";
  possibleGuardians = ["Assassin", "Chaos", "Charger", "Explosive", "Lightning", "Protector", "Ranged", "Standard", "Support", "Gravitokinetic"];
  random = true;
  allowmultiple = false;
  allowling = true;
  allowguardian = false;

  override async attackSelf(user: Mob) {
    if (!(user instanceof Living)) return;
    if (user instanceof Guardian && !this.allowguardian) {
      user.toChat(`<span class='holoparasite'>${e(this.mobName)} chains are not allowed.</span>`);
      return;
    }
    if (hasParasites(user).length && !this.allowmultiple) {
      user.toChat(`<span class='holoparasite'>You already have a ${e(this.mobName)}!</span>`);
      return;
    }
    if (user.mind?.hasAntagDatum(Changeling) && !this.allowling) {
      user.toChat(this.lingFailure);
      return;
    }
    if (this.used) {
      user.toChat(this.usedMessage);
      return;
    }
    this.used = true;
    user.toChat(this.useMessage);
    const candidates = await pollGhostCandidates(`Do you want to play as the ${this.mobName} of ${user.realName}?`, ROLE_PAI, { pollTime: 10000, ignoreCategory: POLL_IGNORE_HOLOPARASITE });
    if (candidates.length) {
      const C = pick(candidates);
      await this.spawnGuardian(user, C.userkey);
    } else {
      user.toChat(this.failureMessage);
      this.used = false;
    }
  }

  /** spawn_guardian() */
  async spawnGuardian(user: Living, key: string | null): Promise<Guardian | null> {
    let guardiantype: string | null = "Standard";
    if (this.random) guardiantype = pick(this.possibleGuardians);
    else {
      guardiantype = await prompts.choose(user, `${this.mobName} Creation: Pick the type of ${this.mobName}`, this.possibleGuardians);
      if (!guardiantype) {
        user.toChat(this.failureMessage);
        this.used = false;
        return null;
      }
    }
    const pickedtype = GUARDIAN_TYPES[guardiantype] ?? "/mob/living/simple_animal/hostile/guardian/punch";
    if (hasParasites(user).length && !this.allowmultiple) {
      user.toChat(`<span class='holoparasite'>You already have a ${e(this.mobName)}!</span>`);
      this.used = false;
      return null;
    }
    const G = world.spawn<Guardian>(pickedtype, user, { initialTheme: this.theme });
    G.summoner = user;
    setUserkey(G, key);
    G.mind?.enslaveMindToCreator(user);
    log(LogCategory.Game, `${user.userkey}/(${user.name}) has summoned ${G.userkey}/(${G.name}), a ${guardiantype} holoparasite.`);
    switch (this.theme) {
      case "tech":
        user.toChat(G.techFluffString);
        user.toChat(`<span class='holoparasite'><font color="${G.nameDatum.colour}"><b>${e(G.realName)}</b></font> is now online!</span>`);
        break;
      case "magic":
        user.toChat(G.magicFluffString);
        user.toChat(`<span class='holoparasite'><font color="${G.nameDatum.colour}"><b>${e(G.realName)}</b></font> has been summoned!</span>`);
        break;
      case "carp":
        user.toChat(G.carpFluffString);
        user.toChat(`<span class='holoparasite'><font color="${G.nameDatum.colour}"><b>${e(G.realName)}</b></font> has been caught!</span>`);
        break;
    }
    summonerVerbs.comm.add(user);
    summonerVerbs.recall.add(user);
    summonerVerbs.reset.add(user);
    return G;
  }
}

/** initial(melee_damage_lower) and the like, for the types that put them back */
export function initialOf<T>(G: Guardian, v: string): T {
  return initial<T>(G.type, v) as T;
}

registerType("/mob/living/simple_animal/hostile/guardian", Guardian);
registerType("/obj/item/guardiancreator", GuardianCreator);
