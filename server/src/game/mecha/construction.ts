// Exosuit construction, from code/datums/components/construction.dm and code/game/mecha/mecha_construction_paths.dm.
// A chassis first takes its limbs in any order. Each limb shows as an overlay. Once every limb is attached the frame
// becomes dense and the ordered steps begin: tools, boards, stock parts and stacks, each with a back key to undo it.
// The step lists and messages are extracted from the original by tools/scripts/port-scripts/extract_mech_construction.py.
import path from "node:path";
import { DATA } from "../../config";
import { readJson } from "../../util/json";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import type { Overlay } from "@vmstation/shared";
import { Stack } from "../items/items";
import { Cell } from "../combat/weapons";
import type { Mecha } from "./mecha";
import { SSblackbox, FeedbackType } from "../blackbox";

type Key = string | { tool: string };
interface Step {
  key: Key;
  backKey?: Key;
  amount?: number;
  action?: "delete" | "move_inside";
  desc?: string;
  iconState?: string;
  noRefund?: boolean;
}
interface Path {
  chassisParts: string[];
  result: string;
  baseIcon: string;
  steps: Step[];
  messages: Record<string, { forward?: [string, string]; backward?: [string, string] }>;
}

let paths: Record<string, Path> | null = null;
function constructionPaths(): Record<string, Path> {
  if (!paths) paths = readJson(path.join(DATA, "mech_construction.json")) as Record<string, Path>;
  return paths;
}

const FORWARD = 1;
const BACKWARD = -1;

function matches(item: Item, key: Key | undefined): boolean {
  if (!key) return false;
  if (typeof key === "string") return item.isType(key);
  return item.toolBehaviour === key.tool;
}

export class MechChassis extends Item {
  override type = "/obj/item/mecha_parts/chassis";
  /** Limbs still to attach. Empty once the frame is complete */
  remainingParts: string[] = [];
  /** Overlays for the attached limbs */
  partOverlays: Overlay[] = [];
  /** 1-based step index once the frame is complete, 0 while limbs are still missing */
  index = 0;
  desc2: string | null = null;
  busy = false;

  get path(): Path | null {
    return constructionPaths()[this.type.split("/").pop()!] ?? null;
  }

  override initialize() {
    super.initialize();
    const p = this.path;
    if (p) this.remainingParts = [...p.chassisParts];
  }

  override buildOverlays(): Overlay[] {
    return this.index ? [] : this.partOverlays;
  }

  /** interaction_flags_item = NONE: chassis can't be picked up */
  override attackHand(_user: Mob): boolean {
    return false;
  }

  override examine(user: Mob): string[] {
    const lines = super.examine(user);
    if (this.desc2) lines.push(e(this.desc2));
    return lines;
  }

  override attackBy(item: Item, user: Mob): boolean | Promise<boolean> {
    const p = this.path;
    if (!p || this.busy) return super.attackBy(item, user);
    if (!this.index) return this.attachPart(p, item, user) || super.attackBy(item, user);
    const step = p.steps[this.index - 1];
    const diff = matches(item, step.key) ? FORWARD : matches(item, step.backKey) ? BACKWARD : 0;
    if (!diff) return super.attackBy(item, user);
    this.busy = true;
    void this.doStep(p, item, user, diff).finally(() => (this.busy = false));
    return true;
  }

  /** The unordered stage: limbs go on in any order */
  private attachPart(p: Path, item: Item, user: Mob): boolean {
    const part = this.remainingParts.find((t) => item.isType(t));
    if (!part) return false;
    if (user.unequip(item) === null) return false;
    user.visibleMessage(`${e(user.name)} has connected ${e(item.name)} to ${e(this.name)}.`, `<span class='notice'>You connect ${e(item.name)} to ${e(this.name)}.</span>`);
    this.partOverlays.push({ icon: this.icon, state: `${item.iconState}+o` } as Overlay);
    item.qdel();
    this.remainingParts = this.remainingParts.filter((t) => t !== part);
    if (!this.remainingParts.length) {
      this.icon = "icons/mecha/mech_construction.dmi";
      this.density = true;
      this.index = 1;
      this.updateParent(p);
    }
    this.updateIcon();
    return true;
  }

  private async doStep(p: Path, item: Item, user: Mob, diff: number) {
    const cur = p.steps[this.index - 1];
    const targetIndex = this.index + diff;
    const target = targetIndex > 0 && targetIndex <= p.steps.length ? p.steps[targetIndex - 1] : null;
    let ok = true;
    if (item.toolBehaviour) {
      ok = await item.useTool(this, user, 0, 50);
    } else if (diff === FORWARD) {
      if (cur.action === "delete") {
        ok = user.unequip(item) !== null;
        if (ok) item.qdel();
      } else if (cur.action === "move_inside") {
        ok = user.unequip(item) !== null;
        if (ok) item.forceMove(this);
      } else if (item instanceof Stack) {
        const need = cur.amount ?? 1;
        if (item.amount < need) {
          user.toChat(`<span class='warning'>You need at least ${need} ${e(item.singularName || item.name)} to do this!</span>`);
          ok = false;
        } else ok = item.use(need);
      }
    }
    if (!ok) return;
    this.customAction(p, item, user, diff);
    if (diff === BACKWARD && target && !target.noRefund && typeof target.key === "string") this.refund(target);
    this.index = targetIndex;
    if (this.index > p.steps.length) this.spawnResult(p);
    else this.updateParent(p);
  }

  /** Each mech's custom_action(): the message for the step being left */
  private customAction(p: Path, item: Item, user: Mob, diff: number) {
    if (item.isType("/obj/item/bikehorn")) {
      this.playSound("sound/items/bikehorn.ogg", 50, true);
      user.visibleMessage("HONK!");
    }
    const m = p.messages[String(this.index)]?.[diff === FORWARD ? "forward" : "backward"];
    if (!m) return;
    const fill = (s: string) => s.replace(/\[user\]/g, e(user.name)).replace(/\[parent\]/g, e(this.name)).replace(/\[I\]/g, e(item.name));
    user.visibleMessage(fill(m[0]), fill(m[1]));
  }

  /** Undoing a step hands back what it used */
  private refund(target: Step) {
    const key = target.key as string;
    const t = this.getTurf();
    if (!t) return;
    if (target.action === "delete") world.spawn(key, t);
    else if (target.action === "move_inside") this.contents.find((c) => c.isType(key))?.forceMove(t);
    else if (key.startsWith("/obj/item/stack")) {
      const s = world.spawn<Stack>(key, t);
      s.amount = target.amount ?? 1;
    }
  }

  private updateParent(p: Path) {
    const step = p.steps[this.index - 1];
    if (step.desc) this.desc2 = step.desc;
    this.iconState = step.iconState ?? `${p.baseIcon}${this.index - 1}`;
    this.updateIcon();
  }

  /** spawn_result(): the finished mech takes the cell and stock parts out of the frame */
  private spawnResult(p: Path) {
    const t = this.getTurf();
    if (!t) return;
    const mech = world.spawn<Mecha>(p.result, t);
    mech.cell?.qdel();
    mech.cell = null;
    const cell = this.contents.find((c) => c instanceof Cell) as Cell | undefined;
    if (cell) {
      cell.forceMove(mech);
      mech.cell = cell;
    }
    const scanner = this.contents.find((c) => c.isType("/obj/item/stock_parts/scanning_module"));
    if (scanner) {
      mech.normalStepEnergyDrain = 20 - 5 * Number(resolvedVars(scanner.type).rating ?? 1);
      mech.stepEnergyDrain = mech.normalStepEnergyDrain;
      scanner.qdel();
    }
    const cap = this.contents.find((c) => c.isType("/obj/item/stock_parts/capacitor"));
    if (cap) {
      mech.armor = { ...(mech.armor ?? {}), energy: (mech.armor?.energy ?? 0) + 5 * Number(resolvedVars(cap.type).rating ?? 1) };
      cap.qdel();
    }
    SSblackbox.recordFeedback(FeedbackType.Tally, "mechas_created", 1, mech.name);
    this.qdel();
  }
}

registerType("/obj/item/mecha_parts/chassis", MechChassis);
