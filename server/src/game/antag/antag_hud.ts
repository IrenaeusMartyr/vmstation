// antagonists/_common/antag_hud.dm and the antag entries of datums/hud.dm: the ANTAG_HUD icon over each antagonist's
// body. A HUD's atoms are the bodies wearing its icon; its users are the mobs shown every atom's icon. Members of the
// plain HUDs see each other; the hidden HUDs show nobody but an admin with the combo HUD.
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import { Datum } from "../../engine/datum";
import type { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import type { Mind } from "../mind";

/** ADD_HUD_TO_COOLDOWN: how long, in milliseconds, before a HUD can be shown to the same mob again */
const ADD_HUD_TO_COOLDOWN = 2000;

/** /datum/atom_hud/antag */
export class AntagHud extends Datum {
  override type = "/datum/atom_hud/antag";
  /** hudatoms: the bodies wearing this HUD's icon */
  private readonly hudatoms = new Set<Mob>();
  /** hudusers: each mob shown the icons, counted once for every add_hud_to */
  private readonly hudusers = new Map<Mob, number>();
  private readonly nextTimeAllowed = new Map<Mob, number>();
  /** Users still waiting out the cooldown before the icons appear */
  private readonly queuedToSee = new Set<Mob>();

  /**
   * @param selfVisible whether members are shown the HUD (/datum/atom_hud/antag/hidden turns it off)
   * @param teamHud whether this is a team's own HUD (/datum/atom_hud/antag/team), kept apart from the global one
   */
  constructor(
    public selfVisible = true,
    readonly teamHud = false,
  ) {
    super();
  }

  /** join_hud(): the body wears this HUD's icon and, unless hidden, sees the others' */
  joinHud(M: Mob | null): void {
    // A mindless or missing mob runtimes here in the original, before anything changes
    const mind = M?.mind;
    if (!M || !mind) return;
    const mindHud = this.teamHud ? mind.teamAntagHud : mind.antagHud;
    mindHud?.leaveHud(M);
    this.addToHud(M);
    if (this.selfVisible) this.addHudTo(M);
    if (this.teamHud) mind.teamAntagHud = this;
    else mind.antagHud = this;
  }

  /** leave_hud() */
  leaveHud(M: Mob | null): void {
    if (!M) return;
    this.removeFromHud(M);
    this.removeHudFrom(M);
    if (!M.mind) return;
    if (this.teamHud) M.mind.teamAntagHud = null;
    else M.mind.antagHud = null;
  }

  /** add_hud_to(): the icons appear unless the mob was shown them within the cooldown, then they wait it out */
  addHudTo(M: Mob): void {
    const count = this.hudusers.get(M);
    if (count) {
      this.hudusers.set(M, count + 1);
      return;
    }
    this.hudusers.set(M, 1);
    const next = this.nextTimeAllowed.get(M) ?? 0;
    if (next > world.time) {
      if (this.queuedToSee.has(M)) return;
      this.addTimer(() => this.showHudImagesAfterCooldown(M), next - world.time);
      this.queuedToSee.add(M);
    } else this.nextTimeAllowed.set(M, world.time + ADD_HUD_TO_COOLDOWN);
  }

  /** show_hud_images_after_cooldown() */
  private showHudImagesAfterCooldown(M: Mob): void {
    if (!this.queuedToSee.delete(M)) return;
    this.nextTimeAllowed.set(M, world.time + ADD_HUD_TO_COOLDOWN);
  }

  /** remove_hud_from(): one less reason to see the icons; the last one takes them away */
  removeHudFrom(M: Mob): void {
    const count = this.hudusers.get(M);
    if (!count) return;
    if (count > 1) {
      this.hudusers.set(M, count - 1);
      return;
    }
    this.hudusers.delete(M);
    this.queuedToSee.delete(M);
  }

  private addToHud(A: Mob): void {
    this.hudatoms.add(A);
  }

  private removeFromHud(A: Mob): void {
    this.hudatoms.delete(A);
  }

  /** hudusers[M] */
  isUser(M: Mob): boolean {
    return this.hudusers.has(M);
  }

  /** Whether the viewer's client.images hold the target's icon from this HUD */
  shows(viewer: Mob, target: Mob): boolean {
    return this.hudatoms.has(target) && this.hudusers.has(viewer) && !this.queuedToSee.has(viewer);
  }

  override destroy(): void {
    const i = allAntagHuds.indexOf(this);
    if (i >= 0) allAntagHuds.splice(i, 1);
    super.destroy();
  }
}

/** The antagonist entries of GLOB.huds */
export enum AntagHudKind {
  Cult,
  Rev,
  Ops,
  Wiz,
  Shadow,
  Traitor,
  Ninja,
  Changeling,
  Abductor,
  Devil,
  Sintouched,
  Soulless,
  Clockwork,
  Brother,
  Obsessed,
  Fugitive,
}

const HIDDEN = new Set([
  AntagHudKind.Traitor,
  AntagHudKind.Ninja,
  AntagHudKind.Changeling,
  AntagHudKind.Abductor,
  AntagHudKind.Sintouched,
  AntagHudKind.Soulless,
  AntagHudKind.Brother,
  AntagHudKind.Obsessed,
]);

const globalHuds = new Map<AntagHudKind, AntagHud>();
/** Every antag HUD in GLOB.huds: the global ones, then the teams' own as they are made */
export const allAntagHuds: AntagHud[] = [];
for (const kind of Object.values(AntagHudKind)) {
  if (typeof kind !== "number") continue;
  const hud = new AntagHud(!HIDDEN.has(kind));
  globalHuds.set(kind, hud);
  allAntagHuds.push(hud);
}

/** GLOB.huds[ANTAG_HUD_*] */
export function antagHud(kind: AntagHudKind): AntagHud {
  return globalHuds.get(kind)!;
}

/** hud_list[ANTAG_HUD]'s icon_state on each body; one image, so the global and team HUDs share it */
const holderStates = new WeakMap<Mob, string | null>();

/** set_antag_hud(): the body's antag icon, remembered on its mind for the next body */
export function setAntagHud(M: Mob | null, newIconState: string | null, teamHud = false): void {
  if (!M) return;
  holderStates.set(M, newIconState);
  // A mindless mob given an icon runtimes here in the original, after the icon is set
  if (!M.mind) return;
  if (teamHud) M.mind.teamAntagHudIconState = newIconState;
  else M.mind.antagHudIconState = newIconState;
}

/** update_<role>_icons_added(): the global HUD of that kind with this icon */
export function joinAntagHud(kind: AntagHudKind, M: Mob | null, iconState: string | null): void {
  antagHud(kind).joinHud(M);
  setAntagHud(M, iconState);
}

/** update_<role>_icons_removed() */
export function leaveAntagHud(kind: AntagHudKind, M: Mob | null): void {
  antagHud(kind).leaveHud(M);
  setAntagHud(M, null);
}

/** leave_all_antag_huds() */
function leaveAllAntagHuds(mind: Mind): void {
  const current = mind.current;
  if (!current) return;
  for (const hud of [...allAntagHuds]) if (hud.isUser(current)) hud.leaveHud(current);
}

/**
 * transfer_antag_huds(), from transfer_to() once `current` is the new body: the new body joins the mind's HUDs. Both
 * icon states go on the body's one image, the team's last, so a mind without a team HUD leaves the new body blank.
 * The old body stays where it was unless its datum moved it.
 */
export function transferAntagHuds(mind: Mind, globalNewHud: AntagHud | null, teamNewHud: AntagHud | null): void {
  leaveAllAntagHuds(mind);
  setAntagHud(mind.current, mind.antagHudIconState);
  setAntagHud(mind.current, mind.teamAntagHudIconState, true);
  globalNewHud?.joinHud(mind.current);
  teamNewHud?.joinHud(mind.current);
}

/** has_antag_hud(): an admin's combo HUD is judged by the traitor HUD */
export function hasAntagHud(M: Mob): boolean {
  return antagHud(AntagHudKind.Traitor).isUser(M);
}

/** The target's antag icon as the viewer's client.images draw it, over the body */
export function antagHudOverlay(viewer: Mob, target: Atom): Overlay | null {
  if (!(target as Partial<Mob>).isMob?.()) return null;
  const M = target as Mob;
  const state = holderStates.get(M);
  if (!state || !allAntagHuds.some((hud) => hud.shows(viewer, M))) return null;
  return { icon: "icons/mob/hud", state, layer: 40.5 };
}
