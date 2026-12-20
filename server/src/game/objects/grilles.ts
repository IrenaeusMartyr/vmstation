// Grilles (game/objects/structures/grille.dm): rods that bite when there's a live cable under them, hold a window, and
// leave a broken stump behind
import type { Overlay } from "@vmstation/shared";
import { NODECONSTRUCT_1, Obj, type ArmorType } from "../../engine/obj";
import { PASSGRILLE, type Movable, type ThrownThing } from "../../engine/movable";
import { CLICK_CD_MELEE, Intent, Mob } from "../../engine/mob";
import { COMBAT_MESSAGE_RANGE, escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { RcdMode, type RcdVals } from "../rcd_defines";
import type { Rcd } from "../items/rcd";
import { doSparks } from "../effects/effects";
import { addFingerprint, transferFingerprints } from "../forensics";
import { newStack, type Stack } from "../items/items";
import { electrocuteMob, getCableNode, updateCableIconsOnTurf } from "../power/power";
import { TESLA, teslaZap } from "../power/singularity";
import { prob, rand } from "../util";
import { Structure } from "./structures";
import type { Window } from "./windows";

const T0C = 273.15;

/** is_glass_sheet(), and the window each sheet makes. The most reinforced first */
const WINDOW_OF_SHEET: readonly (readonly [sheet: string, window: string])[] = [
  ["/obj/item/stack/sheet/plasmarglass", "/obj/structure/window/plasma/reinforced/fulltile"],
  ["/obj/item/stack/sheet/plasmaglass", "/obj/structure/window/plasma/fulltile"],
  ["/obj/item/stack/sheet/rglass", "/obj/structure/window/reinforced/fulltile"],
  ["/obj/item/stack/sheet/titaniumglass", "/obj/structure/window/shuttle"],
  ["/obj/item/stack/sheet/plastitaniumglass", "/obj/structure/window/plastitanium"],
  ["/obj/item/stack/sheet/glass", "/obj/structure/window/fulltile"],
];

export class Grille extends Structure {
  override type = "/obj/structure/grille";
  override density = true;
  override broken = false;
  rodsType = "/obj/item/stack/rods";
  rodsAmount = 2;
  /** rods_broken: the rods that fall off when it breaks */
  rodsBroken: number | boolean = 1;
  /** grille_type: what rebuilding this broken one makes */
  grilleType: string | null = null;
  brokenType: string | null = "/obj/structure/grille/broken";

  override destroy() {
    const T = this.getTurf();
    super.destroy();
    if (T) updateCableIconsOnTurf(T);
  }
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true, attackDir = 0, armourPenetration = 0): number {
    const dealt = super.takeDamage(amount, damageType, flag, sound, attackDir, armourPenetration);
    if (!this.destroyed) this.updateIcon();
    return dealt;
  }
  override updateIconState() {
    if (this.broken) return;
    if (Math.ceil((this.objIntegrity / this.maxIntegrity) * 4) * 25 <= 50) this.iconState = `grille50_${rand(0, 3)}`;
  }
  override buildOverlays(): Overlay[] {
    return [];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.anchored) l.push("<span class='notice'>It's secured in place with <b>screws</b>. The rods look like they could be <b>cut</b> through.</span>");
    else l.push("<span class='notice'>The anchoring screws are <i>unscrewed</i>. The rods look like they could be <b>cut</b> through.</span>");
    return l;
  }
  /** get_dumping_location(): nothing is dumped through it */
  override getDumpingLocation(): Atom | null {
    return null;
  }

  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode === RcdMode.Deconstruct) return { mode: RcdMode.Deconstruct, delay: 2000, cost: 5 };
    if (rcd.mode !== RcdMode.WindowGrille) return false;
    const reinforced = rcd.windowType === "/obj/structure/window/reinforced/fulltile";
    return { mode: RcdMode.WindowGrille, delay: reinforced ? 4000 : 2000, cost: reinforced ? 12 : 8 };
  }
  override rcdAct(user: Mob, rcd: Rcd, passedMode: number) {
    if (passedMode === RcdMode.Deconstruct) {
      user.toChat("<span class='notice'>You deconstruct the grille.</span>");
      this.qdel();
      return true;
    }
    if (passedMode !== RcdMode.WindowGrille || this.hasWindow()) return false;
    user.toChat("<span class='notice'>You construct the window.</span>");
    world.spawn<Window>(rcd.windowType, this.dropLocation()).setAnchored(true);
    return true;
  }
  private hasWindow(): boolean {
    return !!this.loc?.contents.some((A) => A.isType("/obj/structure/window"));
  }
  /** ratvar_act(): turned to cogs */
  ratvarAct(_awakened: boolean) {
    world.spawn(this.broken ? "/obj/structure/grille/ratvar/broken" : "/obj/structure/grille/ratvar", this.loc);
    this.qdel();
  }

  // ---- what gets past ----
  /** CanPass(): a shot gets through three times in ten */
  override canPass(mover: Movable, _target: Turf, _from: Turf | null) {
    if (mover.passFlags & PASSGRILLE) return true;
    if (mover.isType("/obj/item/projectile") && this.density) return prob(30);
    return !this.density;
  }
  override bumpedBy(AM: Movable) {
    if (AM instanceof Mob) this.shock(AM, 70);
  }

  // ---- hands, claws and tools ----
  override attackAnimal(M: Mob): boolean {
    const r = super.attackAnimal(M as Parameters<Structure["attackAnimal"]>[0]);
    if (!this.destroyed && !this.shock(M, 70)) this.takeDamage(rand(5, 10), "brute", "melee", true);
    return r;
  }
  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }
  override hulkDamage() {
    return 60;
  }
  /** attack_hulk(): on harm intent, a smash unless the grille shocks the hulk first */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    if (!this.shock(user, 70)) super.attackHulk(user, true);
    return true;
  }
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (user.playerOnHelpIntent) return false;
    user.changeNextMove(CLICK_CD_MELEE);
    user.doAttackAnimation(this, null, "kick");
    user.visibleMessage(`<span class='warning'>${e(user.name)} hits ${e(this.name)}.</span>`, undefined, undefined, undefined, COMBAT_MESSAGE_RANGE);
    if (!this.shock(user, 70)) this.takeDamage(rand(5, 10), "brute", "melee", true);
    return false;
  }
  override attackAlien(user: Mob) {
    user.doAttackAnimation(this);
    user.changeNextMove(CLICK_CD_MELEE);
    user.visibleMessage(`<span class='warning'>${e(user.name)} mangles ${e(this.name)}.</span>`, undefined, undefined, undefined, COMBAT_MESSAGE_RANGE);
    if (!this.shock(user, 70)) this.takeDamage(20, "brute", "melee", true);
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    user.changeNextMove(CLICK_CD_MELEE);
    addFingerprint(this, user);
    if (W.toolBehaviour === "wirecutter") {
      if (!this.shock(user, 100)) {
        W.playToolSound(this, 100);
        this.deconstruct();
      }
      return false;
    }
    if (W.toolBehaviour === "screwdriver" && (this.loc?.isTurf() || this.anchored)) {
      if (this.shock(user, 90)) return false;
      W.playToolSound(this, 100);
      this.setAnchored(!this.anchored);
      const it = e(this.name);
      user.visibleMessage(
        `<span class='notice'>${e(user.name)} ${this.anchored ? "fastens" : "unfastens"} ${it}.</span>`,
        `<span class='notice'>You ${this.anchored ? `fasten ${it} to` : `unfasten ${it} from`} the floor.</span>`,
      );
      return false;
    }
    if (W.isType("/obj/item/stack/rods") && this.broken) {
      if (this.shock(user, 90) || !this.grilleType) return false;
      user.visibleMessage(`<span class='notice'>${e(user.name)} rebuilds the broken grille.</span>`, "<span class='notice'>You rebuild the broken grille.</span>");
      world.spawn(this.grilleType, this.loc);
      W.use(1);
      this.qdel();
      return false;
    }
    const window = WINDOW_OF_SHEET.find(([sheet]) => W.isType(sheet));
    if (window) return this.broken ? false : this.placeWindow(W as Stack, user, window[1]);
    if (W.isType("/obj/item/shard") || !this.shock(user, 70)) return super.attackBy(W, user, params);
    return false;
  }
  private async placeWindow(ST: Stack, user: Mob, path: string): Promise<boolean> {
    if (ST.getAmount() < 2) {
      user.toChat("<span class='warning'>You need at least two sheets of glass for that!</span>");
      return false;
    }
    if (!this.anchored) {
      user.toChat(`<span class='warning'>${e(this.name)} needs to be fastened to the floor first!</span>`);
      return false;
    }
    if (this.hasWindow()) {
      user.toChat("<span class='warning'>There is already a window there!</span>");
      return false;
    }
    user.toChat("<span class='notice'>You start placing the window...</span>");
    // Broken, unanchored or beaten to it while waiting
    if (!(await user.doAfter(2000, this)) || this.destroyed || !this.anchored || this.hasWindow() || ST.destroyed) return false;
    const WD = world.spawn<Window>(path, this.dropLocation());
    WD.setAnchored(false);
    WD.state = 0;
    ST.use(2);
    user.toChat(`<span class='notice'>You place ${e(WD.name)} on ${e(this.name)}.</span>`);
    return false;
  }

  // ---- damage ----
  override deconstruct(_disassembled = true) {
    if (this.destroyed || !this.loc) return;
    if (!(this.flags1 & NODECONSTRUCT_1)) transferFingerprints(this, newStack(this.rodsType, this.dropLocation(), this.rodsAmount));
    this.qdel();
  }
  override objBreak() {
    if (this.broken || this.flags1 & NODECONSTRUCT_1) return;
    if (this.brokenType) world.spawn(this.brokenType, this.loc);
    if (this.rodsBroken) transferFingerprints(this, newStack(this.rodsType, this.dropLocation(), Number(this.rodsBroken)));
    this.qdel();
  }
  override temperatureExpose(air: unknown, temperature: number, volume: number) {
    if (!this.broken && temperature > T0C + 1500) this.takeDamage(1, "burn", null, false);
    super.temperatureExpose(air, temperature, volume);
  }
  /** shock(): `chance` percent of the time, whoever touches it is electrocuted by the cable under it. Never by TK or from a mech */
  shock(user: Mob, chance: number): boolean {
    if (!this.anchored || this.broken || !prob(chance)) return false;
    const T = this.getTurf();
    const C = T && getCableNode(T);
    if (!C || !electrocuteMob(user, C, this, 1, true)) return false;
    doSparks(3, true, this);
    return true;
  }
  /** hitby(): half the time a powered grille arcs at what's thrown at it: a hundredth of the grid's supply, and it draws
   *  more. Not at what does no damage, so spamming bolts wears it down */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Obj && prob(50) && this.anchored && !this.broken && AM.throwforce) {
      const T = this.getTurf();
      const C = T && getCableNode(T);
      if (C) {
        this.playSound("sound/magic/lightningshock.ogg", 100, true, 5);
        teslaZap(this, 3, C.newavail() * 0.01, TESLA.MOB_DAMAGE | TESLA.OBJ_DAMAGE | TESLA.MOB_STUN | TESLA.ALLOW_DUPLICATES);
        C.addDelayedload(C.newavail() * 0.0375);
      }
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }
}

registerType("/obj/structure/grille", Grille);
