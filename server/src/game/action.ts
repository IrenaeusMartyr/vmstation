// datums/action.dm: an action button granted to a mob. Grant() puts the button on the owner's HUD, Remove() takes it
// away, and clicking it runs Trigger() when IsAvailable() allows.
import { Datum } from "../engine/datum";
import { world } from "../engine/world";
import type { Mob, MobAction } from "../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Stat } from "../engine/mob";
import { Living } from "./mobs/living";
import { PROCESS_KILL } from "../controllers/master";
import { SSfastprocess } from "../controllers/subsystems";

/** AB_CHECK_*: what keeps the owner from using an action */
export enum ActionCheck {
  None = 0,
  Restrained = 1,
  Stun = 2,
  Lying = 4,
  Conscious = 8,
}

/** The check_flags half of IsAvailable() */
export function actionChecksPass(owner: Mob | null, checkFlags: number): boolean {
  if (!owner) return false;
  if (checkFlags & ActionCheck.Restrained && owner.restrained()) return false;
  if (checkFlags & ActionCheck.Stun && owner instanceof Living) {
    const now = world.time;
    if (owner.isParalyzed() || owner.stunnedUntil > now) return false;
  }
  if (checkFlags & ActionCheck.Lying && owner instanceof Living && owner.lying) return false;
  if (checkFlags & ActionCheck.Conscious && owner.stat !== Stat.Conscious) return false;
  return true;
}

let nextButtonId = 1;
/** The action datum behind each HUD button */
const actionOfButton = new WeakMap<MobAction, Action>();

/** mob.actions: the action datums on a mob's HUD */
export function actionsOf(M: Mob): Action[] {
  return M.actions.map((b) => actionOfButton.get(b)).filter((A): A is Action => !!A);
}

/** /datum/action */
export abstract class Action extends Datum {
  name = "Generic Action";
  desc: string | null = null;
  checkFlags: number = ActionCheck.None;
  backgroundIconState = "bg_default";
  /** icon_icon: the file of the action's own icon */
  iconIcon = "icons/mob/actions";
  buttonIconState = "default";
  owner: Mob | null = null;
  /** button.maptext: text over the button, such as the seconds left on a cooldown */
  protected maptext = "";
  protected readonly button: MobAction;

  constructor() {
    super();
    this.button = {
      id: `action_${nextButtonId++}`,
      name: "",
      icon: "",
      state: "",
      isAvailable: () => this.buttonAvailable(),
      use: () => void this.trigger(),
      cooldown: () => this.cooldownLeft(),
    };
    actionOfButton.set(this.button, this);
  }

  /** Grant(): on the mob's HUD, taken from any other owner first */
  grant(M: Mob | null): void {
    if (!M) {
      this.remove(this.owner);
      return;
    }
    if (this.owner) {
      if (this.owner === M) return;
      this.remove(this.owner);
    }
    this.owner = M;
    this.syncButton();
    M.addAction(this.button);
  }

  /** Remove(): off the mob's HUD, and the action has no owner, whoever the mob was */
  remove(M: Mob | null): void {
    M?.removeAction(this.button.id);
    this.owner = null;
  }

  /** IsAvailable() */
  isAvailable(): boolean {
    return actionChecksPass(this.owner, this.checkFlags);
  }

  /** The button's unavailable tint: IsAvailable() without any message it gives the owner */
  protected buttonAvailable(): boolean {
    return this.isAvailable();
  }

  /** Trigger() */
  trigger(): boolean {
    return this.isAvailable();
  }

  /** A recharge under way, for the button: the deciseconds of it left and in all */
  cooldownLeft(): { left: number; total: number } | null {
    return null;
  }

  /** UpdateButtonIcon() */
  updateButtonIcon(): void {
    this.syncButton();
    this.owner?.updateHud();
  }

  override destroy(): void {
    if (this.owner) this.remove(this.owner);
    super.destroy();
  }

  /** Brings the action's own look up to date before the button is drawn */
  protected refreshLook(): void {}

  private syncButton(): void {
    this.refreshLook();
    const b = this.button;
    b.name = this.name;
    b.desc = this.desc ?? undefined;
    b.icon = this.iconIcon;
    b.state = this.buttonIconState;
    b.bg = this.backgroundIconState;
    b.maptext = this.maptext || undefined;
  }
}

/** /datum/action/innate: Activate() and Deactivate() by turns */
export abstract class InnateAction extends Action {
  active = false;

  override trigger(): boolean {
    if (!super.trigger()) return false;
    if (!this.active) this.activate();
    else this.deactivate();
    return true;
  }

  activate(): void {}

  deactivate(): void {}
}

/** /datum/action/cooldown: available again cooldown_time after StartCooldown(), whatever its check_flags say */
export abstract class CooldownAction extends Action {
  override checkFlags: number = ActionCheck.None;
  cooldownTime = 0;
  nextUseTime = 0;

  override isAvailable(): boolean {
    return this.nextUseTime <= world.time;
  }

  override cooldownLeft() {
    const left = this.nextUseTime - world.time;
    return left > 0 && this.cooldownTime > 0 ? { left, total: this.cooldownTime } : null;
  }

  /** StartCooldown(): the button counts down the seconds left, in tenths, on the fast subsystem */
  startCooldown() {
    this.nextUseTime = world.time + this.cooldownTime;
    this.maptext = cooldownText(this.cooldownTime);
    this.updateButtonIcon();
    SSfastprocess.processing.add(this);
  }

  process(): unknown {
    if (!this.owner) {
      this.maptext = "";
      return PROCESS_KILL;
    }
    const timeleft = Math.max(this.nextUseTime - world.time, 0);
    if (timeleft === 0) {
      this.maptext = "";
      this.updateButtonIcon();
      return PROCESS_KILL;
    }
    this.maptext = cooldownText(timeleft);
    this.updateButtonIcon();
    return undefined;
  }

  /** Grant(): a cooldown still running carries on counting on the new owner's button */
  override grant(M: Mob | null): void {
    super.grant(M);
    if (this.owner) {
      this.updateButtonIcon();
      if (this.nextUseTime > world.time) SSfastprocess.processing.add(this);
    }
  }
}

/** "<b>[round(time/10, 0.1)]</b>": the seconds left, to a tenth */
function cooldownText(ds: number) {
  return `<b>${Math.round(ds) / 10}</b>`;
}

/** The item an item action belongs to: its sprite is the button, and clicking it is ui_action_click() */
export interface ActionItem {
  icon: string;
  iconState: string;
  color?: Overlay["color"] | null;
  overlays?: Overlay[];
  uiActionClick(user: Mob, action: ItemAction): void;
}

/** /datum/action/item_action: a button for an item, drawn as the item */
export class ItemAction extends Action {
  override checkFlags: number = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Lying | ActionCheck.Conscious;

  /** The item's sprite as the button last drew it; an action given an icon of its own no longer matches it */
  private drawn: { icon: string; state: string };

  constructor(readonly target: ActionItem) {
    super();
    this.iconIcon = target.icon;
    this.buttonIconState = target.iconState;
    this.drawn = { icon: target.icon, state: target.iconState };
    this.button.look = () => {
      if (this.iconIcon !== this.drawn.icon || this.buttonIconState !== this.drawn.state) return null;
      const T = this.target;
      return { color: T.color ?? undefined, overlays: T.overlays?.length ? T.overlays : undefined };
    };
  }

  /** ApplyIcon(): the button is the item as it looks now, so goggles switched to another mode show it */
  protected override refreshLook(): void {
    if (this.iconIcon !== this.drawn.icon || this.buttonIconState !== this.drawn.state) return;
    this.iconIcon = this.target.icon;
    this.buttonIconState = this.target.iconState;
    this.drawn = { icon: this.iconIcon, state: this.buttonIconState };
  }

  override trigger(): boolean {
    if (!super.trigger()) return false;
    if (this.owner) this.target.uiActionClick(this.owner, this);
    return true;
  }
}
