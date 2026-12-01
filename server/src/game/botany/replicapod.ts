// Replica pods. Ported from modules/hydroponics/grown/replicapod.dm: inject a dead person's blood into the seeds,
// grow them, and if that person's ghost can still come back they're harvested as a podperson. Otherwise the pod
// just gives seeds. This is how podpeople are played, since they aren't in character setup.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Seed, type HydroTray } from "./botany";
import { Reagents } from "../reagents/holder";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

type BloodData = { donor?: string; ckey?: string | null; gender?: Human["gender"]; bloodType?: string; cloneable?: boolean };

export class ReplicaPodSeed extends Seed {
  override type = "/obj/item/seeds/replicapod";
  reagents!: Reagents;
  /** Syringes can put blood in and take it out (INJECTABLE | DRAWABLE) */
  acceptsReagents = true;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(5, this);
  }
  sample(): BloodData | null {
    const b = this.reagents?.get("/datum/reagent/blood");
    const d = b?.data as BloodData | null | undefined;
    return d && d.ckey && d.cloneable !== false ? d : null;
  }
  onReagentChange() {
    const b = this.reagents.get("/datum/reagent/blood");
    if (!b) return;
    if (this.sample()) this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} is injected with a fresh blood sample.</span>`);
    else this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} rejects the sample!</span>`);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.sample()) l.push("<span class='notice'>It contains a blood sample!</span>");
    return l;
  }
  /** harvest(): a podperson if the donor can come back, otherwise a packet of seeds or two */
  harvestSpecial(tray: HydroTray, user: Mob) {
    const d = this.sample();
    const player = d ? [...world.players].find((p) => p.ckey === d.ckey && p.mob && (p.mob instanceof Observer ? p.mob.canReenter : p.mob.stat === Stat.Dead && !(p.mob as Human & { suiciding?: boolean }).suiciding)) : null;
    const t = tray.getTurf();
    if (!t) return true;
    if (d && player) {
      const pod = world.spawn<Human>("/mob/living/carbon/human", t);
      pod.setSpecies("pod");
      pod.realName = pod.name = d.donor || `Pod Person (${1 + Math.floor(Math.random() * 999)})`;
      if (d.gender) pod.gender = d.gender;
      if (d.bloodType) (pod as Human & { bloodType: string }).bloodType = d.bloodType;
      const old = player.mob;
      player.setMob(pod);
      if (old instanceof Observer) old.qdel();
      pod.updateIcon();
      pod.toChat("<span class='notice'>You wake up inside a replica pod, grown from your own blood. You're a podperson now: the light keeps you going.</span>");
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} harvests a podperson from the replica pod!</span>`);
      log(LogCategory.Game, `${player.ckey} was cloned as a podperson by ${user.ckey} at ${t.x},${t.y},${t.z}`);
      return true;
    }
    // One packet of seeds, maybe two
    const out = user.adjacent(tray) ? user.getTurf()! : t;
    const n = prob(this.yield * 20) ? 2 : 1;
    for (let i = 0; i < n; i++) world.spawn("/obj/item/seeds/replicapod", out);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} harvests some seeds from the replica pod.</span>`);
    return true;
  }
}

registerType("/obj/item/seeds/replicapod", ReplicaPodSeed);
