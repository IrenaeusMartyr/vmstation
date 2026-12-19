// The ChemMaster and CondiMaster, from modules/reagents/chemistry/machinery/chem_master.dm: a buffer as large as the
// beakers among its parts, reagents moved into it from the loaded container and back out (or destroyed), pills in
// one of the styles (into the loaded pill bottle's slot... which is the floor, as the original drops them), patches
// and bottles, an analysis screen for one reagent, and condiment packs and bottles for the CondiMaster.
import { createHash } from "node:crypto";
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import { ABSTRACT, type Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import type { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { Machinery, BROKEN } from "../../machinery/machinery";
import { componentParts } from "../../machinery/construction";
import { Storage } from "../../items/storage";
import { Living } from "../../mobs/living";
import { Reagents, REAGENTS } from "../holder";
import { ReagentState } from "../reagent";
import { ReagentContainer } from "../reagent_containers/reagent_container";
import { userkey, name2reagent } from "./chem_dispenser";
import { prompts } from "../../input";
import { clamp, prob, rand, strippedInput } from "../../util";
import type { UIHost } from "../../ui";

/** Update this if you add more pill icons or you die */
const PILL_STYLE_COUNT = 22;
/** Dont change this one though */
const RANDOM_PILL_STYLE = 22;
const MAX_NAME_LEN = 42;

/** The pill styles the window offers: their ids and the sprite each shows */
const PILL_STYLES = Array.from({ length: PILL_STYLE_COUNT }, (_, i) => ({ id: i + 1, htmltag: `<span data-icon='icons/obj/chemical' data-state='pill${i + 1}'></span>` }));

/** trim() */
const trim = (s: string) => s.trim();
const issilicon = (M: Mob) => M.isType("/mob/living/silicon");

export class ChemMaster extends Machinery implements UIHost {
  override type = "/obj/machinery/chem_master";
  nopowerState = "mixer0_nopower";
  beaker: ReagentContainer | null = null;
  bottle: Storage | null = null;
  mode = 1;
  condi = false;
  chosenPillStyle = 1;
  screen = "home";
  analyzeVars: Record<string, unknown> = {};
  /** Last used amount */
  useramount = 30;
  reagents = new Reagents(100, this);
  uiKind = "chemmaster";
  uiSize: [number, number] = [500, 550];

  override initialize() {
    this.reagents = new Reagents(100, this);
    super.initialize();
  }

  override destroy() {
    this.beaker?.qdel();
    this.beaker = null;
    this.bottle?.qdel();
    this.bottle = null;
    super.destroy();
  }

  /** RefreshParts(): the buffer holds as much as the beakers among its parts */
  refreshParts() {
    this.reagents.maxVolume = 0;
    for (const B of componentParts(this)) if (B.isType("/obj/item/reagent_containers/glass/beaker") && B instanceof ReagentContainer) this.reagents.maxVolume += B.reagents.maxVolume;
  }

  override exAct(severity: number, target?: Atom) {
    if (severity < 3) super.exAct(severity, target);
  }

  override contentsExplosion(severity: number, target?: Atom) {
    super.contentsExplosion(severity, target);
    this.beaker?.exAct(severity, target);
    this.bottle?.exAct(severity);
  }

  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A === this.beaker) {
      this.beaker = null;
      this.reagents.clear();
      this.updateIcon();
    } else if (A === this.bottle) this.bottle = null;
  }

  override updateIconState() {
    // todo: use overlays instead of this yanderedev tier code
    const on = this.powered() && !this.panelOpen;
    this.iconState = this.beaker ? (on ? "mixer1" : "mixer1_nopower") : on ? "mixer0" : "mixer0_nopower";
  }

  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.stat & BROKEN) o.push({ icon: this.icon, state: "waitlight" });
    return o;
  }

  override blobAct() {
    if (prob(50)) this.qdel();
    return undefined;
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, I)) {
      this.updateIcon();
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    if (I.isTool("wrench")) return this.defaultUnfastenWrench(user, I).then(() => true);
    if (I instanceof ReagentContainer && !(I.itemFlags & ABSTRACT) && I.isOpenContainer()) {
      // no afterattack
      if (this.panelOpen) {
        user.toChat(`<span class='warning'>You can't use the ${e(this.name)} while its panel is opened!</span>`);
        return true;
      }
      if (!user.transferItemTo(I, this)) return true;
      this.replaceBeaker(user, I);
      user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(this.name)}.</span>`);
      this.updateUsrDialog();
      this.updateIcon();
      return true;
    }
    if (!this.condi && I.isType("/obj/item/storage/pill_bottle") && I instanceof Storage) {
      if (this.bottle) {
        user.toChat(`<span class='warning'>A pill bottle is already loaded into ${e(this.name)}!</span>`);
        return true;
      }
      if (!user.transferItemTo(I, this)) return true;
      this.bottle = I;
      user.toChat(`<span class='notice'>You add ${e(I.name)} into the dispenser slot.</span>`);
      this.updateUsrDialog();
      return true;
    }
    return super.attackBy(I, user, params);
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, false, true)) return;
    this.replaceBeaker(user);
  }

  /** replace_beaker() */
  replaceBeaker(user: Mob | null = null, newBeaker: ReagentContainer | null = null): boolean {
    if (this.beaker) {
      this.beaker.forceMove(this.dropLocation());
      const siliconOrAdminGhost = !!user && (issilicon(user) || (user.isType("/mob/dead/observer") && user.hasUnlimitedAccess()));
      if (user && user.adjacent(this) && !siliconOrAdminGhost) user.putInHands(this.beaker);
    }
    this.beaker = newBeaker;
    this.updateIcon();
    return true;
  }

  onDeconstruction() {
    this.replaceBeaker();
    if (this.bottle) {
      this.bottle.forceMove(this.dropLocation());
      this.adjustItemDropLocation(this.bottle);
      this.bottle = null;
    }
  }

  uiData() {
    const list = (R: Reagents) => R.list.map((N) => ({ name: N.name, id: userkey(N.name), volume: N.volume }));
    return {
      isBeakerLoaded: this.beaker ? 1 : 0,
      beakerCurrentVolume: this.beaker ? this.beaker.reagents.total : null,
      beakerMaxVolume: this.beaker ? this.beaker.volume : null,
      mode: this.mode,
      condi: this.condi,
      screen: this.screen,
      analyzeVars: this.analyzeVars,
      chosenPillStyle: this.chosenPillStyle,
      isPillBottleLoaded: this.bottle ? 1 : 0,
      pillBotContent: this.bottle ? this.bottle.contents.length : undefined,
      pillBotMaxContent: this.bottle ? this.bottle.storageSlots : undefined,
      beakerContents: this.beaker ? list(this.beaker.reagents) : undefined,
      bufferContents: this.reagents.total ? list(this.reagents) : undefined,
      // Calculated at init time as it never changes
      pillStyles: PILL_STYLES,
    };
  }

  /** stripped_input(usr, "Name:", title, default, MAX_NAME_LEN), then the checks every product makes */
  private async askName(user: Mob, title: string, value: string): Promise<string | null> {
    const name = strippedInput(await prompts.text(user, title, "Name:", MAX_NAME_LEN, value), MAX_NAME_LEN);
    if (!name || !this.reagents.total || this.destroyed || !(user instanceof Living) || !user.canUseTopic(this, !issilicon(user))) return null;
    return name;
  }

  /** input("Max 10. Buffer content will be split evenly.", title, amount) as num|null, rounded down and clamped */
  private async askCount(user: Mob, title: string): Promise<number> {
    const n = await prompts.num(user, title, "Max 10. Buffer content will be split evenly.", 1);
    return clamp(Math.floor(n ?? 0), 0, 10);
  }

  private masterName(): string {
    return this.reagents.masterReagent()?.name ?? "";
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "eject":
        this.replaceBeaker(user);
        return true;
      case "ejectp":
        if (!this.bottle) return false;
        this.bottle.forceMove(this.dropLocation());
        this.adjustItemDropLocation(this.bottle);
        this.bottle = null;
        return true;
      case "transferToBuffer": {
        if (!this.beaker) return false;
        const reagent = name2reagent(String(params.id));
        const amount = Number(params.amount);
        if (!reagent) return false;
        if (amount > 0) {
          this.beaker.reagents.transferIdTo(this.reagents, reagent, amount);
          return true;
        }
        // -1 means custom amount
        if (amount === -1) {
          const n = await prompts.num(user, this.name, "Enter the Amount you want to transfer:", this.useramount);
          this.useramount = n ?? 0;
          if (this.useramount > 0 && this.beaker) {
            this.beaker.reagents.transferIdTo(this.reagents, reagent, this.useramount);
            return true;
          }
        }
        return false;
      }
      case "transferFromBuffer": {
        const reagent = name2reagent(String(params.id));
        const amount = Number(params.amount);
        if (!reagent || !(amount > 0)) return false;
        if (this.mode) {
          if (this.beaker) this.reagents.transferIdTo(this.beaker.reagents, reagent, amount);
        } else this.reagents.remove(reagent, amount);
        return true;
      }
      case "toggleMode":
        this.mode = this.mode ? 0 : 1;
        return true;
      case "createPill":
        return this.createPill(user, Number(params.many) > 0);
      case "pillStyle":
        this.chosenPillStyle = Number(params.id);
        return false;
      case "createPatch":
        return this.createPatch(user, Number(params.many) > 0);
      case "createBottle":
        return this.createBottle(user, Number(params.many) > 0);
      case "analyze": {
        const R = REAGENTS.get(name2reagent(String(params.id)) ?? "");
        if (R) {
          const state = R.reagentState === ReagentState.Solid ? "Solid" : R.reagentState === ReagentState.Liquid ? "Liquid" : R.reagentState === ReagentState.Gas ? "Gas" : "Unknown";
          // The number of seconds between life ticks
          const P = 3;
          const T = R.metabolizationRate * (60 / P);
          this.analyzeVars = { name: R.name, state, color: R.color, description: R.description, metaRate: T, overD: R.overdoseThreshold, addicD: R.addictionThreshold };
          this.screen = "analyze";
        }
        return false;
      }
      case "goScreen":
        this.screen = String(params.screen);
        return true;
    }
    return false;
  }

  private async createPill(user: Mob, many: boolean): Promise<boolean> {
    if (this.reagents.total === 0) return false;
    if (this.condi) {
      const name = await this.askName(user, "Name your pack!", this.masterName());
      if (!name) return false;
      const P = world.spawn<ReagentContainer & { originalname: string }>("/obj/item/reagent_containers/food/condiment/pack", this.dropLocation());
      P.originalname = name;
      P.name = trim(`${name} pack`);
      P.desc = `A small condiment pack. The label says it contains ${name}.`;
      this.reagents.transferTo(P.reagents, 10, 1, true, false, null, true, false, user);
      return true;
    }
    let amount = 1;
    let volEach = Math.min(this.reagents.total, 50);
    if (many) {
      amount = await this.askCount(user, "How many pills?");
      if (!amount) return false;
      volEach = Math.min(this.reagents.total / amount, 50);
    }
    const name = await this.askName(user, "Name your pill!", `${this.masterName()} (${volEach}u)`);
    if (!name) return false;
    const targetLoc = this.dropLocation();
    let dropThreshold = Infinity;
    if (this.bottle) dropThreshold = this.bottle.storageSlots - this.bottle.contents.length;
    for (let i = 0; i < amount; i++) {
      const P = world.spawn<ReagentContainer>("/obj/item/reagent_containers/pill", i < dropThreshold ? targetLoc : this.dropLocation());
      P.name = trim(`${name} pill`);
      P.iconState = this.chosenPillStyle === RANDOM_PILL_STYLE ? `pill${rand(1, 21)}` : `pill${this.chosenPillStyle}`;
      if (P.iconState === "pill4") P.desc = "A tablet or capsule, but not just any, a red one, one taken by the ones not scared of knowledge, freedom, uncertainty and the brutal truths of reality.";
      P.updateIcon();
      this.adjustItemDropLocation(P);
      this.reagents.transferTo(P.reagents, volEach, 1, true, false, null, true, false, user);
    }
    return true;
  }

  private async createPatch(user: Mob, many: boolean): Promise<boolean> {
    if (this.reagents.total === 0) return false;
    let amount = 1;
    let volEach = Math.min(this.reagents.total, 40);
    if (many) {
      amount = await this.askCount(user, "How many patches?");
      if (!amount) return false;
      volEach = Math.min(this.reagents.total / amount, 40);
    }
    const name = await this.askName(user, "Name your patch!", `${this.masterName()} (${volEach}u)`);
    if (!name) return false;
    for (let i = 0; i < amount; i++) {
      const P = world.spawn<ReagentContainer>("/obj/item/reagent_containers/pill/patch", this.dropLocation());
      P.name = trim(`${name} patch`);
      this.adjustItemDropLocation(P);
      this.reagents.transferTo(P.reagents, volEach, 1, true, false, null, true, false, user);
    }
    return true;
  }

  private async createBottle(user: Mob, many: boolean): Promise<boolean> {
    if (this.reagents.total === 0) return false;
    if (this.condi) {
      const name = await this.askName(user, "Name your bottle!", this.reagents.total ? this.masterName() : " ");
      if (!name) return false;
      const P = world.spawn<ReagentContainer & { originalname: string }>("/obj/item/reagent_containers/food/condiment", this.dropLocation());
      P.originalname = name;
      P.name = trim(`${name} bottle`);
      this.reagents.transferTo(P.reagents, P.volume, 1, true, false, null, true, false, user);
      return true;
    }
    let amountFull = 0;
    let volPart = Math.min(this.reagents.total, 30);
    if (many) {
      amountFull = Math.floor(this.reagents.total / 30);
      volPart = this.reagents.total % 30;
    }
    const name = await this.askName(user, "Name your bottle!", this.reagents.total ? this.masterName() : " ");
    if (!name) return false;
    const make = (vol: number) => {
      const P = world.spawn<ReagentContainer>("/obj/item/reagent_containers/glass/bottle", this.dropLocation());
      P.name = trim(`${name} bottle`);
      this.adjustItemDropLocation(P);
      this.reagents.transferTo(P.reagents, vol, 1, true, false, null, true, false, user);
    };
    for (let i = 0; i < amountFull; i++) make(30);
    if (volPart) make(volPart);
    return true;
  }

  /** adjust_item_drop_location(): special version for chemmasters and condimasters, spreading what they make by its name's hash */
  override adjustItemDropLocation(AM: Movable) {
    if (AM === this.beaker) {
      AM.pixelX = -8;
      AM.pixelY = 8;
      return;
    }
    if (AM === this.bottle) {
      AM.pixelX = this.bottle.contents.length ? -13 : -7;
      AM.pixelY = -8;
      return;
    }
    const md5 = createHash("md5").update(AM.name).digest("hex");
    let sum = 0;
    for (let i = 0; i < 32; i++) sum += parseInt(md5[i], 16);
    const r = sum % 9;
    AM.pixelX = (r % 3) * 6;
    AM.pixelY = -8 + Math.floor(r / 3) * 8;
  }
}

export class CondiMaster extends ChemMaster {
  override type = "/obj/machinery/chem_master/condimaster";
  override condi = true;
}

registerType("/obj/machinery/chem_master", ChemMaster);
registerType("/obj/machinery/chem_master/condimaster", CondiMaster);
