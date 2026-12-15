// Radial menus (_onclick/hud/radial.dm): choices laid out in a ring of slices around an atom, eight to a page with a
// Next Page slice when there are more, a close button in the middle; show_radial_menu() waits for the pick
import { S2C, type Overlay, type RadialPacket } from "@vmstation/shared";
import { world } from "../engine/world";
import { inRange, type Mob } from "../engine/mob";
import type { Atom } from "../engine/atom";
import { registerUI } from "./ui";

const NEXT_PAGE_ID = "__next__";
/** DEFAULT_CHECK_DELAY: deciseconds between custom checks */
const DEFAULT_CHECK_DELAY = 20;

/** One choice: what show_radial_menu() returns for it, the slice's name, and its icon */
export interface RadialChoice {
  key: string;
  /** The element's name; the key when not given (a text choice) */
  name?: string;
  image?: Overlay[] | null;
}

export interface RadialOptions {
  uniqueid?: string;
  radius?: number;
  /** custom_check: checked every DEFAULT_CHECK_DELAY; false closes the menu */
  customCheck?: () => boolean;
  requireNear?: boolean;
  tooltips?: boolean;
}

/** An atom's appearance as a choice's icon */
export function radialImageOf(A: Atom): Overlay[] {
  return [{ icon: A.icon, state: A.iconState, dir: A.dir, color: A.color ?? undefined }, ...A.buildOverlays()];
}

/** image(icon, icon_state) as a choice's icon */
export const radialImage = (icon: string, state: string): Overlay[] => [{ icon, state }];

/** /datum/radial_menu */
class RadialMenu {
  private static nextId = 1;
  readonly id = RadialMenu.nextId++;
  /** choice id -> the choice */
  private readonly choices = new Map<string, RadialChoice>();
  private pageData: string[][] = [];
  private currentPage = 0;
  radius = 32;
  private readonly startingAngle = 0;
  private readonly endingAngle = 360;
  private readonly minAngle = 45;
  private readonly pyShift = 0;
  selected: string | null = null;
  finished = false;
  private nextCheck = 0;

  constructor(
    readonly user: Mob,
    public anchor: Atom,
    private readonly tooltips: boolean,
    readonly customCheck: (() => boolean) | null,
  ) {}

  /** check_screen_border(): an anchor on the HUD (held, worn) makes the menu open around its user */
  checkScreenBorder() {
    if (this.anchor.loc === this.user && this.anchor !== this.user) this.anchor = this.user;
  }

  /** set_choices(), then setup_menu() */
  setChoices(choices: RadialChoice[]) {
    this.choices.clear();
    for (const c of choices) this.choices.set(`c_${this.choices.size}`, c);
    const zone = this.endingAngle > this.startingAngle ? this.endingAngle - this.startingAngle : 360 - this.startingAngle + this.endingAngle;
    const maxElements = Math.floor(zone / this.minAngle);
    const paged = maxElements < this.choices.size;
    const left = [...this.choices.keys()];
    let current: string[] = [];
    this.pageData = [];
    while (left.length) {
      if (current.length === maxElements) {
        this.pageData.push(current);
        current = [];
      }
      if (paged && current.length === maxElements - 1) {
        current.push(NEXT_PAGE_ID);
        continue;
      }
      current.push(left.shift()!);
    }
    if (paged && current.length < maxElements) current.push(NEXT_PAGE_ID);
    this.pageData.push(current);
    this.currentPage = 0;
  }

  /** update_screen_objects(): where each slice of the page sits */
  packet(anim: boolean): RadialPacket {
    const zone = this.endingAngle > this.startingAngle ? this.endingAngle - this.startingAngle : 360 - this.startingAngle + this.endingAngle;
    const page = this.pageData[this.currentPage] ?? [];
    const anglePer = Math.floor(zone / page.length);
    const elements = page.map((id, i) => {
      const angle = (((this.startingAngle + i * anglePer) % 360) + 360) % 360;
      const rad = (angle * Math.PI) / 180;
      const py = Math.round(Math.cos(rad) * this.radius) + this.pyShift;
      const px = Math.round(Math.sin(rad) * this.radius);
      if (id === NEXT_PAGE_ID) return { id, name: "Next Page", px, py, image: null, next: true };
      const c = this.choices.get(id)!;
      return { id, name: c.name ?? c.key, px, py, image: c.image ?? null };
    });
    return { id: this.id, anchor: this.anchor.id, elements, tooltips: this.tooltips, anim };
  }

  show(anim: boolean) {
    this.user.client?.send(S2C.radial, this.packet(anim));
  }

  hide() {
    this.user.client?.send(S2C.radial, { id: this.id, close: true });
  }

  /** next_page() */
  nextPage() {
    if (this.pageData.length <= 1) return;
    this.currentPage = (this.currentPage + 1) % this.pageData.length;
    this.show(false);
  }

  /** element_chosen() */
  choose(id: string) {
    if (id === NEXT_PAGE_ID) return this.nextPage();
    const c = this.choices.get(id);
    if (c) this.elementChosen(c.key);
  }
  protected elementChosen(key: string) {
    this.selected = key;
  }
  /** The centre button */
  closeButton() {
    this.finished = true;
  }

  /** The custom check, every DEFAULT_CHECK_DELAY */
  checksOut(): boolean {
    if (!this.customCheck || this.nextCheck >= world.time) return true;
    if (!this.customCheck()) return false;
    this.nextCheck = world.time + DEFAULT_CHECK_DELAY;
    return true;
  }
}

/** GLOB.radial_menus */
const radialMenus = new Map<string, RadialMenu>();
const byId = new Map<number, RadialMenu>();

/** show_radial_menu(): the key of the choice picked, or null if the menu closed */
export async function showRadialMenu(user: Mob, anchor: Atom, choices: RadialChoice[], opts: RadialOptions = {}): Promise<string | null> {
  if (!choices.length) return null;
  const uniqueid = opts.uniqueid ?? `defmenu_${user.id}_${anchor.id}`;
  if (radialMenus.has(uniqueid)) return null;
  const menu = new RadialMenu(user, anchor, !!opts.tooltips, opts.customCheck ?? null);
  radialMenus.set(uniqueid, menu);
  byId.set(menu.id, menu);
  if (opts.radius) menu.radius = opts.radius;
  menu.checkScreenBorder();
  menu.setChoices(choices);
  if (user.client) {
    menu.show(true);
    // wait(): until a pick or the close button; too far away or the check failing ends it
    while (user.client && !menu.finished && menu.selected === null) {
      if (opts.requireNear && !inRange(anchor, user, 1)) break;
      if (!menu.checksOut()) break;
      // stoplag(1)
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  menu.hide();
  radialMenus.delete(uniqueid);
  byId.delete(menu.id);
  return menu.selected;
}

/** /datum/radial_menu/persistent: stays open after a pick, handing each one to its callback; null is the centre button */
export class PersistentRadialMenu extends RadialMenu {
  constructor(
    user: Mob,
    anchor: Atom,
    choices: RadialChoice[],
    private readonly onPick: (choice: string | null) => void,
    radius: number,
  ) {
    super(user, anchor, false, null);
    this.radius = radius;
    this.checkScreenBorder();
    this.setChoices(choices);
    byId.set(this.id, this);
    this.show(true);
  }
  protected override elementChosen(key: string) {
    this.onPick(key);
  }
  override closeButton() {
    this.onPick(null);
  }
  /** change_choices() */
  changeChoices(choices: RadialChoice[]) {
    this.setChoices(choices);
    this.show(false);
  }
  close() {
    byId.delete(this.id);
    this.hide();
  }
}

registerUI("radial", (p, action, params) => {
  const menu = byId.get(Number(params.menu));
  if (!menu || menu.user !== p.mob) return;
  if (action === "close") menu.closeButton();
  else if (action === "choose") menu.choose(String(params.choice));
});
