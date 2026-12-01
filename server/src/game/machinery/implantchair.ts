// The implant chairs, from game/objects/items/implants/implantchair.dm: the mindshield implanter (five implants
// that slowly replenish), the genetic purifier (back to plain human, no cat ears, no mutations) and the neural
// imprinter (brainwashes an objective into anyone without a mindshield). Close someone inside and press the button.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { OccupantMachine } from "../medical/medical";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Implant } from "../items/implants";
import { Organ, insertOrgan } from "../medical/organs";
import { purrbationToggle } from "../mobs/felinids_moths";
import { getDNA } from "../genetics/dna";
import { messageAdmins } from "../announce";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

const typePath = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

export class ImplantChair extends OccupantMachine {
  override type = "/obj/machinery/implantchair";
  ready = true;
  replenishing = false;
  readyImplants = 5;
  maxImplants = 5;
  injectionCooldown = 600;
  replenishCooldown = 6000;
  implantType: unknown = "/obj/item/implant/mindshield";
  autoInject = false;
  autoReplenish = true;
  special = false;
  specialName = "special function";
  messageCooldown = 0;
  breakoutTime = 600;
  uiKind = "browse";
  uiSize: [number, number] = [375, 280];

  override initialize() {
    super.initialize();
    this.open();
  }
  override updateIconState() {
    let s = String(initial(this.type, "iconState") ?? "implantchair");
    if (this.stateOpen) s += "_open";
    if (this.occupant) s += "_occupied";
    this.iconState = s;
  }
  override buildOverlays(): Overlay[] {
    return this.ready ? [{ icon: this.icon, state: "ready" }] : [];
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    const link = (label: string, act: string, on = true) => (on ? `<a href='#' data-act='${act}'>${label}</a>` : `<span class='linkOff'>${label}</span>`);
    const occ = this.occupant;
    let html = "<div class='statusDisplay'><b>Occupant:</b> ";
    html += occ ? `${e(occ.name)} (${occ.stat === Stat.Conscious ? "Conscious" : occ.stat === Stat.Dead ? "Dead" : "Unconscious"})` : "No occupant";
    html += `<br><b>Door:</b> ${link(this.stateOpen ? "Open" : "Closed", "door")}`;
    html += `</div><div class='statusDisplay'><b>Implants ready:</b> ${this.readyImplants}${this.replenishing ? " (replenishing)" : ""}<br>`;
    html += link(this.special ? e(this.specialName) : "Implant", "implant", !!occ && this.ready && this.readyImplants > 0);
    if (!this.ready) html += " <i>Recharging...</i>";
    return { html: html + "</div>" };
  }
  uiCanUse(user: Mob) {
    // notcontained_state: not from inside
    return user !== this.occupant && !(user.loc === this);
  }
  uiAct(user: Mob, action: string) {
    if (user === this.occupant || user.loc === this) return false;
    if (action === "door") {
      if (this.stateOpen) this.closeMachine(null);
      else this.open();
    } else if (action === "implant") void this.implant(this.occupant, user);
    else return false;
    return true;
  }
  /** implant(): one implant, then the cooldowns */
  async implant(m: Mob | null, user: Mob | null) {
    if (!(m instanceof Living) || !this.readyImplants || !this.ready) return;
    if (await this.implantAction(m, user)) {
      this.readyImplants--;
      if (!this.replenishing && this.autoReplenish) {
        this.replenishing = true;
        this.addTimer(() => this.replenish(), this.replenishCooldown);
      }
      if (this.injectionCooldown > 0) {
        this.ready = false;
        this.addTimer(() => this.setReady(), this.injectionCooldown);
      }
    } else this.playSound("sound/machines/buzz-sigh.ogg", 25, true);
    this.updateIcon();
  }
  /** implant_action(): a fresh implant (or organ) of the chair's type */
  async implantAction(m: Living, _user: Mob | null): Promise<boolean> {
    const path = typePath(this.implantType);
    if (!path || !(m instanceof Human)) return false;
    const i = world.spawn<Item>(path, null);
    if (i instanceof Implant) {
      if (i.implant(m, null)) {
        this.visibleMessage(`<span class='warning'>${e(m.name)} has been implanted by ${e(this.name)}.</span>`);
        return true;
      }
      i.qdel();
      return false;
    }
    if (i instanceof Organ) {
      insertOrgan(m, i, null);
      this.visibleMessage(`<span class='warning'>${e(m.name)} has been implanted by ${e(this.name)}.</span>`);
      return true;
    }
    i.qdel();
    return false;
  }
  replenish() {
    if (this.readyImplants < this.maxImplants) this.readyImplants++;
    if (this.readyImplants < this.maxImplants) this.addTimer(() => this.replenish(), this.replenishCooldown);
    else this.replenishing = false;
  }
  setReady() {
    this.ready = true;
    this.updateIcon();
  }
  override containerResist(user: Living) {
    user.visibleMessage(`<span class='notice'>You see ${e(user.name)} kicking against the door of ${e(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${e(this.name)} and start pushing the door open... (this will take about ${this.breakoutTime / 10} seconds.)</span>`, `<span class='italics'>You hear a metallic creaking from ${e(this.name)}.</span>`);
    void user.doAfter(this.breakoutTime, this, { needHands: false }).then((ok) => {
      if (!ok || user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen) return;
      user.visibleMessage(`<span class='warning'>${e(user.name)} successfully broke out of ${e(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${e(this.name)}!</span>`);
      this.open();
    });
  }
  override relaymove(user: Mob) {
    if (this.messageCooldown <= world.time) {
      this.messageCooldown = world.time + 50;
      user.toChat(`<span class='warning'>${e(this.name)}'s door won't budge!</span>`);
    }
  }
  /** MouseDrop_T(): drag someone in and the door shuts behind them */
  override async mouseDrop(dropped: Atom, user: Mob) {
    if (user.stat || !user.adjacent(this) || !user.adjacent(dropped) || !(dropped instanceof Living) || user.incapacitated()) return false;
    if (!(user instanceof Carbon) && !user.isType("/mob/living/silicon")) return false;
    this.closeMachine(dropped);
    return true;
  }
  /** close_machine(): with no one given, it takes whoever is standing in it, and may inject them straight away */
  closeMachine(m: Living | null) {
    if (!this.stateOpen) return;
    const target = m ?? this.getTurf()?.contents.find((c): c is Living => c instanceof Living && !c.buckledTo) ?? null;
    this.closeWith(target);
    // the original passes its argument along, so only a dragged-in occupant gets auto-injected
    if (this.autoInject && this.ready && this.readyImplants > 0) void this.implant(m, null);
  }
}

export class GenePurgeChair extends ImplantChair {
  override type = "/obj/machinery/implantchair/genepurge";
  /** set_species(human), purrbation_remove(), remove_all_mutations() */
  override async implantAction(m: Living) {
    if (!(m instanceof Human)) return false;
    // lizards go home
    m.setSpecies("human");
    // remove cats
    if (m.speciesId === "felinid") purrbationToggle(m, true);
    // hulks out
    const dna = getDNA(m);
    dna.removeAll();
    (dna as { scrambled?: boolean }).scrambled = false;
    return true;
  }
}

export class BrainwashChair extends ImplantChair {
  override type = "/obj/machinery/implantchair/brainwash";
  objective = "Obey the law. Praise Nanotrasen.";
  custom = false;
  override async implantAction(m: Living, user: Mob | null) {
    // laws trump objectives, but a mindless body can't take one either way
    if (!m.ckey) return false;
    if (this.custom) {
      if (!user || !user.adjacent(this)) return false;
      const text = await new Promise<string | null>((resolve) => {
        pending.set(user, resolve);
        user.client?.openWindow({ id: `textinput:brainwash${this.id}`, kind: "textinput", title: "Enter the order", width: 300, height: 160, data: { ui: "brainwashchair", action: "set", arg: "text", extra: {}, prompt: `What order do you want to imprint on ${m.name}?`, maxLength: 120 } });
        if (!user.client) resolve(null);
      });
      this.objective = (text ?? "").replace(/[<>]/g, "").slice(0, 120);
      messageAdmins(`${user.ckey} set brainwash machine objective to '${this.objective}'.`);
      log(LogCategory.Game, `${user.ckey} set brainwash machine objective to '${this.objective}'.`);
    }
    if (m.hasTrait(Trait.Mindshield)) return false;
    brainwash(m, this.objective);
    messageAdmins(`${user?.ckey ?? "?"} brainwashed ${m.ckey ?? m.name} with objective '${this.objective}'.`);
    log(LogCategory.Game, `${user?.ckey ?? "?"} brainwashed ${m.ckey ?? m.name} with objective '${this.objective}'.`);
    return true;
  }
}

/** brainwash(): the same imprinted directive the brainwashing surgery gives, which only a mindshield clears */
export function brainwash(m: Living, objective: string) {
  (m as Living & { cloneDirective?: string }).cloneDirective = objective;
  m.toChat(`<span class='userdanger'>A new compulsion fills your mind... you feel forced to obey it!</span><br><span style='color:#ff00ff;font-size:1.3em;font-weight:bold'>${e(objective)}</span>`);
  m.client?.notify("Brainwashed", objective);
}

const pending = new Map<Mob, (text: string | null) => void>();
registerUI("brainwashchair", (p, _action, params) => {
  if (!p.mob) return;
  const r = pending.get(p.mob);
  pending.delete(p.mob);
  r?.(String(params.text ?? ""));
});

registerType("/obj/machinery/implantchair", ImplantChair);
registerType("/obj/machinery/implantchair/genepurge", GenePurgeChair);
registerType("/obj/machinery/implantchair/brainwash", BrainwashChair);
