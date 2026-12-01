// The blob. Ported (simplified) from modules/antagonists/blob. The overmind is a floating camera that
// clicks tiles next to its blob to spread. core makes points, nodes extend, factories make spores.
// 400 tiles and the blob eats the station
import { stationName } from "../station_name";
import type { HudPacket } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Mob, Stat } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { registerMode } from "../gamemodes/modes";
import { SSticker } from "../ticker";
import { Subsystem, Master } from "../../controllers/master";
import { priorityAnnounce } from "../announce";
import { log, LogCategory } from "../../log";
import { shuffle, prob, pick } from "../util";
import type { Player } from "../../net/player";
import { ChatType } from "@vmstation/shared";

const WIN_TILES = 400;

export class BlobTile extends Obj {
  override type = "/obj/structure/blob";
  overmind: Overmind | null = null;
  kind: "normal" | "strong" | "node" | "core" | "factory" | "resource" = "normal";
  override initialize() {
    super.initialize();
    this.icon = "icons/mob/blob";
    this.anchored = true;
    this.density = true;
    this.opacity = false;
    this.applyKind();
  }
  applyKind() {
    const hp: Record<string, number> = { normal: 30, strong: 150, node: 200, core: 400, factory: 200, resource: 60 };
    this.maxIntegrity = this.objIntegrity = hp[this.kind];
    this.iconState = { normal: "blob", strong: "blob_shield", node: "blob_node_overlay", core: "blob_core_overlay", factory: "blob_factory_overlay", resource: "blob_resource_overlay" }[this.kind];
    this.color = this.overmind?.blobColor ?? "#80a020";
    this.name = this.kind === "normal" ? "blob" : `blob ${this.kind}`;
    this.updateIcon();
  }
  override canPass(mover: import("../../engine/movable").Movable) {
    return mover instanceof Overmind || (mover as any).isBlobMob === true;
  }
  override objDestruction() {
    if (this.kind === "core" && this.overmind) this.overmind.coreDestroyed();
    this.qdel();
  }
  override destroy() {
    this.overmind?.tiles.delete(this);
    super.destroy();
  }
  override fireAct(temp: number) {
    if (temp > 373) this.takeDamage(10, "burn", "fire");
  }
  override bulletAct(p: any) {
    this.takeDamage(p.damage ?? 10, p.damageType === "fire" ? "burn" : "brute", "bullet");
    return true;
  }
}

/** The blob player. A camera that floats over its blob */
export class Overmind extends Mob {
  override type = "/mob/camera/blob";
  override density = false;
  points = 60;
  maxPoints = 100;
  core: BlobTile | null = null;
  tiles = new Set<BlobTile>();
  blobColor = pick(["#80a020", "#a02060", "#2080a0", "#c06000", "#8020c0"]);
  isBlobMob = true;
  override initialize() {
    super.initialize();
    this.invisibility = 60;
    this.seeInvisible = 60;
    this.icon = "icons/mob/cameramob";
    this.iconState = "marker";
    this.sight = 16 | 4 | 8;
    this.mouseOpacity = 0;
    world.mobs.add(this);
  }
  override relayMove(dir: number) {
    const t = (this.loc as Turf)?.getStep?.(dir);
    this.dir = dir;
    if (t) {
      this.glideMs = 50;
      this.setLoc(t, true);
    }
    this.nextStep = Date.now() + 50;
  }
  override canMove() {
    return true;
  }
  override say(message: string) {
    for (const p of world.players) if (p.mob instanceof Overmind || p.mob?.isType("/mob/dead")) p.toChat(`<span class='blob'><b>[Blob Telepathy] ${escapeHtml(this.name)}:</b> ${escapeHtml(message)}</span>`, ChatType.Say);
  }
  override hudData(): HudPacket {
    return { kind: "ghost", actions: [
      { id: "strong", name: "Strong Blob (15)", icon: "icons/mob/blob", state: "blob_shield" },
      { id: "node", name: "Node (50)", icon: "icons/mob/blob", state: "blob_node_overlay" },
      { id: "factory", name: "Factory (60)", icon: "icons/mob/blob", state: "blob_factory_overlay" },
      { id: "resource", name: "Resource (40)", icon: "icons/mob/blob", state: "blob_resource_overlay" },
      { id: "jump", name: "Jump to core", icon: "icons/mob/blob", state: "blob_core_overlay" },
    ] };
  }
  override statTabs() {
    return [{ name: "Status", lines: [["Resources", `${Math.floor(this.points)}/${this.maxPoints}`], ["Blobs", `${this.tiles.size}/${WIN_TILES}`]] as [string, string][] }];
  }
  pending: string | null = null;
  override useAction(id: string) {
    if (id === "jump") {
      if (this.core?.getTurf()) this.forceMove(this.core.getTurf());
      return;
    }
    this.pending = id;
    this.toChat(`<span class='notice'>Click a normal blob tile to turn it into a ${id}.</span>`);
  }
  /** Clicking: expand into empty tiles, upgrade blob tiles, attack people */
  blobClick(target: Atom) {
    const t = target.getTurf();
    if (!t) return;
    const here = t.contents.find((c) => c instanceof BlobTile) as BlobTile | undefined;
    if (this.pending && here && here.kind === "normal") {
      const cost: Record<string, number> = { strong: 15, node: 50, factory: 60, resource: 40 };
      if (this.points < cost[this.pending]) {
        this.toChat("<span class='warning'>Not enough resources!</span>");
        return;
      }
      this.points -= cost[this.pending];
      here.kind = this.pending as BlobTile["kind"];
      here.applyKind();
      this.pending = null;
      return;
    }
    if (here) return;
    // Expand: needs a blob next to it
    const adjacent = world.neighbours(t, true).some((n) => n.contents.some((c) => c instanceof BlobTile && c.overmind === this));
    if (!adjacent) return;
    if (this.points < 4) return;
    this.points -= 4;
    const mob = t.contents.find((c) => c instanceof Living && !(c instanceof Overmind)) as Living | undefined;
    if (mob) {
      mob.adjustBruteLoss(20);
      mob.visibleMessage(`<span class='danger'>The blob attacks ${escapeHtml(mob.name)}!</span>`);
      this.playSound("sound/effects/splat.ogg", 50, true);
      return;
    }
    if (t.density) {
      if (prob(30)) t.exAct(3);
      return;
    }
    for (const c of [...t.contents]) if (c.density && !(c instanceof Mob)) c.exAct(2);
    if (t.contents.some((c) => c.density && !(c instanceof Mob))) return;
    this.spawnTile(t, "normal");
  }
  spawnTile(t: Turf, kind: BlobTile["kind"]) {
    const b = world.spawn<BlobTile>("/obj/structure/blob", t);
    b.overmind = this;
    b.kind = kind;
    b.applyKind();
    this.tiles.add(b);
    if (kind === "core") this.core = b;
    if (this.tiles.size >= WIN_TILES && SSticker.phase === "playing") SSticker.endRound("The blob has consumed the station!");
    return b;
  }
  coreDestroyed() {
    this.toChat("<span class='userdanger'>Your core has been destroyed!</span>");
    priorityAnnounce("The biohazard has been contained.", "Biohazard Alert", null);
    for (const b of [...this.tiles]) if (prob(50)) b.qdel();
    this.ghostize(false);
  }
}

// Overminds click through the normal click code, catch it before
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  if (user instanceof Overmind) {
    user.blobClick(target);
    result.handled = true;
  }
});

class BlobSubsystem extends Subsystem {
  override name = "blob";
  override wait = 20;
  override priority = 88;
  override fire() {
    for (const m of world.mobs) {
      if (!(m instanceof Overmind) || !m.core) continue;
      let income = 2;
      for (const b of m.tiles) {
        if (b.kind === "resource") income += 1;
        // Nodes and the core slowly grow on their own and heal around them
        if ((b.kind === "core" || b.kind === "node") && prob(20)) {
          const t = b.getTurf();
          const n = t ? pick(world.neighbours(t)) : null;
          if (n && !n.density && !n.contents.some((c) => c.density)) m.spawnTile(n, "normal");
        }
        if (b.kind === "factory" && prob(15)) {
          const t = b.getTurf();
          if (t) for (const h of world.mobsInView(b, 3)) if (h instanceof Human && h.stat !== Stat.Dead && prob(30)) {
            h.adjustToxLoss(4);
            h.toChat("<span class='warning'>Spores fill the air around you!</span>");
          }
        }
        if (b.objIntegrity < b.maxIntegrity) b.repairDamage(2);
      }
      m.points = Math.min(m.maxPoints, m.points + income);
    }
  }
}
Master.add(new BlobSubsystem());

registerType("/obj/structure/blob", BlobTile);
registerType("/mob/camera/blob", Overmind);

registerMode("blob", () => ({
  name: "blob",
  publicName: "secret",
  minPlayers: 25,
  probability: 0,
  postSetup(crew: Player[]) {
    const p = shuffle(crew.filter((x) => x.prefs.beSpecial.includes("blob") && !x.roleBans.has("blob")))[0];
    if (!p?.mob) return;
    const t = p.mob.getTurf()!;
    const old = p.mob;
    const o = world.spawn<Overmind>("/mob/camera/blob", t);
    o.name = o.realName = `Blob Overmind (${Math.floor(Math.random() * 1000)})`;
    p.setMob(o);
    old.qdel();
    o.spawnTile(t, "core");
    o.toChat("<span class='big bold' style='color:#80a020'>You are the Blob!</span><br>Click tiles next to your blob to expand (4 resources). Use the buttons to build strong blobs, nodes, factories and resource blobs. Reach 400 tiles to win. Protect your core!");
    log(LogCategory.Game, `${p.ckey} became the blob`);
    setTimeout(() => priorityAnnounce(`Confirmed outbreak of level 5 biohazard aboard ${stationName()}. All personnel must contain the outbreak.`, "Biohazard Alert", "sound/ai/outbreak5"), 5 * 60 * 1000);
  },
  announce() {
    world.broadcast("<b>The current game mode is - Blob!</b><br><b>A dangerous alien organism is rapidly spreading throughout the station!</b><br>You must kill it all while minimizing the damage to the station.");
  },
}));
