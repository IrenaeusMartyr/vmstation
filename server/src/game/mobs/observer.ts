// /mob/dead/observer, ported from modules/mob/dead/observer/observer.dm (with login.dm and logout.dm): ghosts.
// You died, or observed from the lobby, and now you float around being nosy. Ghosts see in the dark and through
// walls, hear and see everything (chat toggles permitting), orbit things in the shape of your choice, keep your
// character's hair (ghost accessories), and get told about everything they can join as. The verbs, the HUD
// buttons, the spawners menu and the clicking live in mobs/ghost_verbs.ts
import { TICK_LAG } from "../../engine/datum";
import { orbitSteps } from "../orbit";
import type { Appearance, HudPacket, Overlay } from "@vmstation/shared";
import { ChatType, dirOffset } from "@vmstation/shared";
import { R_ADMIN } from "../../admin/rights";
import { Mob, Stat, type ClickParams } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { iconSize } from "../../engine/iconpaths";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import type { Player } from "../../net/player";
import { hairState, facialHairState } from "./appearance_data";
import { SpeciesTrait } from "./species_defines";

const e = escapeHtml;

export const INVISIBILITY_OBSERVER = 60;
import { SEE_INVISIBLE_LIVING, SEE_MOBS, SEE_OBJS, SEE_SELF, SEE_TURFS } from "../../engine/mob";
import { emoteShown } from "../emote_shown";
export { SEE_INVISIBLE_LIVING };
export const SEE_INVISIBLE_OBSERVER = 60;
/** LIGHTING_PLANE_ALPHA_* */
const LIGHTING_ALPHAS = [255, 192, 128, 0];

/** ghost looks. The original locked most of these behind byond membership (issue #26), now everyone gets them */
export const GHOST_FORMS = ["ghost", "ghost_red", "ghost_black", "ghost_blue", "ghost_yellow", "ghost_green", "ghost_pink", "ghost_cyan", "ghost_dblue", "ghost_dred", "ghost_dgreen", "ghost_dcyan", "ghost_grey", "ghost_dyellow", "ghost_dpink", "skeleghost", "ghost_purpleswirl", "ghost_rainbow", "ghost_fire", "ghost_funkypurp", "ghost_pinksherbert", "ghost_blazeit", "ghost_mellow", "ghost_camo", "ghostian2", "ghostking", "catghost"];
/** The rotation_segments ghost/ManualFollow() gives each GLOB.ghost_orbits shape */
const ORBIT_SEGMENTS: Readonly<Record<string, number>> = { circle: 36, triangle: 3, square: 4, pentagon: 5, hexagon: 6 };
/** How far out a ghost goes round something: three quarters of its icon's size, so round the whole of a big one */
function orbitRadius(target: Atom): number {
  const { width, height } = iconSize(target.icon);
  return (width + height) * 0.5 * 0.75;
}
/** rotation_speed: deciseconds a lap */
const ORBIT_LAP_DS = 20;

/** GLOB.ghost_orbits */
export const GHOST_ORBITS = ["circle", "triangle", "square", "pentagon", "hexagon"];
/** GLOB.ghost_forms_with_directions_list / ghost_forms_with_accessories_list */
const FORMS_WITH_DIRECTIONS = ["ghost"];
const FORMS_WITH_ACCESSORIES = ["ghost"];
/** GHOST_MAX_VIEW_RANGE_MEMBER: everyone gets the member range (issue #26) */
export const GHOST_MAX_VIEW_RANGE = 14;

/** brighten_color(): 40% of the way to white, so hair shows up on a pale ghost. A three-digit colour takes each
 *  digit times 16, as the original does, so "fff" is 240 a channel before brightening */
export function brightenColor(hex: string | null | undefined): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return null;
  const s = m[1];
  const raw = s.length === 3 ? [...s].map((c) => parseInt(c, 16) * 16) : [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
  // num2hex() truncates
  const ch = raw.map((v) => Math.min(255, Math.floor(v + (255 - v) * 0.4)));
  return `#${ch.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** GLOB.observer_default_invisibility */
let observerDefaultInvisibility = INVISIBILITY_OBSERVER;

/** GLOB.observer_default_invisibility, read */
export const getObserverDefaultInvisibility = () => observerDefaultInvisibility;

/** set_observer_default_invisibility(): every ghost becomes visible (or invisible again), and new ones follow suit */
export function setObserverDefaultInvisibility(amount: number, message: string | null = null) {
  for (const p of world.players) {
    const G = p.mob;
    if (!(G instanceof Observer)) continue;
    G.setInvisibility(amount);
    if (message) G.toChat(message);
  }
  observerDefaultInvisibility = amount;
}

/** GLOB.poll_ignore_desc: the kinds of ghost role offers a ghost can turn off for the round (Notification preferences) */
export const POLL_IGNORE_DESC: Record<string, string> = {
  sentience_potion: "Sentience potion",
  possessed_blade: "Possessed blade",
  alien_larva: "Xenomorph larva",
  syndicate: "Syndicate",
  holoparasite: "Holoparasite",
  posibrain: "Positronic brain",
  spectral_blade: "Spectral blade",
  construct: "Construct",
  spider: "Spiders",
  ashwalker: "Ashwalker eggs",
  golem: "Golems",
  swarmer: "Swarmer shells",
  drone: "Drone shells",
  fugitive: "Fugitive Hunter",
  defective_clone: "Defective clone",
  slime: "Slime",
  shade: "Shade",
  imaginary_friend: "Imaginary Friend",
  split_personality: "Split Personality",
  contractor_support: "Contractor Support Unit",
};
/** GLOB.poll_ignore: key -> the userkeys ignoring it this round */
export const POLL_IGNORE = new Map<string, Set<string>>(Object.keys(POLL_IGNORE_DESC).map((k) => [k, new Set<string>()]));

/** A ghost notification on the screen (obj/screen/alert/notify_action): click it to jump, orbit or join */
export interface GhostAlert {
  id: string;
  name: string;
  desc: string;
  source: Atom;
  action: "attack" | "jump" | "orbit";
  /** alert_overlay: shown on it in place of the source's own picture */
  overlay?: { icon: string; state: string };
  until: number;
}

export class Observer extends Mob {
  override type = "/mob/dead/observer";
  override isLiterate(): boolean {
    return true;
  }
  /** canZMove(): ghosts go anywhere */
  override canZMove(_direction: number, _target: Turf | null) {
    return true;
  }
  /** ConveyorMove(): nor ghosts */
  override conveyorMove(_movedir: number) {}
  override density = false;
  override stat = Stat.Dead;
  /** The body we left behind (mind.current) */
  body: Mob | null = null;
  gender = "neuter";
  /** can_reenter_corpse */
  canReenter = true;
  /** started_as_observer: came straight from the lobby */
  startedAsObserver = false;
  /** What we're orbiting (following) */
  orbiting: Atom | null = null;
  /** ghost_orbit: the shape we orbit in */
  ghostOrbit = "circle";
  /** Admin ghosts get all access and can interact with stuff */
  adminGhost = false;
  /** fun_verbs: Boo! and Possess! */
  funVerbs = false;
  bootime = 0;
  /** ghostvision: see things only ghosts can see (other ghosts) */
  ghostvision = true;
  dataHudsOn = true;
  healthScan = false;
  gasScan = false;
  /** The mob whose eyes we're looking through (the Observe verb) */
  observeTarget: Mob | null = null;
  /** Hair from the body or the character, brightened */
  hairStyle: string | null = null;
  hairColor: string | null = null;
  facialHairStyle: string | null = null;
  facialHairColor: string | null = null;
  /** ghost_accs: "full", "dir" or "none" */
  ghostAccs: "full" | "dir" | "none" = "full";
  /** Do we turn as we move */
  updatedir = true;
  /** deadchat_name: shown in deadchat, set by Restore Ghost Character */
  deadchatName: string | null = null;
  /** Screen alerts from notify_ghosts */
  ghostAlerts: GhostAlert[] = [];
  tRayView = false;

  override initialize() {
    super.initialize();
    this.setInvisibility(observerDefaultInvisibility);
    this.seeInvisible = SEE_INVISIBLE_OBSERVER;
    this.sight = SEE_MOBS | SEE_OBJS | SEE_TURFS | SEE_SELF;
    this.seeInDark = 100;
    this.lightingAlpha = 128; // LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE
    this.icon = "icons/mob/mob";
    this.iconState = "ghost";
    this.desc = "It's a g-g-g-g-ghooooost!";
    this.layer = 6; // GHOST_LAYER
    // The typetree has data_huds_on = 0 and ghost_accs as a number; Initialize() turns the huds on
    this.dataHudsOn = true;
    this.ghostAccs = "full";
    this.updatedir = true;
    this.grantAllLanguages();
    world.mobs.add(this);
    this.bob();
  }

  /** set_invisibility(): a visible ghost glows faintly */
  setInvisibility(value: number) {
    this.invisibility = value;
    this.lightRange = value ? 0 : 1;
    this.lightPower = value ? 0 : 2;
  }

  override destroy() {
    world.mobs.delete(this);
    this.stopObserving();
    super.destroy();
  }

  override understands() {
    return true; // The dead understand everything
  }

  /** The player's ghost settings, when there's a player */
  prefs() {
    return this.client?.prefs ?? null;
  }

  // ---- appearance (update_icon) ----
  /** update_icon(new_form): the form, which way it faces, and hair if the form takes it */
  updateGhostIcon(newForm?: string) {
    const prefs = this.prefs();
    if (prefs) this.ghostAccs = prefs.ghostAccs ?? "full";
    if (newForm && GHOST_FORMS.includes(newForm)) this.iconState = newForm;
    if (this.ghostAccs !== "none" && FORMS_WITH_DIRECTIONS.includes(this.iconState)) this.updatedir = true;
    else {
      this.updatedir = false;
      this.dir = 2;
    }
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.ghostAccs !== "full" || !FORMS_WITH_ACCESSORIES.includes(this.iconState)) return o;
    const fh = this.facialHairStyle ? facialHairState(this.facialHairStyle) : null;
    if (fh) o.push({ icon: "icons/mob/human_face", state: fh, color: this.facialHairColor ?? undefined, alpha: 200, layer: 1 });
    const h = this.hairStyle ? hairState(this.hairStyle) : null;
    if (h) o.push({ icon: "icons/mob/human_face", state: h, color: this.hairColor ?? undefined, alpha: 200, layer: 1.1 });
    return o;
  }

  /** ghost_others: how this ghost looks to another ghost (their setting, the default sprite, or a white ghost) */
  appearanceFor(viewer: Mob): Appearance {
    const a = this.appearance();
    if (viewer === this || !(viewer instanceof Observer) || !viewer.ghostvision) return a;
    const others = viewer.prefs()?.ghostOthers ?? "their";
    if (others === "their") return a;
    const def = others === "simple" || FORMS_WITH_DIRECTIONS.includes(this.iconState) ? "ghost_nodir" : this.iconState;
    return { ...a, icon: "icons/mob/mob", state: others === "simple" ? "ghost_nodir" : def, dir: 2, overlays: [] };
  }

  /** set_ghost_appearance(): the character's name and hair from the preferences */
  setGhostAppearance(p: Player) {
    const pr = p.prefs;
    if (pr.hairStyle && pr.hairStyle !== "Bald") {
      this.hairStyle = pr.hairStyle;
      this.hairColor = brightenColor(pr.hairColor);
    }
    if (pr.facialHairStyle && pr.facialHairStyle !== "Shaved") {
      this.facialHairStyle = pr.facialHairStyle;
      this.facialHairColor = brightenColor(pr.facialHairColor);
    }
    this.updateGhostIcon();
  }

  // ---- moving ----
  override relayMove(dir: number) {
    const now = world.time;
    this.stopOrbit();
    this.stopObserving();
    const t = this.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx, t.y + dy, t.z);
    if (this.updatedir) this.dir = dir;
    if (dest) {
      this.glideMs = 50;
      this.setLoc(dest, true);
    }
    // Ghosts move every tick the key is held: client/Move() hands them their step before any move_delay
    this.nextStep = now + TICK_LAG;
  }

  // ---- clicking (_onclick/observer.dm) ----
  /** What a plain click does once it reaches attack_ghost()'s fallbacks; set by mobs/ghost_verbs.ts */
  static attackGhostFallback: (user: Observer, A: Atom) => void = () => {};

  /** ClickOn(): the modified clicks, then attack_ghost() */
  override clickOn(A: Atom, params: ClickParams) {
    if (this.checkClickIntercept(params, A)) return;
    if (params.shift && params.button === "middle") return void this.shiftMiddleClickOn(A);
    if (params.shift && params.ctrl) return this.ctrlShiftClickOn(A);
    if (params.button === "middle") return this.middleClickOn(A);
    if (params.shift) return this.shiftClickOn(A);
    if (params.alt) return A.altClickNoInteract(this);
    if (params.ctrl) return this.ctrlClickOn(A);
    if (world.time <= this.nextMove) return;
    if (A.attackGhost(this)) return;
    Observer.attackGhostFallback(this, A);
  }

  /** DblClickOn(): your own corpse (or whatever holds it) takes you back; anything movable is followed, or the turf
   *  jumped to */
  override dblClickOn(A: Atom, params: ClickParams) {
    if (this.checkClickIntercept(params, A)) return;
    const body = this.body;
    if (this.canReenter && body && !body.destroyed && (A === body || A.holds(body))) {
      this.reenterCorpse();
      return;
    }
    if (A instanceof Movable) this.orbit(A);
    else if (A.loc || A.isTurf()) {
      const T = A.getTurf();
      if (!T) return;
      this.stopOrbit();
      this.stopObserving();
      this.forceMove(T);
    }
  }

  /** pointed(): a ghost's point is a deadsay line */
  override pointed(A: Atom): boolean {
    if (!super.pointed(A)) return false;
    this.visibleMessage(`<span class='deadsay'><b>${escapeHtml(this.name)}</b> points to ${escapeHtml(A.name)}.</span>`);
    return true;
  }

  override canMove() {
    return true;
  }

  // ---- talking and hearing ----
  override say(message: string) {
    this.deadsay(message);
  }

  /** Not in the original: an emote a ghost sees, near or with ghost sight, comes with a link to follow whoever did it,
   *  as what it hears does */
  override showMessage(msg: string, type = 0, altMsg = "", altType = 0, chat?: ChatType): void {
    const of = emoteShown.of;
    super.showMessage(of && of !== this ? `${followLink(of)} ${msg}` : msg, type, altMsg, altType, chat);
  }

  /** Hear(): every message a ghost hears comes with a link to follow who said it */
  override hearMessage(html: string, type: ChatType, speaker: Atom | null) {
    const link = speaker && speaker !== this ? `${followLink(speaker)} ` : "";
    super.hearMessage(link + html, type, speaker);
  }

  override examine(user: Mob) {
    const out = [`That's <b>${e(this.name)}</b>. ${e(this.desc ?? "")}`];
    if (!this.invisibility) out.push("It seems extremely obvious.");
    return out;
  }

  // ---- orbiting ----
  /** ManualFollow(): orbit something in our chosen shape (ghost/orbit(): facing south first) */
  orbit(target: Atom) {
    if (target === this) return;
    this.stopObserving();
    this.orbiting = target;
    this.dir = 2;
    const t = target.getTurf();
    if (t) this.forceMove(t);
    this.circleAt(orbitRadius(target));
    this.toChat(`<span class='notice'>Now orbiting ${e(target.name)}.</span>`);
  }

  private orbitSize = 0;
  private circleAt(radius: number) {
    this.orbitSize = radius;
    this.setLoopAnimation(orbitSteps(radius, false, ORBIT_LAP_DS, ORBIT_SEGMENTS[this.ghostOrbit] ?? ORBIT_SEGMENTS.circle));
  }

  /** stop_orbit(): SpinAnimation(0, 0), then the float starts again from the ground */
  stopOrbit() {
    if (!this.orbiting) return;
    this.orbiting = null;
    this.pixelX = 0;
    this.pixelY = 0;
    this.turn = 0;
    this.bob();
  }

  /** animate(src, pixel_y = 2, time = 10, loop = -1): rising two pixels over a second, again and again */
  private bob() {
    this.setLoopAnimation([{ px: 0, py: 2, ms: 1000 }, { px: 0, py: 0, ms: 0 }]);
  }

  /** orbiter_move_react(): every tick, onto the tile of what we orbit. The going round is the client's animation */
  followOrbit() {
    const o = this.orbiting;
    if (!o) return;
    if (o.destroyed) return this.stopOrbit();
    // A singularity that has grown or shrunk is still gone all the way round
    const radius = orbitRadius(o);
    if (radius !== this.orbitSize) this.circleAt(radius);
    const t = o.getTurf();
    if (t && t !== this.loc) {
      this.glideMs = 100;
      this.setLoc(t, true);
    }
  }

  // ---- observing someone (the Observe verb) ----
  observe(target: Mob) {
    this.stopObserving();
    this.stopOrbit();
    this.observeTarget = target;
    this.eye = target;
    this.updateHud();
    this.client?.resetView();
  }
  stopObserving() {
    if (!this.observeTarget) return;
    this.observeTarget = null;
    this.eye = null;
    this.updateHud();
    this.client?.resetView();
  }

  // ---- the body ----
  /** reenter_corpse(): back into whatever the mind now belongs to */
  reenterCorpse() {
    if (!this.client) return false;
    const current = this.mind?.current ?? null;
    if (!current || current.destroyed) {
      this.toChat("<span class='warning'>You have no body.</span>");
      return false;
    }
    if (!this.canReenter) {
      this.toChat("<span class='warning'>You cannot re-enter your body.</span>");
      return false;
    }
    // Someone else's since, connected or not. The @ is an admin's who is only out of it for a while
    if (current.userkey && !current.userkey.startsWith("@")) {
      this.toChat("<span class='warning'>Another consciousness is in your body...It is resisting you.</span>");
      return false;
    }
    this.client.setViewRange(7);
    this.client.setMob(current);
    this.qdel();
    return true;
  }

  /** notify_cloning(): someone's trying to bring your body back */
  notifyCloning(message: string, sound: string | null, source: Atom | null, flashwindow = true) {
    if (flashwindow) this.client?.windowFlash();
    if (message) this.toChat(`<span class='ghostalert'>${message}</span>`);
    if (source) this.addAlert({ id: `cloning_${source.id}`, name: "Revival", desc: message, source, action: "attack", until: world.time + 300 });
    this.toChat(`<span class='ghostalert'><a href='#' data-action='ui' data-ui='ghost' data-act='reenter'>(Click to re-enter)</a></span>`);
    if (sound) this.client?.sendSound({ file: sound, volume: 100 });
  }

  // ---- sight (update_sight) ----
  updateSight() {
    this.seeInvisible = this.ghostvision ? SEE_INVISIBLE_OBSERVER : SEE_INVISIBLE_LIVING;
    this.client?.resetView();
  }
  /** Toggle Darkness: visible, mostly visible, mostly invisible, invisible */
  cycleDarkness() {
    const i = LIGHTING_ALPHAS.indexOf(this.lightingAlpha);
    this.lightingAlpha = LIGHTING_ALPHAS[(i + 1) % LIGHTING_ALPHAS.length];
  }

  // ---- screen alerts ----
  addAlert(a: GhostAlert) {
    this.ghostAlerts = [...this.ghostAlerts.filter((x) => x.id !== a.id), a];
    this.updateHud();
  }
  clickAlert(id: string) {
    const a = this.ghostAlerts.find((x) => x.id === id);
    if (!a || a.source.destroyed) return;
    if (a.action === "attack") a.source.attackGhost(this);
    else if (a.action === "orbit") this.orbit(a.source);
    else {
      const t = a.source.getTurf();
      if (t) this.forceMove(t);
    }
  }

  override hudData(): HudPacket {
    // Observing someone shows their hud instead of ours
    const watched = this.observeTarget;
    if (watched && !watched.destroyed) return { ...watched.hudData(), ghostButtons: false };
    const now = world.time;
    if (this.ghostAlerts.some((a) => a.until < now || a.source.destroyed)) this.ghostAlerts = this.ghostAlerts.filter((a) => a.until >= now && !a.source.destroyed);
    return {
      kind: "ghost",
      ghostButtons: this.prefs()?.ghostHud !== false,
      alerts: this.ghostAlerts.map((a) => ({ id: a.id, icon: "icons/mob/screen_midnight", state: "template", name: a.name, desc: a.desc, overlay: a.overlay ?? { icon: a.source.icon, state: a.source.iconState } })),
    };
  }

  override hasUnlimitedAccess() {
    return isAdminGhost(this);
  }

  override possessedBy(player: Player) {
    // Login(): the player's ghost form, orbit shape and accessories
    this.ghostOrbit = player.prefs.ghostOrbit ?? "circle";
    this.updateGhostIcon(player.prefs.ghostForm);
    if (player.checkRights(R_ADMIN) && this.adminGhost) this.toChat("<span class='notice'>You are an admin ghost.</span>");
  }
}

registerType("/mob/dead", Observer);

/** IsAdminGhost(): a ghost whose admin has Admin AI Interact on, or the camera of an admin's web panel */
export function isAdminGhost(user: Mob | null | undefined): boolean {
  if (!user || !user.client) return false;
  if (!user.isType("/mob/dead/observer")) return false;
  if (!user.client.checkRights(R_ADMIN)) return false;
  return user.client.aiInteract;
}
registerType("/mob/dead/observer", Observer);

/** grab_ghost(): the body's ghost back into it, if it may re-enter (or is made to) */
export function grabGhost(M: Mob, force = false): void {
  if (M.client) return;
  const ghost = [...world.players].find((p) => p.mob instanceof Observer && p.mob.body === M && (force || p.mob.canReenter));
  ghost?.setMob(M);
}

/** FOLLOW_LINK(): the (F) in front of everything a ghost hears */
export function followLink(target: Atom) {
  return `<a href='#' data-action='ui' data-ui='ghost' data-act='follow' data-id='${target.id}'>(F)</a>`;
}

/** Where a ghost with nowhere better to be goes: the arrivals shuttle, or the middle of the station */
function ghostLanding(): Turf | null {
  const arrivals = [...world.areas.values()].find((a) => a.type === "/area/shuttle/arrival" && a.turfs.length);
  if (arrivals) return arrivals.turfs[Math.floor(Math.random() * arrivals.turfs.length)];
  const lvl = world.level(world.stationZ);
  return lvl ? world.turfAt(lvl.width >> 1, lvl.height >> 1, lvl.z) : null;
}

/** ghostize(): turn a mob into a ghost, leaving the body behind */
export function ghostize(mob: Mob, canReenter: boolean): Mob | null {
  const p = mob.client;
  if (!p) return null;
  const t = mob.getTurf() ?? ghostLanding();
  const ghost = world.spawn<Observer>("/mob/dead/observer", t);
  ghost.gender = (mob as Mob & { gender?: string }).gender ?? "neuter";
  // The mind's name, or the body's real name
  ghost.name = mob.mind?.name || mob.realName || mob.name || p.key;
  ghost.realName = ghost.name;
  ghost.body = mob instanceof Observer ? null : mob;
  ghost.canReenter = canReenter;
  ghost.userkey = p.userkey;
  // The ghost carries its body's mind so it can re-enter, but the mind stays in the body
  ghost.mind = mob.mind;
  // A body with hair leaves a ghost with hair
  const h = mob as Mob & { hairStyle?: string; hairColor?: string; facialHairStyle?: string; facialHairColor?: string; species?: { has(t: SpeciesTrait): boolean } };
  if (h.species?.has(SpeciesTrait.Hair)) {
    ghost.hairStyle = h.hairStyle ?? null;
    ghost.hairColor = brightenColor(h.hairColor);
  }
  if (h.species?.has(SpeciesTrait.Facehair)) {
    ghost.facialHairStyle = h.facialHairStyle ?? null;
    ghost.facialHairColor = brightenColor(h.facialHairColor);
  }
  p.setMob(ghost);
  if (mob instanceof Observer) mob.qdel();
  world.events.emit("ghostCreated", ghost);
  return ghost;
}

/** new_player/make_me_an_observer(): straight from the lobby to the observer start, as your character's ghost */
export function makeObserver(p: Player): Observer {
  const start = [...world.atoms.values()].find((a) => a.isType("/obj/effect/landmark/observer_start"));
  const ghost = world.spawn<Observer>("/mob/dead/observer", start?.getTurf() ?? ghostLanding());
  ghost.startedAsObserver = true;
  ghost.canReenter = false;
  ghost.gender = p.prefs.gender;
  ghost.name = ghost.realName = p.prefs.realName || p.key;
  ghost.userkey = p.userkey;
  ghost.setGhostAppearance(p);
  p.setMob(ghost);
  world.events.emit("ghostCreated", ghost);
  return ghost;
}

/**
 * notify_ghosts(): tell every ghost about something, with a link (to join, usually), an Orbit link for orbit
 * notifications, and a screen alert that jumps to, orbits or clicks the source
 */
/** notify_ghost_cloning(): tell the body's ghost to come back */
export function notifyGhostCloning(M: Mob, message: string, sound: string | null = "sound/effects/genetics", source: Atom | null = null, flashwindow = true) {
  ghostOf(M)?.notifyCloning(message, sound, source, flashwindow);
}

export function notifyGhosts(message: string, opts: { sound?: string; volume?: number; enterLink?: string; source?: Atom | null; action?: "attack" | "jump" | "orbit"; header?: string; overlay?: GhostAlert["overlay"]; ignoreKey?: string; flashwindow?: boolean } = {}) {
  const action = opts.action ?? "jump";
  for (const p of world.players) {
    const g = p.mob;
    if (!(g instanceof Observer)) continue;
    if (opts.ignoreKey && POLL_IGNORE.get(opts.ignoreKey)?.has(p.userkey)) continue;
    const orbit = opts.source && action === "orbit" ? ` <a href='#' data-action='ui' data-ui='ghost' data-act='follow' data-id='${opts.source.id}'>(Orbit)</a>` : "";
    g.toChat(`<span class='ghostalert'>${message}${opts.enterLink ? ` ${opts.enterLink}` : ""}${orbit}</span>`);
    if (opts.sound) p.sendSound({ file: opts.sound, volume: opts.volume ?? 100 });
    if (opts.flashwindow ?? true) p.windowFlash();
    if (opts.source) g.addAlert({ id: `notify_${opts.source.id}`, name: opts.header ?? opts.source.name, desc: message.replace(/<[^>]+>/g, ""), source: opts.source, action, overlay: opts.overlay, until: world.time + 300 });
  }
}

/**
 * Moves the mind behind one mob into another (mind.transfer_to() with the key forced along). Whoever is connected,
 * or ghosted out of the old body, ends up in the new one. Returns false if the old mob had no mind.
 */
export function transferMind(from: Mob, to: Mob): boolean {
  const mind = from.mind;
  if (!mind) return false;
  mind.transferTo(to, true);
  return true;
}

// A ghost re-enters wherever its mind went
world.events.on("mindTransferred", (from: Mob, to: Mob) => {
  for (const g of world.mobs) if (g instanceof Observer && g.body === from) g.body = to;
});

/** get_ghost(): the ghost that can return to this mob, if one exists */
export function ghostOf(m: Mob, evenIfTheyCantReenter = false): Observer | null {
  for (const g of world.mobs) if (g instanceof Observer && g.body === m && (evenIfTheyCantReenter || g.canReenter)) return g;
  return null;
}
