import { R_ADMIN } from "../../admin/rights";
// /mob/dead/observer - ghosts! You died (or observed) and now you float around being nosy
import type { HudPacket } from "@vmstation/shared";
import { dirOffset } from "@vmstation/shared";
import { Mob, Stat } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";

export const INVISIBILITY_OBSERVER = 60;

/** ghost looks. The original locked most of these behind byond membership (issue #26), now everyone gets them */
export const GHOST_FORMS = ["ghost", "ghost_red", "ghost_black", "ghost_blue", "ghost_yellow", "ghost_green", "ghost_pink", "ghost_cyan", "ghost_dblue", "ghost_dred", "ghost_dgreen", "ghost_dcyan", "ghost_grey", "ghost_dyellow", "ghost_dpink", "skeleghost", "ghost_purpleswirl", "ghost_rainbow", "ghost_fire", "ghost_funkypurp", "ghost_pinksherbert", "ghost_blazeit", "ghost_mellow", "ghost_camo", "ghostian2", "ghostking", "catghost"];

export class Observer extends Mob {
  override type = "/mob/dead/observer";
  override density = false;
  override stat = Stat.Dead;
  /** The body we left behind, if we can go back */
  body: Mob | null = null;
  canReenter = true;
  /** What we're orbiting (following) */
  orbiting: Atom | null = null;
  /** Admin ghosts get all access and can interact with stuff */
  adminGhost = false;
  lastOrbitTick = 0;

  override initialize() {
    super.initialize();
    this.invisibility = INVISIBILITY_OBSERVER;
    this.seeInvisible = INVISIBILITY_OBSERVER;
    this.sight = 4 | 8 | 16; // SEE_MOBS | SEE_OBJS | SEE_TURFS. ghosts see through walls
    this.icon = "icons/mob/mob";
    this.iconState = "ghost";
    this.alpha = 150;
    this.layer = 6;
    this.grantAllLanguages(); // Observers understand everything
    world.mobs.add(this);
  }

  override destroy() {
    world.mobs.delete(this);
    super.destroy();
  }

  override understands() {
    return true; // The dead understand everything. Its one of the perks
  }

  override relayMove(dir: number) {
    const now = Date.now();
    this.orbiting = null;
    const t = this.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx, t.y + dy, t.z);
    this.dir = dir;
    if (dest) {
      this.glideMs = 50;
      this.setLoc(dest, true);
    }
    this.nextStep = now + 50;
  }

  override canMove() {
    return true;
  }

  override say(message: string) {
    this.deadsay(message);
  }

  override examine(user: Mob) {
    return [`That's <b>${escapeHtml(this.name)}</b>, a ghost. Spooky.`];
  }

  /** Follow something around */
  orbit(target: Atom) {
    this.orbiting = target;
    const t = target.getTurf();
    if (t) this.forceMove(t);
    this.toChat(`<span class='notice'>Now orbiting ${escapeHtml(target.name)}.</span>`);
  }

  override life() {
    // Nothing to do, you're dead. Follow your orbit target though
  }

  /** Called every tick by the ghost subsystem to keep orbiters glued to their target */
  followOrbit() {
    const o = this.orbiting;
    if (!o) return;
    if (o.destroyed) {
      this.orbiting = null;
      return;
    }
    const t = o.getTurf();
    if (t && t !== this.loc) {
      this.glideMs = 100;
      this.setLoc(t, true);
    }
  }

  reenterCorpse() {
    if (!this.body || this.body.destroyed || !this.canReenter) {
      this.toChat("<span class='warning'>You have no body to return to.</span>");
      return false;
    }
    if (this.body.client) {
      this.toChat("<span class='warning'>Someone else is in your body!</span>");
      return false;
    }
    const p = this.client;
    if (!p) return false;
    p.setMob(this.body);
    this.qdel();
    return true;
  }

  override hudData(): HudPacket {
    return { kind: "ghost" };
  }

  override statTabs() {
    return [
      {
        name: "Ghost",
        lines: [
          ["Body", this.body && !this.body.destroyed ? escapeHtml(this.body.name) : "none"] as [string, string],
          ["Orbiting", this.orbiting ? escapeHtml(this.orbiting.name) : "nothing"] as [string, string],
        ],
      },
    ];
  }

  override hasUnlimitedAccess() {
    return this.adminGhost;
  }
}

registerType("/mob/dead", Observer);
registerType("/mob/dead/observer", Observer);

/** Turn a mob into a ghost, leaving the body behind */
export function ghostize(mob: Mob, canReenter: boolean): Mob | null {
  const p = mob.client;
  if (!p) return null;
  const t = mob.getTurf() ?? world.turfAt(128, 128, world.stationZ);
  const ghost = world.spawn<Observer>("/mob/dead/observer", t);
  ghost.name = mob.realName || mob.name || p.key;
  ghost.realName = ghost.name;
  ghost.body = mob instanceof Observer ? null : mob;
  ghost.canReenter = canReenter;
  ghost.ckey = p.ckey;
  if (GHOST_FORMS.includes(p.prefs.ghostForm)) ghost.iconState = p.prefs.ghostForm;
  if (p.checkRights(R_ADMIN)) ghost.adminGhost = false;
  p.setMob(ghost);
  if (mob instanceof Observer) mob.qdel();
  world.events.emit("ghostCreated", ghost);
  return ghost;
}
