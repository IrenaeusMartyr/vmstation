// The guillotine, from game/objects/structures/guillotine.dm: strap someone in, pull the lever on harm intent, and
// a sharp enough blade takes the head (the crowd claps); a dull one just hurts. A whetstone sharpens the raised
// blade. (The original's plasteel repair was dead code, overridden by its second attackby, so it is left out.)
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Structure } from "./structures";
import { pThey } from "../util";
import { Human } from "../mobs/human";
import { dismember, limbDamage } from "../mobs/limbs";
import { log, LogCategory } from "../../log";
import { Stack } from "../items/items";

const MAX_SHARP = 10;
const DECAP_MIN_SHARP = 7;
const ANIMATION_LENGTH = 9;
const HEAD_OFFSET = 16;
const LAYER_DIFF = 1.2;
const ACTIVATE_DELAY = 30;
const WRENCH_DELAY = 10;
type Blade = "raised" | "moving" | "dropped" | "sharpening";

export class Guillotine extends Structure {
  override type = "/obj/structure/guillotine";
  override density = true;
  override anchored = true;
  blade: Blade = "raised";
  bladeSharpness = MAX_SHARP;
  killCount = 0;
  /** something is already happening to it (the lever, a wrench) */
  currentAction = false;
  override initialize() {
    super.initialize();
    this.layer = 4.1;
  }
  override buildOverlays(): Overlay[] {
    if (!this.killCount) return [];
    const blood = this.killCount === 1 ? "bloody" : this.killCount === 2 ? "bloodier" : "bloodiest";
    return [{ icon: this.icon, state: `guillotine_${blood}_overlay` }];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    let msg = `It is ${this.anchored ? "wrenched to the floor." : "unsecured. A wrench should fix that."}<br/>`;
    if (this.blade === "raised") msg += `The blade is raised, ready to fall, and${this.bladeSharpness >= DECAP_MIN_SHARP ? " looks sharp enough to decapitate without any resistance." : " doesn't look particularly sharp. Perhaps a whetstone can be used to sharpen it."}`;
    else msg += "The blade is hidden inside the stocks.";
    l.push(msg);
    if (this.buckledMobs.length) l.push("Someone appears to be strapped in. You can help them out, or you can harm them by activating the guillotine.");
    return l;
  }
  private setState(icon: string) {
    this.iconState = icon;
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (this.currentAction || this.blade === "moving") return true;
    if (this.blade === "dropped") {
      this.blade = "moving";
      this.setState("guillotine_raise");
      this.addTimer(() => {
        this.blade = "raised";
        this.setState("guillotine_raised");
      }, ANIMATION_LENGTH);
      return true;
    }
    if (this.blade !== "raised") return true;
    if (this.buckledMobs.length) {
      if (user.intent === "harm") {
        user.visibleMessage("<span class='warning'>" + e(user.name) + " begins to pull the lever!</span>", "<span class='warning'>You begin to the pull the lever.</span>");
        this.currentAction = true;
        void user.doAfter(ACTIVATE_DELAY, this).then((ok) => {
          this.currentAction = false;
          if (!ok || this.blade !== "raised") return;
          this.blade = "moving";
          this.setState("guillotine_drop");
          // two short so the sound and the cut land with the animation
          this.addTimer(() => this.dropBlade(user), ANIMATION_LENGTH - 2);
        });
      } else this.unbuckleAllMobs();
      return true;
    }
    this.blade = "moving";
    this.setState("guillotine_drop");
    this.addTimer(() => this.dropBlade(null), ANIMATION_LENGTH);
    return true;
  }
  dropBlade(user: Mob | null) {
    const h = this.buckledMobs[0];
    if (h instanceof Human && this.bladeSharpness && !h.missingLimbs.has("head")) {
      this.playSound("sound/weapons/bladeslice.ogg", 100, true);
      if (this.bladeSharpness >= DECAP_MIN_SHARP || limbDamage(h, "head").brute >= 100) {
        this.unbuckleAllMobs();
        dismember(h, "head", "cut off by the guillotine");
        log(LogCategory.Attack, `${user?.userkey ?? "?"} beheaded ${h.userkey ?? "npc"}/${h.realName} with a guillotine`);
        this.killCount++;
        // the crowd is pleased; bigger crowds clap for longer
        let delay = 0;
        for (const m of world.mobsInView(this, 7)) if (m instanceof Human && m.stat === 0) {
          const d = delay++ * 0.3;
          m.addTimer(() => m.emote("clap"), d);
        }
      } else {
        h.applyDamage(15 * this.bladeSharpness, "brute", "head");
        log(LogCategory.Attack, `${user?.userkey ?? "?"} dropped the guillotine blade on ${h.userkey ?? "npc"}/${h.realName}, non-fatally`);
        h.emote("scream");
      }
      if (this.bladeSharpness > 1) this.bladeSharpness--;
    }
    this.blade = "dropped";
    this.setState("guillotine");
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/sharpener")) {
      if (this.blade === "sharpening") return true;
      if (this.blade !== "raised") return user.toChat("<span class='warning'>You need to raise the blade in order to sharpen it!</span>"), true;
      if (this.bladeSharpness >= MAX_SHARP) return user.toChat("<span class='warning'>The blade is sharp enough!</span>"), true;
      this.blade = "sharpening";
      const ok = await user.doAfter(7, this);
      this.blade = "raised";
      if (ok) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} sharpens the large blade of the guillotine.</span>`, "<span class='notice'>You sharpen the large blade of the guillotine.</span>");
        this.bladeSharpness++;
        this.playSound("sound/items/unsheath.ogg", 100, true);
      }
      return true;
    }
    if (item instanceof Stack && item.isType("/obj/item/stack/sheet/plasteel")) {
      await this.repairBlade(item, user);
      return true;
    }
    if (item.isTool("wrench")) return this.wrenchAct(user, item);
    return super.attackBy(item, user);
  }
  private async repairBlade(plasteel: Stack, user: Mob) {
    user.toChat("<span class='notice'>You start repairing the guillotine with the plasteel.</span>");
    if (this.bladeSharpness >= MAX_SHARP) return user.toChat("<span class='notice'>The guillotine is already fully repaired!</span>");
    if (!(await user.doAfter(100, user))) return user.toChat("<span class='notice'>You stop repairing the guillotine with the plasteel.</span>");
    this.bladeSharpness = Math.min(MAX_SHARP, this.bladeSharpness + 3);
    plasteel.use(1);
    user.toChat("<span class='notice'>You repair the guillotine with the plasteel.</span>");
  }
  override buckleMob(M: Mob, force = false, _checkLoc = true, user: Mob | null = null): boolean {
    if (!this.anchored) return user?.toChat(`<span class='warning'>The ${e(this.name)} needs to be wrenched to the floor!</span>`), false;
    if (!(M instanceof Human)) return user?.toChat(`<span class='warning'>It doesn't look like ${pThey(M)} can fit into this properly!</span>`), false;
    if (this.blade !== "raised") return user?.toChat("<span class='warning'>You need to raise the blade before buckling someone in!</span>"), false;
    return super.buckleMob(M, force, false, user);
  }
  /** post_buckle_mob(): only the head shows, above the stocks */
  override postBuckleMob(M: Mob) {
    if (!(M instanceof Human)) return;
    M.headOnly = true;
    M.pixelY -= HEAD_OFFSET;
    M.layer += LAYER_DIFF;
    M.updateIcon();
    super.postBuckleMob(M);
  }
  override postUnbuckleMob(M: Mob) {
    if (M instanceof Human) M.headOnly = false;
    M.pixelY += HEAD_OFFSET;
    M.layer -= LAYER_DIFF;
    M.updateIcon();
    super.postUnbuckleMob(M);
  }
  override async wrenchAct(user: Mob, tool: Item) {
    if (this.buckledMobs.length) return user.toChat("<span class='warning'>Can't unfasten, someone's strapped in!</span>"), true;
    if (this.currentAction) return true;
    this.currentAction = true;
    const ok = await user.doAfter(WRENCH_DELAY, this);
    this.currentAction = false;
    if (!ok) return true;
    tool.playSound("sound/items/ratchet.ogg", 50, true);
    this.anchored = !this.anchored;
    user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
    this.dir = 2;
    return true;
  }
}
registerType("/obj/structure/guillotine", Guillotine);
