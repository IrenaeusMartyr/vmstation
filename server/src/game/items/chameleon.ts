// Chameleon gear. Ported from modules/clothing/chameleon.dm: every chameleon item (jumpsuit, suit, glasses,
// gloves, hat, mask, shoes, backpack, belt, headset, PDA, neckwear, stamp) gives whoever holds or wears it a button
// to take on the look of any other item of its kind. Wearing the chameleon jumpsuit also lets you pick a whole
// job outfit at once. An EMP scrambles the disguises for a while
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import { Stat, NODROP } from "../../engine/mob";
import { Item } from "../../engine/item";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { registerUI } from "../ui";
import { JOBS } from "../jobs";
import { pick } from "../util";
import { registerType } from "../../engine/registry";
import { Clothing } from "./items";
import { Drone, DroneSlot } from "../mobs/drone";

const e = escapeHtml;
const EMP_RANDOMISE_TIME = 300;

/** chameleon item type -> [the kind it can disguise as, the name on its button] */
const KINDS: [string, string, string][] = [
  ["/obj/item/clothing/under/chameleon", "/obj/item/clothing/under", "Jumpsuit"],
  ["/obj/item/clothing/suit/chameleon", "/obj/item/clothing/suit", "Suit"],
  ["/obj/item/clothing/glasses/chameleon", "/obj/item/clothing/glasses", "Glasses"],
  ["/obj/item/clothing/gloves/chameleon", "/obj/item/clothing/gloves", "Gloves"],
  ["/obj/item/clothing/head/chameleon", "/obj/item/clothing/head", "Hat"],
  ["/obj/item/clothing/mask/chameleon", "/obj/item/clothing/mask", "Mask"],
  ["/obj/item/clothing/shoes/chameleon", "/obj/item/clothing/shoes", "Shoes"],
  ["/obj/item/storage/backpack/chameleon", "/obj/item/storage/backpack", "Backpack"],
  ["/obj/item/storage/belt/chameleon", "/obj/item/storage/belt", "Belt"],
  ["/obj/item/radio/headset/chameleon", "/obj/item/radio/headset", "Headset"],
  ["/obj/item/pda/chameleon", "/obj/item/pda", "PDA"],
  ["/obj/item/clothing/neck/chameleon", "/obj/item/clothing/neck", "Neckwear"],
  ["/obj/item/stamp/chameleon", "/obj/item/stamp", "Stamp"],
];
const kindOf = (i: Item) => KINDS.find(([p]) => i.isType(p)) ?? null;

/** initialize_disguises(): every item of the kind with a sprite, named "name (icon_state)" */
const disguiseCache = new Map<string, { label: string; path: string }[]>();
function disguises(base: string, self: string) {
  let list = disguiseCache.get(base);
  if (!list) {
    list = [base, ...subtypesOf(base)]
      .filter((p) => !p.includes("/chameleon"))
      .map((p) => ({ p, v: resolvedVars(p) as Record<string, unknown> }))
      .filter(({ v }) => typeof v.iconState === "string" && v.iconState)
      .map(({ p, v }) => ({ label: `${v.name} (${v.iconState})`, path: p }))
      .sort((a, b) => a.label.localeCompare(b.label));
    disguiseCache.set(base, list);
  }
  return list.filter((d) => d.path !== self);
}

/** update_item(): take on the name, description and sprites of the picked type */
export function disguiseAs(item: Item, path: string) {
  const v = resolvedVars(path) as Record<string, unknown>;
  item.name = String(v.name ?? item.name);
  item.desc = (v.desc as string) ?? item.desc;
  item.icon = String(v.icon ?? item.icon).replace(/\.dmi$/, "");
  item.iconState = String(v.iconState ?? item.iconState);
  item.itemState = (v.itemState as string | null) ?? null;
  (item as Item & { itemColor?: string | null }).itemColor = (v.itemColor as string | null) ?? null;
  (item as Item & { wornIconState?: string | null }).wornIconState = (v.wornIconState as string | null) ?? null;
  (item as Item & { disguisedAs?: string }).disguisedAs = path;
  item.updateIcon();
  const holder = item.loc as (Mob & { updateIcon?(): void }) | null;
  holder?.updateIcon?.();
}

function changeAction(item: Item, label: string): MobAction {
  return {
    id: `chameleon_${item.id}`,
    name: `Change ${label} Appearance`,
    icon: item.icon,
    state: item.iconState,
    bg: "bg_default",
    use: (m) => {
      const k = kindOf(item);
      if (!k || m.stat !== Stat.Conscious) return;
      m.client?.openWindow({ id: `picker:cham${item.id}`, kind: "picker", title: `Chameleon ${label}`, width: 340, height: 460, data: { ui: "chameleon", action: "look", arg: "path", extra: { item: item.id }, options: disguises(k[1], item.type).map((d) => ({ id: d.path, name: d.label })) } });
    },
  };
}

const OUTFIT_ACTION_ID = "chameleon_outfit";
function outfitAction(): MobAction {
  return {
    id: OUTFIT_ACTION_ID,
    name: "Select Chameleon Outfit",
    icon: "icons/mob/actions/actions_item.dmi",
    state: "chameleon_outfit",
    bg: "bg_default",
    use: (m) => {
      const options = [...JOBS.values()].filter((j) => j.outfit).map((j) => ({ id: j.title, name: j.title })).sort((a, b) => a.name.localeCompare(b.name));
      m.client?.openWindow({ id: "picker:chamoutfit", kind: "picker", title: "Chameleon Outfit", width: 300, height: 460, data: { ui: "chameleon", action: "outfit", arg: "job", extra: {}, options } });
    },
  };
}

/** select_outfit(): every chameleon item you have on takes the matching piece of the job's outfit */
function applyOutfit(m: Mob, jobTitle: string) {
  const job = JOBS.get(jobTitle) ?? [...JOBS.values()].find((j) => j.title === jobTitle);
  if (!job?.outfit || !typeExists(job.outfit)) return;
  const o = resolvedVars(job.outfit) as Record<string, unknown>;
  const pieces = ["uniform", "suit", "glasses", "gloves", "head", "mask", "shoes", "back", "belt", "ears", "neck"].map((k) => {
    const v = o[k] as unknown;
    return typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null;
  }).filter((x): x is string => !!x);
  for (const item of worn(m)) {
    const k = kindOf(item);
    if (!k) continue;
    const piece = pieces.find((p) => p.startsWith(k[1]));
    if (piece) disguiseAs(item, piece);
    // The PDA and ID take the job, too
    if (item.isType("/obj/item/pda")) {
      const pda = item as Item & { ownjob?: string | null; owner?: string | null };
      pda.ownjob = job.title;
      pda.name = `PDA-${pda.owner ?? m.name} (${job.title})`;
    }
  }
}

function worn(m: Mob): Item[] {
  const slots = (m as Mob & { slots?: Record<string, Item | null> }).slots ?? {};
  return [...Object.values(slots), m.getActiveHeld(), m.getInactiveHeld()].filter((x): x is Item => !!x);
}

/** random_look(): a random disguise; with a user, only while they're conscious */
function randomLook(item: Item, user: Mob | null = null) {
  const k = kindOf(item);
  if (!k) return;
  if (user && user.stat !== Stat.Conscious) return;
  const list = disguises(k[1], item.type);
  if (list.length) disguiseAs(item, pick(list).path);
}

/**
 * /obj/item/clothing/head/chameleon/drone: the holographic hat projector built into a drone. It can't be taken off,
 * offers no protection, starts with a random look, and can switch to a mask and back
 */
class DroneCamogear extends Clothing {
  override type = "/obj/item/clothing/head/chameleon/drone";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
    randomLook(this);
  }
}
/** /obj/item/clothing/mask/chameleon/drone: the same projector showing a mask, without the voice changer */
class DroneCamomask extends DroneCamogear {
  override type = "/obj/item/clothing/mask/chameleon/drone";
  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>${e(this.name)} does not have a voice changer.</span>`);
  }
}

/** datum/action/item_action/chameleon/drone/togglehatmask: swap the projected hat for a mask, or back */
function toggleHatmaskAction(item: Item): MobAction {
  const helm = item.isType("/obj/item/clothing/head/chameleon/drone");
  return {
    id: `camogear_toggle_${item.id}`,
    name: "Toggle Headgear Mode",
    icon: "icons/mob/actions/actions_silicon",
    state: helm ? "drone_camogear_helm" : "drone_camogear_mask",
    bg: "bg_default",
    use: (m) => {
      if (m.stat !== Stat.Conscious || !(m instanceof Drone)) return;
      const newPath = helm ? "/obj/item/clothing/mask/chameleon/drone" : "/obj/item/clothing/head/chameleon/drone";
      // Forced off, even though it can't be dropped
      m.dropItemToGround(item);
      item.qdel();
      m.equipToSlot(world.spawn<Item>(newPath, m), DroneSlot.Head, true);
    },
  };
}
/** datum/action/item_action/chameleon/drone/randomise */
function randomiseAction(item: Item): MobAction {
  return { id: `camogear_random_${item.id}`, name: "Randomise Headgear", icon: "icons/mob/actions/actions_items", state: "random", bg: "bg_default", use: (m) => m.stat === Stat.Conscious && randomLook(item, m) };
}
const isCamogear = (item: Item) => item instanceof DroneCamogear;

// Equipping or picking up chameleon gear gives the button; taking it off takes it away
world.events.on("itemEquipped", (item: Item, user: Mob) => {
  const k = kindOf(item);
  if (!k) return;
  user.addAction(changeAction(item, k[2]));
  if (item.isType("/obj/item/clothing/under/chameleon")) user.addAction(outfitAction());
  if (isCamogear(item)) {
    user.addAction(toggleHatmaskAction(item));
    user.addAction(randomiseAction(item));
  }
});
world.events.on("itemUnequipped", (item: Item, user: Mob) => {
  if (!kindOf(item)) return;
  user.removeAction(`chameleon_${item.id}`);
  user.removeAction(`camogear_toggle_${item.id}`);
  user.removeAction(`camogear_random_${item.id}`);
  if (item.isType("/obj/item/clothing/under/chameleon") && !worn(user).some((i) => i.isType("/obj/item/clothing/under/chameleon"))) user.removeAction(OUTFIT_ACTION_ID);
});

// emp_act(): scrambles the disguise every couple of seconds for half a minute
world.events.on("empAct", (a: unknown) => {
  if (!(a instanceof Item) || !kindOf(a)) return;
  const k = kindOf(a)!;
  const until = world.time + EMP_RANDOMISE_TIME;
  const scramble = () => {
    if (a.destroyed || world.time > until) return;
    const list = disguises(k[1], a.type);
    if (list.length) disguiseAs(a, pick(list).path);
    a.addTimer(scramble, 20);
  };
  scramble();
});

registerUI("chameleon", (p, action, params) => {
  const m = p.mob;
  if (!m) return;
  if (action === "look") {
    const item = world.get(Number(params.item));
    if (!(item instanceof Item) || !worn(m).includes(item)) return;
    const k = kindOf(item);
    const path = String(params.path);
    if (!k || !disguises(k[1], item.type).some((d) => d.path === path)) return;
    disguiseAs(item, path);
    m.toChat(`<span class='notice'>${e(item.name)} shimmers into a new shape.</span>`);
  } else if (action === "outfit") {
    if (!worn(m).some((i) => i.isType("/obj/item/clothing/under/chameleon"))) return;
    applyOutfit(m, String(params.job));
  }
});

registerType("/obj/item/clothing/head/chameleon/drone", DroneCamogear);
registerType("/obj/item/clothing/mask/chameleon/drone", DroneCamomask);
