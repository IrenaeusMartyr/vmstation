// ED-209: beepsky's big brother. Same judgement, but with a gun bolted on and walls are more of a suggestion.
// Ported from mob/living/simple_animal/bot/ed209bot.dm. YOU HAVE TWENTY SECONDS TO COMPLY
import { world } from "../../../engine/world";
import type { Atom } from "../../../engine/atom";
import { registerType } from "../../../engine/registry";
import { typeExists } from "../../../engine/typetree";
import { Secbot } from "./types";
import { BotMode } from "./bot";
import { Carbon, Human } from "../human";
import { fireProjectile } from "../../combat/weapons";
import { ACCESS } from "../../access";
import { pick } from "../../util";
import { Stat } from "../../../engine/mob";

const cheb = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

export class ED209 extends Secbot {
  override alertSounds() {
    return ["sound/voice/ed209_20sec.ogg", "sound/voice/edplaceholder.ogg"];
  }
  override type = "/mob/living/simple_animal/bot/ed209";
  /** "" for the real deal, "b" or "r" for the lasertag editions */
  lasercolor = "";
  /** Deciseconds between shots */
  shotDelay = 15;
  lastFired = 0;
  /** Lasertag bots go limp for 10s when tagged by the other team */
  disabled = false;
  vestType = "/obj/item/clothing/suit/armor/vest";
  cellType = "/obj/item/stock_parts/cell";

  override initialize() {
    super.initialize();
    this.applyLasercolor();
  }
  /** Lasertag edition setup. Construction calls it again after picking the team */
  applyLasercolor() {
    if (this.lasercolor) {
      this.shotDelay = 6; // Longer shot delay because JESUS CHRIST (the original comment, not ours. It's shorter)
      this.checkRecords = false;
      this.arrestType = true;
      if (/^ED-209 Security Robot$/.test(this.name)) {
        this.name = this.lasercolor === "b" ? pick(["BLUE BALLER", "SANIC", "BLUE KILLDEATH MURDERBOT"]) : pick(["RED RAMPAGE", "RED ROVER", "RED KILLDEATH MURDERBOT"]);
      }
    }
    this.updateIcon();
  }
  override baseState() {
    return `${this.lasercolor}ed209`;
  }
  override updateIconState() {
    this.iconState = this.mode === BotMode.Hunt ? `${this.lasercolor}ed209-c` : `${this.lasercolor}ed209${this.on && !this.disabled ? 1 : 0}`;
  }
  override unlockAccess() {
    return this.lasercolor ? [ACCESS.maint_tunnels, ACCESS.theatre] : [ACCESS.security];
  }
  /** Original set_weapon. Yes, a sane ED-209 fires nets with a laser noise */
  projectile(): [string, string] {
    if (this.botEmagged) return [this.lasercolor ? "/obj/item/projectile/beam/lasertag" : "/obj/item/projectile/beam", "sound/weapons/laser.ogg"];
    if (this.lasercolor === "b") return ["/obj/item/projectile/beam/lasertag/bluetag", "sound/weapons/laser.ogg"];
    if (this.lasercolor === "r") return ["/obj/item/projectile/beam/lasertag/redtag", "sound/weapons/laser.ogg"];
    return ["/obj/item/projectile/energy/net", "sound/weapons/laser.ogg"];
  }
  override threat(c: Carbon): number {
    if (this.botEmagged) return 10;
    if (!this.lasercolor) return super.threat(c);
    if (!(c instanceof Human)) return 0;
    // Lasertag bots hunt the other team, how great is that? -Sieve
    const foe = this.lasercolor === "b" ? "red" : "blue";
    let n = 0;
    if (c.slots.wear_suit?.isType(`/obj/item/clothing/suit/${foe}tag`)) n += 4;
    if (c.held.some((i) => i?.isType(`/obj/item/gun/energy/laser/${foe}tag`))) n += 4;
    if (c.slots.belt?.isType(`/obj/item/gun/energy/laser/${foe}tag`)) n += 2;
    return n;
  }
  shootAt(target: Atom) {
    const now = world.time;
    if (now <= this.lastFired + this.shotDelay) return false;
    const from = this.loc?.isTurf() ? this.getTurf() : null;
    if (!from || !target.getTurf()) return false;
    this.lastFired = now;
    const [proj, sound] = this.projectile();
    if (!typeExists(proj)) return false;
    this.playSound(sound, 50, true);
    fireProjectile(proj, from, target, this);
    return true;
  }
  override botAction() {
    if (this.disabled) return;
    // pick someone in range to shoot at before doing anything else
    const targets: Carbon[] = [];
    for (const m of world.mobsInView(this, 7)) {
      if (!(m instanceof Carbon) || m.incapacitated()) continue;
      const d = cheb(this, m);
      if (d <= 1 || d > 7 || this.threat(m) < 4) continue;
      targets.push(m);
    }
    if (targets.length) {
      const t = pick(targets);
      if (t.stat !== Stat.Dead && !t.lying && !t.handcuffed) this.shootAt(t);
    }
    // Lasertag bots don't want to arrest anyone
    if (this.lasercolor && this.mode === BotMode.Idle) {
      if (this.autoPatrol) this.mode = BotMode.StartPatrol;
      return;
    }
    if (this.lasercolor && (this.mode === BotMode.StartPatrol || this.mode === BotMode.Patrol)) return this.patrolStep();
    super.botAction();
  }
  override bulletAct(proj: Atom) {
    const foe = this.lasercolor === "b" ? "red" : this.lasercolor === "r" ? "blue" : null;
    if (!this.disabled && foe && proj.isType(`/obj/item/projectile/beam/lasertag/${foe}tag`)) {
      this.disabled = true;
      this.target = null;
      this.updateIcon();
      this.addTimer(() => {
        this.disabled = false;
        this.updateIcon();
      }, 100);
      return true;
    }
    return super.bulletAct(proj);
  }
  override emagNoun() {
    return "target assessment circuits";
  }
  override dropParts() {
    const t = this.getTurf();
    if (!t) return;
    const drop = (p: string) => typeExists(p) && world.spawn(p, t);
    drop("/obj/item/bot_assembly/ed209");
    drop(this.vestType);
    drop(this.cellType);
    drop(this.lasercolor === "b" ? "/obj/item/gun/energy/laser/bluetag" : this.lasercolor === "r" ? "/obj/item/gun/energy/laser/redtag" : "/obj/item/gun/energy/e_gun/dragnet");
    drop("/obj/item/assembly/prox_sensor");
    drop(pick(["/obj/item/bodypart/l_leg/robot", "/obj/item/bodypart/r_leg/robot"]));
  }
}

registerType("/mob/living/simple_animal/bot/ed209", ED209);
