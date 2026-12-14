// An item's actions_types (game/objects/items.dm, datums/action.dm): the action datums an item makes for itself, granted
// to whoever equips it (item_action_slot_check() permitting) and removed when it's dropped. Each button is drawn as
// the item unless its action has an icon of its own, and clicking it is the item's ui_action_click(), attack_self()
// by default. Classes that grant their own buttons (flashlights, tanks, hardsuits...) keep them: an item whose class
// granted a button while it was being picked up or equipped gets none of these.
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import { resolvedVars } from "../engine/typetree";
import { dmiPath } from "../engine/iconpaths";
import { Action, ActionCheck } from "./action";
import { isServant } from "./antag/clockcult";

/** SLOT_IN_BACKPACK and SLOT_LEGCUFFED aren't true slots: no buttons there */
const NOT_TRUE_SLOTS = new Set(["in_backpack", "legcuffed"]);

/** The item_action_slot_check() overrides: these give their buttons only from the one slot (subtypes first) */
const ONLY_FROM_SLOT: [string, string | null][] = [
  ["/obj/item/clothing/glasses/judicial_visor", "glasses"],
  ["/obj/item/clothing/glasses/science", "glasses"],
  ["/obj/item/clothing/glasses/prism_glasses", "glasses"],
  ["/obj/item/clothing/suit/armor/abductor/vest", "wear_suit"],
  ["/obj/item/flightpack", "back"],
  ["/obj/item/clothing/shoes/flightshoes", "shoes"],
  ["/obj/item/clothing/neck/necklace/memento_mori", "neck"],
  ["/obj/item/clothing/head/helmet/space/hardsuit", "head"],
  ["/obj/item/clothing/suit/space/hardsuit", "wear_suit"],
  ["/obj/item/clothing/suit/hooded", "wear_suit"],
  ["/obj/item/defibrillator/compact", "belt"],
  ["/obj/item/defibrillator", "back"],
  ["/obj/item/shadowcloak", "belt"],
  ["/obj/item/watertank", "back"],
  ["/obj/item/reagent_containers/chemtank", "back"],
  ["/obj/item/chrono_eraser", "back"],
  // organs grant theirs on insertion, never from a slot
  ["/obj/item/organ", null],
];

/** item_action_slot_check() */
function itemActionSlotCheck(I: Item, slot: string): boolean {
  if (NOT_TRUE_SLOTS.has(slot)) return false;
  const only = ONLY_FROM_SLOT.find(([path]) => I.isType(path));
  return !only || only[1] === slot;
}

/** The item a datum action's ui_action_click() goes to */
interface ActionTarget extends Item {
  uiActionClick?(user: Mob, action: Action): void;
}

/** /datum/action/item_action made from an actions_types path */
class TypedItemAction extends Action {
  override checkFlags: number = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Lying | ActionCheck.Conscious;
  /** An icon of its own (button_icon_state set), rather than the item's appearance */
  private readonly ownIcon: boolean;

  constructor(
    readonly actionType: string,
    readonly target: ActionTarget,
  ) {
    super();
    const v = resolvedVars(actionType);
    if (typeof v.checkFlags === "number") this.checkFlags = v.checkFlags;
    if (typeof v.desc === "string") this.desc = v.desc;
    if (typeof v.buttontooltipstyle === "string") this.buttontooltipstyle = v.buttontooltipstyle;
    if (typeof v.backgroundIconState === "string" && v.backgroundIconState.startsWith("bg_")) this.backgroundIconState = v.backgroundIconState;
    this.ownIcon = typeof v.buttonIconState === "string" && !!v.buttonIconState;
    if (this.ownIcon) {
      this.iconIcon = dmiPath(String(v.iconIcon));
      this.buttonIconState = String(v.buttonIconState);
    }
    this.name = this.actionName(String(v.name ?? "Generic Action"));
    this.syncIcon();
  }

  /** New(): toggle, adjust and the organ actions name themselves after the item */
  private actionName(name: string): string {
    if (this.isAction("/datum/action/item_action/toggle") || this.isAction("/datum/action/item_action/organ_action/toggle")) return `Toggle ${this.target.name}`;
    if (this.isAction("/datum/action/item_action/adjust")) return `Adjust ${this.target.name}`;
    if (this.isAction("/datum/action/item_action/organ_action/use")) return `Use ${this.target.name}`;
    return name;
  }

  private isAction(path: string): boolean {
    return this.actionType === path || this.actionType.startsWith(`${path}/`);
  }

  /** ApplyIcon(): drawn as the item as it looks now */
  syncIcon() {
    if (this.ownIcon) return;
    this.iconIcon = this.target.icon;
    this.buttonIconState = this.target.iconState;
  }

  override isAvailable(): boolean {
    // /datum/action/item_action/clock: servants only, and the judicial visor not while it recharges
    if (this.isAction("/datum/action/item_action/clock")) {
      if (!isServant(this.owner)) return false;
      if ((this.target as Item & { recharging?: boolean }).recharging) return false;
    }
    return super.isAvailable();
  }

  override trigger(): boolean {
    if (!super.trigger() || !this.owner) return false;
    const user = this.owner;
    if (this.actionType === "/datum/action/item_action/toggle_welding_screen") {
      (this.target as Item & { toggleWeldingScreen?(u: Mob): void }).toggleWeldingScreen?.(user);
    } else if (this.actionType === "/datum/action/item_action/toggle_research_scanner") {
      this.researchScannerActive = !this.researchScannerActive;
      user.researchScanner += this.researchScannerActive ? 1 : -1;
      user.toChat(`<span class='notice'>${this.target.name} research scanner has been ${this.researchScannerActive ? "activated" : "deactivated"}.</span>`);
    } else if (this.target.uiActionClick) this.target.uiActionClick(user, this);
    else this.target.attackSelf(user);
    this.syncIcon();
    this.updateButtonIcon();
    return true;
  }

  /** toggle_research_scanner's active */
  private researchScannerActive = false;

  override remove(M: Mob | null): void {
    // toggle_research_scanner/Remove(): the scanner goes off with the button
    if (this.owner && this.researchScannerActive) {
      this.owner.researchScanner--;
      this.researchScannerActive = false;
    }
    super.remove(M);
  }
}

/** I.actions, made from actions_types the first time it's equipped */
const itemActions = new WeakMap<Item, TypedItemAction[]>();

function actionsOfItem(I: Item): TypedItemAction[] {
  let list = itemActions.get(I);
  if (!list) {
    const types = resolvedVars(I.type).actionsTypes;
    list = Array.isArray(types) ? types.map((t) => String((t as { $type?: string }).$type ?? t)).filter((t) => t.startsWith("/datum/action/item_action")).map((t) => new TypedItemAction(t, I)) : [];
    itemActions.set(I, list);
  }
  return list;
}

// equipped(): each action granted if item_action_slot_check() allows
world.events.on("itemEquipped", (I: Item, user: Mob, slot: string) => {
  if (!(I instanceof Item) || !Array.isArray(resolvedVars(I.type).actionsTypes)) return;
  // Its class gave it buttons of its own
  if (user.actions.some((a) => a.sourceItem === I)) return;
  if (!itemActionSlotCheck(I, slot)) return;
  for (const A of actionsOfItem(I)) {
    A.syncIcon();
    A.grant(user);
  }
});

// dropped(): each action removed
world.events.on("itemUnequipped", (I: Item, user: Mob) => {
  for (const A of itemActions.get(I) ?? []) A.remove(user);
});
