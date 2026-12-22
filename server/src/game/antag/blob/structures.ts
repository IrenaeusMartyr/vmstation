// Blob structures (modules/antagonists/blob/structures): the normal blob, shields and reflective shields, resource and
// factory blobs, nodes and the core. Cores and nodes pulse the blob around them: claiming, healing and expanding it.
import { onStage } from "../../events/stage";
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Turf } from "../../../engine/turf";
import { PASSBLOB, type Movable } from "../../../engine/movable";
import type { Mob } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { INDESTRUCTIBLE, type ArmorType } from "../../../engine/obj";
import { registerType } from "../../../engine/registry";
import { Structure } from "../../objects/structures";
import { Observer } from "../../mobs/observer";
import { ProcessingSubsystem, Master } from "../../../controllers/master";
import { airUpdate } from "../../atmos/air";
import { priorityAnnounce } from "../../announce";
import { addStationLoving } from "../../components/stationloving";
import { isStationLevel } from "../../levels";
import { stationName } from "../../station_name";
import { seesHud, HudType } from "../../huds";
import { prob, pick, shuffle } from "../../util";
import { blobs, blobCores, blobNodes, ROLE_BLOB } from "./globals";
import { setBlobsRef, dirFrom } from "./strains";
import type { Overmind } from "./overmind";
import type { BlobSpore, Blobbernaut } from "./mobs";

setBlobsRef(() => blobs);

/** DAMAGE_PRECISION: damage below this is ignored */
const DAMAGE_PRECISION = 0.1;
const CARDINALS = [1, 2, 4, 8];

/**
 * The original SSobj fires every two seconds, and cores and nodes pulse on it. The port's SSobj runs every second, so
 * the blob keeps its own processing list at the original rate
 */
export const SSblobProcessing = Master.add(new ProcessingSubsystem("blob_objects", 20, 41));

type DamageType = "brute" | "burn" | "clone";

export class BlobStructure extends Structure {
  override type = "/obj/structure/blob";
  override anchored = true;
  override density = false;
  /** Points refunded for removing this blob. Below 0, it can't be removed */
  pointReturn = 0;
  /** Health regained per pulse */
  healthRegen = 2;
  pulseTimestamp = 0;
  healTimestamp = 0;
  /** Brute damage is multiplied by this */
  bruteResist = 0.5;
  /** Burn damage is multiplied by this */
  fireResist = 1;
  /** Blocks air and heat */
  atmosblock = false;
  overmind: Overmind | null = null;
  override explosionBlock = 0;

  override initialize() {
    super.initialize();
    this.icon = "icons/mob/blob";
    if (this.overmind) {
      const A = this.getTurf()?.area as { blobAllowed?: boolean } | undefined;
      // Only blobs in areas that count towards winning are legit
      if (A?.blobAllowed !== false) this.overmind.blobsLegit.add(this);
    }
    blobs.add(this);
    this.dir = pick(CARDINALS);
    this.updateIcon();
    if (this.atmosblock) airUpdate(this, true);
    this.consumeTile();
  }

  /** creation_action(): called when the overmind makes this blob from another */
  creationAction() {}

  override destroy() {
    if (this.atmosblock) {
      this.atmosblock = false;
      airUpdate(this, true);
    }
    this.overmind?.blobsLegit.delete(this);
    blobs.delete(this);
    if (this.loc) this.playSound("sound/effects/splat.ogg", 50, true);
    super.destroy();
  }

  override blobAct() {}

  /**
   * Adjacent(): a blob next to this one diagonally only counts if at least one of the two blobs in between is missing,
   * so pulses don't leak through solid corners of blob
   */
  blobAdjacent(neighbour: Atom): boolean {
    if (!world.adjacent(this, neighbour)) return false;
    const direction = dirFrom(this, neighbour);
    const corners: Record<number, number[]> = { 9: [1, 8], 5: [1, 4], 6: [2, 4], 10: [2, 8] };
    const parts = corners[direction];
    if (!parts) return true;
    const here = this.getTurf()!;
    let result = 0;
    for (const d of parts) if (here.getStep(d)?.contents.some((c) => c.isType("/obj/structure/blob"))) result++;
    return 1 - (result - 1) > 0;
  }

  /** blob_act on its own tile, and the wall it somehow sits on */
  blockSuperconductivity() {
    return this.atmosblock;
  }
  override canPass(mover: Movable) {
    return (mover.passFlags & PASSBLOB) !== 0;
  }
  /** CanAtmosPass() */
  atmosBlocks() {
    return this.atmosblock;
  }

  /** Colours itself after the overmind's strain */
  override updateIconState() {
    this.color = this.overmind ? this.overmind.blobstrain.color : null;
  }

  /**
   * Pulse_Area(): pulse this blob and every blob in claim range. Unclaimed blobs may be reclaimed, nearby blobs may
   * expand (more often the closer they are), and those within pulse range are healed and consume their tiles
   */
  pulseArea(pulsingOvermind: Overmind | null, claimRange = 10, pulseRange = 3, expandRange = 2) {
    if (!pulsingOvermind || pulsingOvermind.destroyed) pulsingOvermind = this.overmind;
    this.bePulsed();
    let expanded = false;
    if (prob(70) && this.expand()) expanded = true;
    const here = this.getTurf();
    if (!here) return;
    const toAffect: BlobStructure[] = [];
    // urange(claim_range, src, 1): the square around us, ourselves included
    for (const A of world.inRange(here, claimRange)) if (A instanceof BlobStructure) toAffect.push(A);
    shuffle(toAffect);
    for (const B of toAffect) {
      if (B.destroyed) continue;
      if (!B.overmind && !(B instanceof BlobCore) && prob(30)) {
        B.overmind = pulsingOvermind;
        B.updateIcon();
      }
      const bt = B.getTurf();
      if (!bt) continue;
      const distance = Math.max(Math.abs(bt.x - here.x), Math.abs(bt.y - here.y));
      let expandProbability = Math.max(20 - distance * 8, 1);
      if (B.blobAdjacent(this)) expandProbability = 20;
      if (distance <= expandRange) {
        // A big blob only expands from tiles that weren't just healed
        const canExpand = !(toAffect.length >= 120 && B.healTimestamp > world.time);
        if (canExpand && B.pulseTimestamp <= world.time && prob(expandProbability)) {
          // Expansion falls off with range, but is faster near the blob causing it
          const newB = B.expand(null, null, !expanded);
          if (newB) {
            if (expanded) newB.qdel();
            expanded = true;
          }
        }
      }
      if (distance <= pulseRange) B.bePulsed();
    }
  }

  /** Be_Pulsed(): consume the tile and heal, at most once a second. True if it was pulsed */
  bePulsed(): boolean {
    if (this.pulseTimestamp > world.time) return false;
    this.consumeTile();
    if (this.healTimestamp <= world.time) {
      this.objIntegrity = Math.min(this.maxIntegrity, this.objIntegrity + this.healthRegen);
      this.healTimestamp = world.time + 20;
    }
    this.updateIcon();
    this.pulseTimestamp = world.time + 10;
    return true;
  }

  /** ConsumeTile(): blob_act everything on our tile, and the wall under us */
  consumeTile() {
    const t = this.loc;
    if (!t?.isTurf()) return;
    for (const A of [...t.contents]) if (A !== this && !A.destroyed) A.blobAct(this);
    if (t.isType("/turf/closed/wall")) t.blobAct(this);
  }

  /** blob_attack_animation(): a short attack visual, swinging at A */
  blobAttackAnimation(A: Atom | null = null, controller: Overmind | null = null) {
    const t = this.getTurf();
    if (!t) return null;
    const O = world.spawn("/obj/effect/temp_visual/blob", t);
    O.dir = this.dir;
    if (controller) {
      O.color = controller.blobstrain.color;
      O.alpha = 200;
    } else if (this.overmind) O.color = this.overmind.blobstrain.color;
    if (A) world.fx({ kind: "attack", id: O.id, target: A.id }, O);
    return O;
  }

  /**
   * expand(): grow into T (or a random free cardinal tile). Hits whatever is in the way; if nothing stops it, a new
   * normal blob moves in. Space without lattice rarely takes a blob. Returns the new blob
   */
  expand(T: Turf | null = null, controller: Overmind | null = null, expandReaction = true): BlobStructure | null {
    const here = this.getTurf();
    if (!here) return null;
    if (!T) {
      const dirs = [...CARDINALS];
      for (let i = 0; i < 4; i++) {
        const dirn = pick(dirs);
        dirs.splice(dirs.indexOf(dirn), 1);
        T = here.getStep(dirn);
        if (T && !T.contents.some((c) => c.isType("/obj/structure/blob"))) break;
        T = null;
      }
    }
    if (!T) return null;
    let makeBlob = true;
    if (T.isType("/turf/open/space") && !T.contents.some((c) => c.isType("/obj/structure/lattice")) && prob(80)) {
      makeBlob = false;
      // Feedback that it did try to grow into space
      this.playSound("sound/effects/splat.ogg", 50, true);
    }
    // Hit our own tile first, so nothing on its edge blocks us
    this.consumeTile();
    if (!T.canPass(this, T, here)) {
      makeBlob = false;
      T.blobAct(this);
    }
    for (const A of [...T.contents]) {
      if (A.destroyed) continue;
      if (!A.canPass(this, T, here)) makeBlob = false;
      A.blobAct(this);
    }
    if (!makeBlob) {
      this.blobAttackAnimation(T, controller);
      return null;
    }
    const B = world.spawn<BlobStructure>("/obj/structure/blob/normal", here, { overmind: controller ?? this.overmind });
    if (B.destroyed) return null;
    // Now try to move in. The checks above should mean this always works
    if (!T.blockerFor(B, here)) {
      B.forceMove(T);
      B.updateIcon();
      if (B.overmind && expandReaction) B.overmind.blobstrain.expandReaction(this, B, T, controller);
      return B;
    }
    this.blobAttackAnimation(T, controller);
    T.blobAct(this);
    B.qdel();
    return null;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (severity <= 0) return;
    this.overmind?.blobstrain.empReaction(this, severity);
    if (prob(100 - severity * 30)) world.spawn("/obj/effect/temp_visual/emp", this.getTurf());
  }

  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    super.teslaAct(power, teslaFlags, shockedTargets);
    if (!this.overmind || this.overmind.blobstrain.teslaReaction(this, power)) this.takeDamage(power / 400, "burn", "energy");
  }

  /** extinguish(): water and foam */
  override extinguish() {
    super.extinguish();
    this.overmind?.blobstrain.extinguishReaction(this);
  }

  /** hulk_damage() */
  override hulkDamage() {
    return 15;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.isTool("analyzer")) {
      user.changeNextMove(8);
      user.toChat("<b>The analyzer beeps once, then reports:</b><br>");
      user.client?.sendSound({ file: "sound/machines/ping.ogg", volume: 100 });
      if (this.overmind) {
        user.toChat(`<b>Progress to Critical Mass:</b> <span class='notice'>${this.overmind.blobsLegit.size}/${this.overmind.blobwincount}.</span>`);
        user.toChat(this.chemEffectReport().join("\n"));
      } else user.toChat("<b>Blob core neutralized. Critical mass no longer attainable.</b>");
      user.toChat(this.typeReport().join("\n"));
      return true;
    }
    return super.attackBy(I, user, params);
  }

  chemEffectReport(): string[] {
    const s = this.overmind?.blobstrain;
    if (!s) return ["<b>No Material Detected!</b>"];
    return [
      `<b>Material: <font color="${s.color}">${e(s.name)}</font><span class='notice'>.</span></b>`,
      `<b>Material Effects:</b> <span class='notice'>${e(s.analyzerdescdamage)}</span>`,
      `<b>Material Properties:</b> <span class='notice'>${e(s.analyzerdesceffect)}</span>`,
    ];
  }

  typeReport(): string[] {
    return [
      `<b>Blob Type:</b> <span class='notice'>${e(this.initialName().toUpperCase())}</span>`,
      `<b>Health:</b> <span class='notice'>${this.objIntegrity}/${this.maxIntegrity}</span>`,
      `<b>Effects:</b> <span class='notice'>${e(this.scannerReport())}</span>`,
    ];
  }

  initialName(): string {
    return "blob";
  }

  /** attack_animal(): blob mobs can't hurt the blob */
  canBeAttackedBy(M: Mob) {
    return !((M as Mob & { faction?: string[] }).faction ?? []).includes(ROLE_BLOB);
  }

  /** run_obj_armor(): brute and burn resistances, then armor, then the strain's reaction */
  override runObjArmor(amount: number, damageType: DamageType, flag: ArmorType | null): number {
    if (damageType === "brute") amount *= this.bruteResist;
    else if (damageType === "burn") amount *= this.fireResist;
    else if (damageType !== "clone") return 0;
    const armor = flag ? (this.armor?.[flag] ?? 0) : 0;
    amount = Math.round(amount * (100 - armor) * 0.01 * 10) / 10;
    if (this.overmind && flag) amount = this.overmind.blobstrain.damageReaction(this, amount, damageType, flag);
    return amount;
  }

  /** take_damage(): obj damage through the blob's own armor rules, with the strain's death reaction */
  override takeDamage(amount: number, damageType: DamageType = "brute", flag: ArmorType | null = null, sound = true): number {
    if (this.destroyed) return 0;
    if (sound && (damageType === "brute" || damageType === "burn")) this.playAttackSound(amount, damageType);
    if (this.resistanceFlags & INDESTRUCTIBLE || this.objIntegrity <= 0) return 0;
    amount = this.runObjArmor(amount, damageType, flag);
    if (amount < DAMAGE_PRECISION) return 0;
    this.objIntegrity = Math.max(this.objIntegrity - amount, 0);
    if (this.objIntegrity <= 0) {
      this.objDestruction(flag);
      return amount;
    }
    this.updateIcon();
    this.afterDamage();
    return amount;
  }

  /** Something that has to happen whenever the blob survives damage (the core updates the overmind's HUD) */
  afterDamage() {}


  /** obj_destruction(): the strain reacts, then it goes the way of any obj */
  override objDestruction(damageFlag: ArmorType | null) {
    this.overmind?.blobstrain.deathReaction(this, damageFlag);
    super.objDestruction(damageFlag);
  }

  /** change_to(): replace this blob with another type, keeping the controller and facing */
  changeTo(type: string, controller: Overmind | null): BlobStructure {
    const t = this.getTurf()!;
    const B = world.spawn<BlobStructure>(type, t, { overmind: controller });
    B.creationAction();
    B.updateIcon();
    B.dir = this.dir;
    this.qdel();
    return B;
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if ((user as Mob & { researchScanner?: number }).researchScanner || seesHud(user, HudType.Medical)) {
      out.push("<b>Your HUD displays an extensive report...</b><br>");
      if (this.overmind) out.push(...this.overmind.blobstrain.examine(user));
      else out.push("<b>Core neutralized. Critical mass no longer attainable.</b>");
      out.push(...this.chemEffectReport(), ...this.typeReport());
    } else {
      if ((user === this.overmind || user instanceof Observer) && this.overmind) out.push(...this.overmind.blobstrain.examine(user));
      out.push(`It seems to be made of ${e(this.getChemName())}.`);
    }
    return out;
  }

  scannerReport() {
    return "A generic blob. Looks like someone forgot to override this proc, adminhelp this.";
  }

  getChemName() {
    return this.overmind ? this.overmind.blobstrain.name : "some kind of organic tissue";
  }
}

/** The blob's ordinary tiles. Damaged, they turn fragile and weak to brute */
export class BlobNormal extends BlobStructure {
  override type = "/obj/structure/blob/normal";
  override healthRegen = 1;
  override bruteResist = 0.25;
  override initialize() {
    // Starts below full health
    if (this.objIntegrity < 0) this.objIntegrity = 21;
    super.initialize();
  }
  override initialName() {
    return "normal blob";
  }
  override scannerReport() {
    return this.objIntegrity <= 15 ? "Currently weak to brute damage." : "N/A";
  }
  override updateIconState() {
    super.updateIconState();
    if (this.objIntegrity <= 15) {
      this.iconState = "blob_damaged";
      this.name = "fragile blob";
      this.desc = "A thin lattice of slightly twitching tendrils.";
      this.bruteResist = 0.5;
    } else if (this.overmind) {
      this.iconState = "blob";
      this.name = "blob";
      this.desc = "A thick wall of writhing tendrils.";
      this.bruteResist = 0.25;
    } else {
      this.iconState = "blob";
      this.name = "dead blob";
      this.desc = "A thick wall of lifeless tendrils.";
      this.bruteResist = 0.25;
    }
  }
}

/** Strong blobs: tough, fireproof and airtight while healthy */
export class BlobShield extends BlobStructure {
  override type = "/obj/structure/blob/shield";
  damagedDesc = "A wall of twitching tendrils.";
  override bruteResist = 0.25;
  override explosionBlock = 3;
  override pointReturn = 4;
  override atmosblock = true;
  baseName = "strong blob";
  baseDesc = "A solid wall of slightly twitching tendrils.";
  baseIconState = "blob_shield";
  override initialName() {
    return this.baseName;
  }
  override scannerReport() {
    return this.atmosblock ? "Will prevent the spread of atmospheric changes." : "N/A";
  }
  override updateIconState() {
    super.updateIconState();
    const was = this.atmosblock;
    if (this.objIntegrity < this.maxIntegrity * 0.5) {
      this.iconState = `${this.baseIconState}_damaged`;
      this.name = `weakened ${this.baseName}`;
      this.desc = this.damagedDesc;
      this.atmosblock = false;
    } else {
      this.iconState = this.baseIconState;
      this.name = this.baseName;
      this.desc = this.baseDesc;
      this.atmosblock = true;
    }
    if (was !== this.atmosblock && this.loc) airUpdate(this, true);
  }
}

/** The shields a core grows around itself, which refund nothing */
export class BlobShieldCore extends BlobShield {
  override type = "/obj/structure/blob/shield/core";
  override pointReturn = 0;
}

/** Reflective blobs: shields coated to bounce projectiles off their faces, at the cost of integrity */
export class BlobShieldReflective extends BlobShield {
  override type = "/obj/structure/blob/shield/reflective";
  override damagedDesc = "A wall of twitching tendrils with a reflective glow.";
  override baseName = "reflective blob";
  override baseDesc = "A solid wall of slightly twitching tendrils with a reflective glow.";
  override baseIconState = "blob_glow";
  override pointReturn = 8;
  override bruteResist = 0.5;
  override explosionBlock = 2;
  /** handle_ricochet() (it has CHECK_RICOCHET_1): bounce anything that hits a face it can see */
  override handleRicochet(movable: Movable): boolean {
    const P = movable as Movable & { angle: number; setAngle(a: number): void };
    const pt = P.getTurf();
    if (!pt) return false;
    const faceAngle = dirToAngle(dirFrom(this, P));
    const incidence = mod(faceAngle - (P.angle + 180), 360);
    if (Math.abs(incidence) > 90 && Math.abs(incidence) < 270) return false;
    P.setAngle(mod(faceAngle + incidence, 360));
    this.visibleMessage(`<span class='warning'>${e(P.name)} reflects off ${e(this.name)}!</span>`);
    return true;
  }
}

/** Resource blobs: a point for the overmind every few seconds */
export class BlobResource extends BlobStructure {
  override type = "/obj/structure/blob/resource";
  override pointReturn = 15;
  resourceDelay = 0;
  override initialName() {
    return "resource blob";
  }
  override updateIconState() {
    super.updateIconState();
    this.iconState = "blob_resource";
  }
  override scannerReport() {
    return "Gradually supplies the blob with resources, increasing the rate of expansion.";
  }
  override creationAction() {
    this.overmind?.resourceBlobs.add(this);
  }
  override destroy() {
    this.overmind?.resourceBlobs.delete(this);
    super.destroy();
  }
  override bePulsed() {
    const r = super.bePulsed();
    if (this.resourceDelay > world.time) return r;
    this.flick("blob_resource_glow");
    if (this.overmind) {
      this.overmind.addPoints(1);
      // Four seconds, plus a quarter second for every resource blob the overmind has
      this.resourceDelay = world.time + 40 + this.overmind.resourceBlobs.size * 2.5;
    } else this.resourceDelay = world.time + 40;
    return r;
  }
}

/** Factory blobs: spores every few seconds, or one blobbernaut */
export class BlobFactory extends BlobStructure {
  override type = "/obj/structure/blob/factory";
  override healthRegen = 1;
  override pointReturn = 25;
  spores = new Set<BlobSpore>();
  /** The blobbernaut it sustains. true while one is being made */
  naut: Blobbernaut | true | null = null;
  maxSpores = 3;
  sporeDelay = 0;
  /** Eight seconds between spores, and after a spore dies */
  sporeCooldown = 80;
  override initialName() {
    return "factory blob";
  }
  override updateIconState() {
    super.updateIconState();
    this.iconState = "blob_factory";
  }
  override scannerReport() {
    return this.naut ? "It is currently sustaining a blobbernaut, making it fragile and unable to produce blob spores." : "Will produce a blob spore every few seconds.";
  }
  override destroy() {
    for (const spore of this.spores) if (spore.factory === this) spore.factory = null;
    const naut = this.naut;
    if (naut && naut !== true) {
      naut.factory = null;
      naut.toChat("<span class='userdanger'>Your factory was destroyed! You feel yourself dying!</span>");
      // throw_alert("nofactory"): its HUD shows the No Factory alert while it has no factory
      naut.updateHud();
    }
    this.spores.clear();
    super.destroy();
  }
  override bePulsed() {
    const r = super.bePulsed();
    if (this.naut || this.spores.size >= this.maxSpores || this.sporeDelay > world.time) return r;
    this.flick("blob_factory_glow");
    this.sporeDelay = world.time + this.sporeCooldown;
    const BS = world.spawn<BlobSpore>("/mob/living/simple_animal/hostile/blob/blobspore", this.getTurf(), { factory: this });
    // Without an overmind it's just a spore
    if (this.overmind) {
      BS.overmind = this.overmind;
      BS.updateIcons();
      this.overmind.blobMobs.add(BS);
    }
    return r;
  }
}

/** Nodes: grow like the core, and power the resource and factory blobs near them */
export class BlobNode extends BlobStructure {
  override type = "/obj/structure/blob/node";
  override healthRegen = 3;
  override pointReturn = 25;
  override initialize() {
    blobNodes.push(this);
    SSblobProcessing.processing.add(this);
    super.initialize();
  }
  override initialName() {
    return "blob node";
  }
  override scannerReport() {
    return "Gradually expands and sustains nearby blob spores and blobbernauts.";
  }
  override updateIconState() {
    this.color = null;
    this.iconState = "blank_blob";
  }
  override buildOverlays(): Overlay[] {
    return [
      { icon: "icons/mob/blob", state: "blob", color: this.overmind?.blobstrain.color },
      { icon: "icons/mob/blob", state: "blob_node_overlay", layer: 0.01 },
    ];
  }
  override destroy() {
    const i = blobNodes.indexOf(this);
    if (i >= 0) blobNodes.splice(i, 1);
    SSblobProcessing.processing.delete(this);
    super.destroy();
  }
  process() {
    if (this.overmind) this.pulseArea(this.overmind, 10, 3, 2);
  }
}

/** The core: the overmind's heart. It makes points, regenerates and grows shields around itself */
export class BlobCore extends BlobStructure {
  override type = "/obj/structure/blob/core";
  override explosionBlock = 6;
  override pointReturn = -1;
  /** It regenerates in process() instead of when pulsed */
  override healthRegen = 0;
  /** Placed by place_blob_core(). A core that isn't placed and has no overmind deletes itself */
  placed = false;
  override initialize() {
    blobCores.add(this);
    SSblobProcessing.processing.add(this);
    if (!this.placed && !this.overmind) {
      super.initialize();
      this.qdel();
      return;
    }
    super.initialize();
    if (!this.overmind?.home?.floors()) addStationLoving(this, false, true);
    this.addTimer(() => onStage(this.overmind?.home ?? null, () => this.generateAnnouncement()), 1800);
  }
  /** onTransitZ(): the overmind follows its core back onto the station. Like the original, this replaces the parent's */
  override onTransitZ(_oldZ: number, newZ: number) {
    if (this.overmind && isStationLevel(newZ)) this.overmind.forceMove(this.getTurf());
  }
  generateAnnouncement() {
    priorityAnnounce(`Confirmed outbreak of level 5 biohazard aboard ${stationName()}. All personnel must contain the outbreak.`, "Biohazard Alert", "sound/ai/outbreak5");
  }
  override initialName() {
    return "blob core";
  }
  override scannerReport() {
    return "Directs the blob's expansion, gradually expands, and sustains nearby blob spores and blobbernauts.";
  }
  override updateIconState() {
    this.color = null;
    this.iconState = "blank_blob";
  }
  override buildOverlays(): Overlay[] {
    return [
      { icon: "icons/mob/blob", state: "blob", color: this.overmind?.blobstrain.color },
      { icon: "icons/mob/blob", state: "blob_core_overlay", layer: 0.01 },
    ];
  }
  override destroy() {
    blobCores.delete(this);
    if (this.overmind) this.overmind.blobCore = null;
    this.overmind = null;
    SSblobProcessing.processing.delete(this);
    super.destroy();
  }
  /** 20, 15 or 10 damage by severity; the core takes half brute, so 10, 7.5 or 5 */
  override exAct(severity: number) {
    const damage = 50 - 10 * severity;
    this.takeDamage(damage, "brute", "bomb", false);
  }
  override afterDamage() {
    this.overmind?.updateHealthHud();
  }
  process() {
    if (this.destroyed) return;
    if (!this.overmind) {
      this.qdel();
      return;
    }
    this.overmind.blobstrain.coreProcess();
    this.overmind.updateHealthHud();
    this.pulseArea(this.overmind, 12, 4, 3);
    if (this.destroyed) return;
    for (const B of world.inRange(this, 1)) {
      if (B instanceof BlobNormal && !B.destroyed && prob(5)) B.changeTo("/obj/structure/blob/shield/core", this.overmind);
    }
  }
}

function dirToAngle(d: number): number {
  return ({ 1: 0, 5: 45, 4: 90, 6: 135, 2: 180, 10: 225, 8: 270, 9: 315 } as Record<number, number>)[d] ?? 0;
}
function mod(a: number, n: number) {
  return ((a % n) + n) % n;
}

registerType("/obj/structure/blob", BlobStructure);
registerType("/obj/structure/blob/normal", BlobNormal);
registerType("/obj/structure/blob/shield", BlobShield);
registerType("/obj/structure/blob/shield/core", BlobShieldCore);
registerType("/obj/structure/blob/shield/reflective", BlobShieldReflective);
registerType("/obj/structure/blob/resource", BlobResource);
registerType("/obj/structure/blob/factory", BlobFactory);
registerType("/obj/structure/blob/node", BlobNode);
registerType("/obj/structure/blob/core", BlobCore);
