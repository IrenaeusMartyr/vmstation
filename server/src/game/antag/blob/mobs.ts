// Blob mobs (modules/antagonists/blob/blob_mobs.dm): spores from factories, which zombify corpses and burst into
// toxic clouds, and blobbernauts, which a factory can sustain with a ghost inside. Both talk over blob telepathy (:b).
import type { HudPacket } from "@vmstation/shared";
import { ChatType, dirTo } from "@vmstation/shared";
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Movable } from "../../../engine/movable";
import type { Turf } from "../../../engine/turf";
import { Stat } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { HostileAnimal } from "../../mobs/simple";
import { Living } from "../../mobs/living";
import { Human } from "../../mobs/human";
import { Observer } from "../../mobs/observer";
import { Reagents } from "../../reagents/holder";
import { chemSmokeSpread } from "../../reagents/special";
import { clamp } from "../../util";
import { ROLE_BLOB, PASSBLOB } from "./globals";
import type { BlobFactory } from "./structures";
import type { Overmind } from "./overmind";

/** A screen object drawn at an original screen_loc, with optional maptext */
type ScreenObj = NonNullable<HudPacket["screenObjs"]>[number];

/** The abstract blob mob. Never spawned on its own */
export class BlobMob extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/blob";
  overmind: Overmind | null = null;
  factory: BlobFactory | null = null;
  override faction = [ROLE_BLOB];
  /** Goto() from Rally Spores: where it walks while it has nothing to fight */
  rallyPoint: Turf | null = null;
  override minbodytemp = 0;
  override maxbodytemp = 360;

  override initialize() {
    super.initialize();
    this.icon = "icons/mob/blob";
  }

  override aiTick() {
    if (this.rallyPoint && !this.client && this.stat === Stat.Conscious) {
      if (this.rallyPoint.z !== this.z || (this.x === this.rallyPoint.x && this.y === this.rallyPoint.y)) this.rallyPoint = null;
      else if (!this.findTarget()) {
        if (world.time < this.nextMoveAt) return;
        this.nextMoveAt = world.time + this.moveToDelay;
        this.glideMs = 150;
        if (!this.step(dirTo(this.x, this.y, this.rallyPoint.x, this.rallyPoint.y))) this.rallyPoint = null;
        return;
      } else this.rallyPoint = null;
    }
    super.aiTick();
  }

  /** update_icons(): the overmind's strain colour */
  updateIcons() {
    this.color = this.overmind ? this.overmind.blobstrain.color : null;
    this.updateIcon();
  }

  override destroy() {
    this.overmind?.blobMobs.delete(this);
    super.destroy();
  }

  /** The blob heals its mobs a little each time it pulses over them */
  override blobAct() {
    if (this.stat === Stat.Dead || this.health >= this.maxHealth) return;
    const t = this.getTurf();
    for (let i = 0; i < 2 && t; i++) world.spawn("/obj/effect/temp_visual/heal", t, { color: this.overmind ? this.overmind.blobstrain.complementaryColor : "#000000" });
    this.adjustHealth(-this.maxHealth * 0.0125);
  }

  override fireAct(exposedTemperature: number, exposedVolume: number) {
    super.fireAct(exposedTemperature, exposedVolume);
    if (exposedTemperature) this.adjustFireLoss(clamp(0.01 * exposedTemperature, 1, 5));
    else this.adjustFireLoss(5);
  }

  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover.isType("/obj/structure/blob")) return true;
    return super.canPass(mover, target, from);
  }

  /** Process_Spacemove(): any blob nearby is something to push off */
  processSpacemoveOverride(): boolean {
    for (const B of world.inRange(this, 1)) if (B.isType("/obj/structure/blob")) return true;
    return false;
  }

  /** :b goes to blob telepathy */
  talkIntoRadio(text: string, key: string): boolean {
    if (key !== "binary") return false;
    this.blobChat(text);
    return true;
  }

  blobChat(msg: string) {
    const rendered = `<font color="#EE4000"><b>[Blob Telepathy] ${e(this.realName)}</b> ${e(this.verbFor(msg))}, "${e(msg)}"</font>`;
    sendBlobTelepathy(rendered, this);
  }

  /** say_quote()'s verb choice */
  verbFor(msg: string) {
    const v = this as BlobMob & { verbSay?: string; verbAsk?: string; verbExclaim?: string; verbYell?: string };
    if (msg.endsWith("!!")) return v.verbYell ?? "yells";
    if (msg.endsWith("!")) return v.verbExclaim ?? "exclaims";
    if (msg.endsWith("?")) return v.verbAsk ?? "asks";
    return v.verbSay ?? "says";
  }
}

/** Blob telepathy goes to every overmind and blob mob, and to ghosts with a follow link */
export function sendBlobTelepathy(rendered: string, source: Atom) {
  for (const M of world.mobs) {
    if (M.isType("/mob/camera/blob") || M instanceof BlobMob) M.toChat(rendered, ChatType.Say);
    if (M instanceof Observer) M.toChat(`<a href='#' data-action='orbit' data-id='${source.id}'>(F)</a> ${rendered}`, ChatType.Say);
  }
}

/** Blob spores: weak, flying, and they raise the dead as blob zombies */
export class BlobSpore extends BlobMob {
  override type = "/mob/living/simple_animal/hostile/blob/blobspore";
  /** Size of the cloud it bursts into on death */
  deathCloudSize = 1;
  /** The corpse it is wearing */
  oldguy: Human | null = null;
  isZombie = 0;
  reagents = new Reagents(10, this);
  private headOverlay: { icon: string; state: string; color?: string } | null = null;

  override initialize() {
    const f = this.factory;
    if (f) f.spores.add(this);
    super.initialize();
  }

  override life(seconds: number) {
    if (!this.isZombie && this.loc?.isTurf()) {
      // Only a corpse next to it or under it
      for (const H of world.mobsInView(this, 1)) {
        if (H instanceof Human && H.stat === Stat.Dead) {
          this.zombify(H);
          break;
        }
      }
    }
    if (this.factory && this.z !== this.factory.z) this.death();
    super.life(seconds);
  }

  zombify(H: Human) {
    this.isZombie = 1;
    const suit = H.slots.wear_suit as (Atom & { armor?: Record<string, number> | null }) | null | undefined;
    // That zombie's got armor, it gets armor
    if (suit) this.maxHealth += suit.armor?.melee ?? 0;
    this.maxHealth += 40;
    this.health = this.maxHealth;
    this.bruteLoss = 0;
    this.name = "blob zombie";
    this.desc = "A shambling corpse animated by the blob.";
    this.meleeDamageLower += 8;
    this.meleeDamageUpper += 11;
    this.deathCloudSize = 0;
    this.icon = H.icon;
    this.iconState = "zombie";
    this.iconLiving = "zombie";
    (H as Human & { hairStyle?: string }).hairStyle = "Bald";
    H.updateIcon();
    H.forceMove(this);
    this.oldguy = H;
    this.updateIcons();
    this.visibleMessage(`<span class='warning'>The corpse of ${e(H.name)} suddenly rises!</span>`);
  }

  /** On death, a small cloud of harmful gas */
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    const location = this.getTurf();
    if (this.overmind?.blobstrain) this.overmind.blobstrain.onSporedeath(this);
    else this.reagents.add("/datum/reagent/toxin/spore", 10);
    if (location) chemSmokeSpread(location, this.reagents, this.deathCloudSize);
    // Puts the factory on cooldown
    if (this.factory) this.factory.sporeDelay = world.time + this.factory.sporeCooldown;
    super.death(gibbed);
  }

  override destroy() {
    this.factory?.spores.delete(this);
    this.factory = null;
    if (this.oldguy) {
      const t = this.getTurf();
      if (t) this.oldguy.forceMove(t);
      this.oldguy = null;
    }
    super.destroy();
  }

  override updateIcons() {
    this.color = this.overmind ? this.overmind.blobstrain.complementaryColor : null;
    this.headOverlay = null;
    if (this.isZombie) {
      // Looks better uncoloured, with a coloured blob for a head
      this.color = null;
      this.headOverlay = { icon: "icons/mob/blob", state: "blob_head", color: this.overmind?.blobstrain.complementaryColor };
    }
    this.updateIcon();
  }

  override buildOverlays() {
    const out = super.buildOverlays();
    if (this.isZombie && this.oldguy) out.push(...(this.oldguy.appearance().overlays ?? []).map((o) => ({ ...o })));
    if (this.headOverlay) out.push({ ...this.headOverlay, layer: 0.5 });
    return out;
  }
}

/** The fragile spores zombifying pods leave behind */
export class BlobSporeWeak extends BlobSpore {
  override type = "/mob/living/simple_animal/hostile/blob/blobspore/weak";
}

/** Blobbernauts: big, tough and slowly regenerating near nodes and the core, but they die away from the blob */
export class Blobbernaut extends BlobMob {
  override type = "/mob/living/simple_animal/hostile/blob/blobbernaut";
  /** Strong, independent blobbernauts don't need the blob */
  independent = false;
  override initialize() {
    super.initialize();
    // No pulling people deep into the blob, unless it's independent, in which case it doesn't pass through blobs
    if (this.independent) this.passFlags &= ~PASSBLOB;
  }

  override startPulling(AM: Movable, ...rest: unknown[]) {
    if (!this.independent) return false;
    return (super.startPulling as (AM: Movable, ...rest: unknown[]) => boolean)(AM, ...rest);
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.stat === Stat.Dead || this.destroyed || this.independent) return;
    const near: Atom[] = [...world.inRange(this, 2)];
    let damagesources = 0;
    if (!near.some((a) => a.isType("/obj/structure/blob"))) damagesources++;
    if (!this.factory) damagesources++;
    else {
      const t = this.getTurf();
      const color = this.overmind ? this.overmind.blobstrain.complementaryColor : "#000000";
      if (near.some((a) => a.isType("/obj/structure/blob/core"))) {
        this.adjustHealth(-this.maxHealth * 0.1);
        if (t) world.spawn("/obj/effect/temp_visual/heal", t, { color });
      }
      if (near.some((a) => a.isType("/obj/structure/blob/node"))) {
        this.adjustHealth(-this.maxHealth * 0.05);
        if (t) world.spawn("/obj/effect/temp_visual/heal", t, { color });
      }
    }
    if (damagesources) {
      // 2.5% of max health away from the blob or without a factory, 5% with neither
      for (let i = 0; i < damagesources; i++) this.adjustHealth(this.maxHealth * 0.025);
      this.flick("nautdamage", 8);
    }
  }

  override adjustHealth(amount: number, update = true, forced = false) {
    const r = super.adjustHealth(amount, update, forced);
    if (update) this.updateHud();
    return r;
  }

  override attackTarget(t: Living) {
    super.attackTarget(t);
    if (this.overmind) this.overmind.blobstrain.blobbernautAttack(t, this);
  }

  override unarmedAttackSpecial(target: Atom): boolean {
    const r = super.unarmedAttackSpecial(target);
    if (r && target instanceof Living && target !== this && this.overmind) this.overmind.blobstrain.blobbernautAttack(target, this);
    return r;
  }

  /** With an overmind, the strain's reaction does the damage instead of raw force */
  override updateIcons() {
    super.updateIcons();
    if (this.overmind) {
      this.meleeDamageLower = 4;
      this.meleeDamageUpper = 4;
      this.attacktext = this.overmind.blobstrain.blobbernautMessage;
    } else {
      this.meleeDamageLower = 20;
      this.meleeDamageUpper = 20;
      this.attacktext = "slams";
    }
  }

  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    super.death(gibbed);
    if (this.factory) {
      this.factory.naut = null;
      this.factory.maxIntegrity = 200;
    }
    this.flick("blobbernaut_death");
  }

  /** datum/hud/blobbernaut: its own health and the core's, as percentages and numbers */
  override hudData(): HudPacket {
    const base = super.hudData();
    const screenObjs: ScreenObj[] = [
      { id: "nauthealth", icon: "icons/mob/blob", state: "nauthealth", loc: "EAST-1:28,CENTER:17", name: "health", text: `${Math.round((this.health / this.maxHealth) * 200) / 2}%`, textColor: "#e36600" },
      { id: "corehealth", icon: "icons/mob/blob", state: "corehealth", loc: "EAST-1:28,CENTER-1:15", name: "overmind health", text: this.overmind?.blobCore ? String(Math.round(this.overmind.blobCore.objIntegrity)) : "", textColor: "#82ed00" },
    ];
    const alerts = [...(base.alerts ?? [])];
    if (!this.factory && !this.independent && this.stat !== Stat.Dead) alerts.push({ id: "nofactory", icon: "icons/mob/screen_alert", state: "blobbernaut_nofactory", name: "No Factory", desc: "You have no factory, and are slowly dying!" });
    return { ...base, health: null, screenObjs, alerts };
  }
}

export class IndependentBlobbernaut extends Blobbernaut {
  override type = "/mob/living/simple_animal/hostile/blob/blobbernaut/independent";
  override independent = true;
}

registerType("/mob/living/simple_animal/hostile/blob", BlobMob);
registerType("/mob/living/simple_animal/hostile/blob/blobspore", BlobSpore);
registerType("/mob/living/simple_animal/hostile/blob/blobspore/weak", BlobSporeWeak);
registerType("/mob/living/simple_animal/hostile/blob/blobbernaut", Blobbernaut);
registerType("/mob/living/simple_animal/hostile/blob/blobbernaut/independent", IndependentBlobbernaut);
