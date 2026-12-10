// Replica pods, from modules/hydroponics/grown/replicapod.dm.
// The seeds take an injection of blood. A sample from someone cloneable (with a mind) is kept: when the pod is
// harvested, if that person is dead and their ghost can still come back, they wake up as a podperson with the
// donor's name, gender, blood type, features, factions and quirks. Otherwise the harvest is a packet of seeds,
// sometimes two. Pods only grow people while REVIVAL_POD_PLANTS is on in the game options.
import { world } from "../../engine/world";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Reagents } from "../reagents/holder";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";
import { prob, rand } from "../util";
import { Seed } from "./seeds";
import { addQuirk } from "../quirks";

type BloodData = { donor?: string; ckey?: string | null; gender?: Human["gender"]; bloodType?: string; cloneable?: boolean; features?: Record<string, unknown>; factions?: string[]; quirks?: string[] };

export class ReplicaPodSeed extends Seed {
  override type = "/obj/item/seeds/replicapod";
  reagents!: Reagents;
  volume = 5;
  ckey: string | null = null;
  realName: string | null = null;
  bloodGender: Human["gender"] | null = null;
  bloodType: string | null = null;
  features: Record<string, unknown> | null = null;
  factions: string[] | null = null;
  quirks: string[] | null = null;
  containsSample = false;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.volume, this, ReagentFlag.Injectable | ReagentFlag.Drawable);
  }
  private lastTotal = 0;
  /** on_reagent_change(): a cloneable sample is remembered, anything else is rejected */
  onReagentChange() {
    const added = this.reagents.total > this.lastTotal;
    this.lastTotal = this.reagents.total;
    const B = this.reagents.get("/datum/reagent/blood");
    if (added && B) {
      const d = (B.data ?? {}) as BloodData;
      if (d.ckey && d.cloneable !== false) {
        this.ckey = d.ckey ?? null;
        this.realName = d.donor ?? null;
        this.bloodGender = d.gender ?? null;
        this.bloodType = d.bloodType ?? null;
        this.features = d.features ?? null;
        this.factions = d.factions ?? null;
        this.quirks = d.quirks ?? null;
        this.containsSample = true;
        this.visibleMessage(`<span class='notice'>The ${e(this.name)} is injected with a fresh blood sample.</span>`);
        log(LogCategory.Game, `${d.ckey}'s cloning record was added to ${this.name} at ${this.x},${this.y},${this.z}`);
      } else this.visibleMessage(`<span class='warning'>The ${e(this.name)} rejects the sample!</span>`);
    }
    if (!this.reagents.has("/datum/reagent/blood")) {
      this.ckey = this.realName = this.bloodType = null;
      this.bloodGender = null;
      this.features = null;
      this.factions = null;
      this.quirks = null;
      this.containsSample = false;
    }
  }
  override analyzerText() {
    let text = super.analyzerText();
    if (this.containsSample) text += "\n It contains a blood sample!";
    return text;
  }
  override harvest(user: Mob): Item[] {
    const parent = this.loc as Atom & { updateTray(u: Mob | null): void };
    let makePodman = false;
    let player = null as (typeof world.players extends Set<infer P> ? P : never) | null;
    if (settings.game.revivalPodPlants && this.ckey) {
      for (const p of world.players) {
        if (p.ckey !== this.ckey || !p.mob) continue;
        const M = p.mob;
        if (M instanceof Observer) makePodman = M.canReenter;
        else if (M.stat === Stat.Dead && !(M as Human & { suiciding?: boolean }).suiciding) makePodman = !(M as Human & { hellbound?: boolean }).hellbound;
        player = p;
        break;
      }
    }
    const result: Item[] = [];
    const t = parent.getTurf();
    if (makePodman && player && t) {
      const podman = world.spawn<Human>("/mob/living/carbon/human", t);
      podman.realName = podman.name = this.realName || `Pod Person (${rand(1, 999)})`;
      const old = player.mob;
      player.setMob(podman);
      if (old instanceof Observer) old.qdel();
      if (this.bloodGender) podman.gender = this.bloodGender;
      for (const f of this.factions ?? []) if (!podman.faction.includes(f)) podman.faction.push(f);
      const features = { ...(this.features ?? {}) };
      if (!features.mcolor) features.mcolor = "#59CE00";
      // hardset_dna(): podman cloning is inaccurate, always a podperson
      podman.setSpecies("pod");
      if (this.bloodType) podman.bloodType = this.bloodType;
      Object.assign(podman as object, { features: { ...(podman as Human & { features?: object }).features, ...features } });
      for (const q of this.quirks ?? []) addQuirk(podman, q, false);
      podman.updateIcon();
      log(LogCategory.Game, `${this.ckey} cloned as a podman via ${this.name} at ${t.x},${t.y},${t.z}`);
    } else {
      let n = 1;
      if (prob(this.getYield() * 20)) n++;
      const out = (user.adjacent(parent) ? user.loc : parent.loc) ?? t;
      for (let i = 0; i < n; i++) {
        const s = this.copy();
        s.forceMove(out);
        result.push(s);
      }
    }
    parent.updateTray(user);
    return result;
  }
}

registerType("/obj/item/seeds/replicapod", ReplicaPodSeed);
void e;
