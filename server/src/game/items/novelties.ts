// Latex gloves blown up into balloons, picket signs, the gavel block and the taster: game/objects/items/latexballoon.dm,
// signs.dm, courtroom.dm and taster.dm
import { escapeHtml as e, type Atom, type BulletAct } from "../../engine/atom";
import { Item } from "../../engine/item";
import { CLICK_CD_MELEE, Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import type { Projectile } from "../combat/weapons";
import { assumeAir } from "../atmos/air";
import { T0C, type GasMixture } from "../atmos/gas";
import { prompts } from "../input";
import { Living } from "../mobs/living";
import type { Reagents } from "../reagents/holder";
import { heatOf } from "../turfs/mineral_turfs";
import { prob, strippedInput } from "../util";
import { Tank } from "./tanks";

/** GLOB.pointed_types: is_pointed() */
const POINTED_TYPES = ["/obj/item/pen", "/obj/item/screwdriver", "/obj/item/reagent_containers/syringe", "/obj/item/kitchen/fork"];

/** /obj/item/latexballon */
export class LatexBalloon extends Item {
  override type = "/obj/item/latexballon";
  airContents: GasMixture | null = null;

  private setState(icon: string, inHand: string) {
    this.iconState = icon;
    this.itemState = inHand;
    if (this.loc instanceof Mob) this.loc.updateInhands();
  }
  /** blow() */
  private blow(tank: Tank, user: Mob) {
    if (this.iconState === "latexballon_bursted") return;
    this.setState("latexballon_blow", "latexballon");
    user.toChat(`<span class='notice'>You blow up ${e(this.name)} with ${e(tank.name)}.</span>`);
    this.airContents = tank.removeAirVolume(3);
  }
  /** burst(): the air goes back to the room */
  burst() {
    if (!this.airContents || this.iconState !== "latexballon_blow") return;
    this.playSound("sound/weapons/gunshot.ogg", 100, true);
    this.setState("latexballon_bursted", "lgloves");
    const T = this.getTurf();
    if (T) assumeAir(T, this.airContents);
    this.airContents = null;
  }
  override exAct(severity: number) {
    this.burst();
    if (severity === 1 || (severity === 2 && prob(50))) this.qdel();
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (!P.nodamage) this.burst();
    return super.bulletAct(P, defZone);
  }
  override temperatureExpose(_air: unknown, temperature: number) {
    if (temperature > T0C + 100) this.burst();
  }
  override attackBy(W: Item, user: Mob): boolean {
    if (W instanceof Tank) this.blow(W, user);
    else if (W.sharpness || heatOf(W) || POINTED_TYPES.some((t) => W.isType(t))) this.burst();
    return true;
  }
}

/** /obj/item/picket_sign: written on with a pen or crayon; the cyborg's is rewritten with its button */
export class PicketSign extends Item {
  override type = "/obj/item/picket_sign";
  label = "";
  private lastWave = 0;

  /** retext() */
  async retext(user: Mob): Promise<void> {
    if (!user.isLiterate()) return user.toChat(`<span class='notice'>You scribble illegibly on ${e(this.name)}!</span>`);
    const text = strippedInput(await prompts.text(user, "Sign Label", "What would you like to write on the sign?", 30), 30);
    if (!text || this.destroyed || !(user instanceof Living) || !user.canUseTopic(this, true)) return;
    this.label = text;
    this.name = `${text} sign`;
    this.desc = `It reads: ${text}`;
  }
  uiActionClick(user: Mob) {
    void this.retext(user);
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (!W.isType("/obj/item/pen") && !W.isType("/obj/item/toy/crayon")) return super.attackBy(W, user, params);
    void this.retext(user);
    return true;
  }
  override attackSelf(user: Mob) {
    if (this.lastWave + 2000 >= world.time) return;
    this.lastWave = world.time;
    user.visibleMessage(`<span class='warning'>${e(user.name)} waves around ${this.label ? `the "${e(this.label)}" sign` : "blank sign"}.</span>`);
    user.changeNextMove(CLICK_CD_MELEE);
  }
}

/** /obj/item/gavelblock */
export class GavelBlock extends Item {
  override type = "/obj/item/gavelblock";
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (!I.isType("/obj/item/gavelhammer")) return super.attackBy(I, user, params);
    this.playSound("sound/items/gavel.ogg", 100, true);
    user.visibleMessage(`<span class='warning'>${e(user.name)} strikes ${e(this.name)} with ${e(I.name)}.</span>`);
    user.changeNextMove(CLICK_CD_MELEE);
    return true;
  }
}

/** /obj/item/taster */
export class Taster extends Item {
  override type = "/obj/item/taster";
  tasteSensitivity = 15;
  override async afterAttack(O: Atom, user: Mob, proximity: boolean) {
    const reagents = (O as Atom & { reagents?: Reagents }).reagents;
    if (proximity && reagents) user.toChat(`<span class='notice'>${e(this.name)} tastes <span class='italics'>${reagents.tasteMessage(this.tasteSensitivity)}</span> in ${e(O.name)}.</span>`);
  }
}

registerType("/obj/item/latexballon", LatexBalloon);
registerType("/obj/item/picket_sign", PicketSign);
registerType("/obj/item/gavelblock", GavelBlock);
registerType("/obj/item/taster", Taster);
