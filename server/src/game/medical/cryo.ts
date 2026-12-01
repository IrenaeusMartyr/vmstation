// The cryo cell. Stick someone in, load a beaker of cryoxadone, turn it on. It freezes them, keeps them
// asleep, and drips the beaker in so the cold-only chems (cryoxadone, clonexadone) actually work.
// Ported (simplified) from atmospherics/machinery/components/unary_devices/cryo.dm. The original wanted a
// freezer pumping cold gas into it, here the cell has its own little cooling loop (pipes are visual only)
import { checkNapViolations } from "../economy";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { OccupantMachine } from "./medical";
import { Carbon } from "../mobs/human";
import { GlassContainer } from "../reagents/containers";
import { registerUI } from "../ui";
import { world } from "../../engine/world";
import { reagentName } from "../reagents/holder";

const TARGET_TEMP = 100; // kelvin. Very chilly

export class CryoCell extends OccupantMachine {
  override type = "/obj/machinery/atmospherics/components/unary/cryo_cell";
  on = false;
  beaker: GlassContainer | null = null;
  override stateOpen = false;

  override initialize() {
    super.initialize();
    this.density = true;
    this.updateIcon();
  }

  override updateIconState() {
    this.iconState = this.stateOpen ? "pod-open" : this.on && !(this.stat & NOPOWER) ? "pod-on" : "pod-off";
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof GlassContainer) {
      if (this.beaker) return user.toChat("<span class='warning'>There's already a beaker in it.</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} places ${escapeHtml(item.name)} in ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackHand(user: Mob) {
    if (user === this.occupant) return false;
    const o = this.occupant;
    const opts = [
      { id: "power", name: this.on ? "Turn off" : "Turn on" },
      { id: "door", name: this.stateOpen ? "Close the door" : "Open the door (ejects the patient)" },
      ...(this.beaker ? [{ id: "beaker", name: `Eject beaker (${this.beaker.reagents.list.map((r) => `${Math.round(r.volume)}u ${reagentName(r.path)}`).join(", ") || "empty"})` }] : []),
    ];
    const status = o ? `${o.name}: ${o.stat === Stat.Dead ? "DEAD" : `${Math.round(o.health)}%`}, ${Math.round(o.bodytemperature)}K` : "empty";
    user.client?.openWindow({ id: `picker:cryo${this.id}`, kind: "picker", title: `Cryo cell (${status})`, width: 340, height: 220, data: { ui: "cryo", action: "opt", arg: "opt", extra: { cell: this.id }, options: opts } });
    return true;
  }

  override process(seconds: number) {
    super.process(seconds);
    // Anarcho-Capitalist mode: 10 a cycle to medical, or out you come
    if (!checkNapViolations(this, 10, "MED", () => this.open())) return undefined;
    const o = this.occupant;
    if (!this.on || !o || this.stat & (NOPOWER | BROKEN)) return undefined;
    this.usePowerOnce(500);
    // Chill
    o.bodytemperature = Math.max(TARGET_TEMP, o.bodytemperature - 40 * seconds);
    if (o.bodytemperature < 225) o.unconscious(40);
    // Drip the beaker in, but only once they're cold enough for it to do anything (same as the original)
    if (this.beaker && o instanceof Carbon && o.bodytemperature < 270 && this.beaker.reagents.total > 0) {
      this.beaker.reagents.transferTo(o.reagents, 0.5 * seconds);
    }
    // All better? Pop them out, warm them up a bit so they don't freeze on the floor
    if (o.stat !== Stat.Dead && o.health >= o.maxHealth && o.cloneLoss <= 0) {
      this.say("Patient fully restored. Auto ejecting patient now.");
      this.playSound("sound/machines/cryo_warning.ogg", 100, false); // Bug the doctors
      o.bodytemperature = 290;
      this.on = false;
      this.open();
    }
    return undefined;
  }
}

registerUI("cryo", (p, action, params) => {
  const cell = world.get(Number(params.cell));
  const u = p.mob;
  if (action !== "opt" || !(cell instanceof CryoCell) || !u || !u.adjacent(cell) || u === cell.occupant) return;
  switch (params.opt) {
    case "power":
      cell.on = !cell.on;
      break;
    case "door":
      if (cell.stateOpen) cell.closeWith(null);
      else cell.open();
      break;
    case "beaker":
      if (cell.beaker) {
        cell.beaker.forceMove(cell.getTurf());
        u.putInHand(cell.beaker, u.activeHand);
        cell.beaker = null;
      }
      break;
  }
  cell.updateIcon();
});

registerType("/obj/machinery/atmospherics/components/unary/cryo_cell", CryoCell);
