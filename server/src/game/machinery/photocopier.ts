// The photocopier and secret document copies (modules/paperwork/photocopier.dm, items/documents.dm): paper, photos
// (in greyscale or colour) and secret documents copied for toner, prints from the AI's camera roll, and whoever
// sits on it with nothing on below. Paper is Markdown in this port, so a copy carries no toner-dark font colour.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { FLAMMABLE } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Machinery } from "./machinery";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Paper } from "../items/paperwork";
import { Photo, copyPicture, newPhoto, type Picture } from "../items/camera";
import { Crayon } from "../items/crayons";
import { employmentContract } from "../objects/record_cabinets";
import { SiliconCamera } from "../items/photography";
import { addFingerprint } from "../forensics";
import { pTheir, rand } from "../util";
import type { UIHost } from "../ui";

enum ToggleColour {
  Greyscale = "Greyscale",
  Color = "Color",
}

const link = (label: string, act: string) => `<a href='#' data-act='${act}'>${label}</a>`;

/** /obj/machinery/photocopier */
export class Photocopier extends Machinery implements UIHost {
  override type = "/obj/machinery/photocopier";
  uiKind = "browse";
  uiSize: [number, number] = [300, 300];
  /** what's in the copier! */
  copy: Paper | null = null;
  photocopy: Photo | null = null;
  doccopy: Item | null = null;
  /** how many copies to print! */
  copies = 1;
  /** how much toner is left! woooooo~ */
  toner = 40;
  /** how many copies can be copied at once */
  maxcopies = 10;
  greytoggle = ToggleColour.Greyscale;
  ass: Living | null = null;
  busy = false;

  uiTitle() {
    return "Photocopier";
  }

  uiData(user: Mob) {
    let dat = "Photocopier<BR><BR>";
    if (this.copy || this.photocopy || this.doccopy || (this.ass && this.ass.loc === this.loc)) {
      dat += `${link("Remove Paper", "remove")}<BR>`;
      if (this.toner) {
        dat += `${link("Copy", "copy")}<BR>`;
        dat += `Printing: ${this.copies} copies.`;
        dat += `${link("-", "min")} `;
        dat += `${link("+", "add")}<BR><BR>`;
        if (this.photocopy) dat += `Printing in ${link(this.greytoggle, "colortoggle")}<BR><BR>`;
      }
    } else if (this.toner) dat += "Please insert paper to copy.<BR><BR>";
    if (user.isType("/mob/living/silicon/ai")) dat += `${link("Print photo from database", "aipic")}<BR><BR>`;
    dat += `Current toner level: ${this.toner}`;
    if (!this.toner) dat += "<BR>Please insert a new toner cartridge!";
    return { html: dat };
  }

  /** sleep(15) between copies */
  private pause() {
    return new Promise<void>((r) => this.addTimer(r, 1500));
  }

  async uiAct(usr: Mob, action: string) {
    switch (action) {
      case "copy":
        await this.copyAll(usr);
        break;
      case "remove":
        if (this.copy) {
          this.removePhotocopy(this.copy, usr);
          this.copy = null;
        } else if (this.photocopy) {
          this.removePhotocopy(this.photocopy, usr);
          this.photocopy = null;
        } else if (this.doccopy) {
          this.removePhotocopy(this.doccopy, usr);
          this.doccopy = null;
        } else if (this.checkAss()) this.ass?.toChat("<span class='notice'>You feel a slight pressure on your ass.</span>");
        break;
      case "min":
        if (this.copies > 1) this.copies--;
        break;
      case "add":
        if (this.copies < this.maxcopies) this.copies++;
        break;
      case "aipic": {
        if (!usr.isType("/mob/living/silicon/ai")) return false;
        if (this.toner >= 5 && !this.busy) {
          const camera = (usr as Mob & { aicamera?: unknown }).aicamera;
          if (!(camera instanceof SiliconCamera)) return false;
          if (!camera.stored.length) {
            usr.toChat("<span class='boldannounce'>No images saved</span>");
            return false;
          }
          const selection = await camera.selectPicture(usr);
          const photo = newPhoto(this.loc, selection);
          photo.pixelX = rand(-10, 10);
          photo.pixelY = rand(-10, 10);
          // AI prints color pictures only, thus they can do it more efficiently
          this.toner -= 5;
          this.busy = true;
          await this.pause();
          this.busy = false;
        }
        break;
      }
      case "colortoggle":
        this.greytoggle = this.greytoggle === ToggleColour.Greyscale ? ToggleColour.Color : ToggleColour.Greyscale;
        break;
      default:
        return false;
    }
    this.updateUsrDialog();
    return true;
  }

  private async copyAll(usr: Mob) {
    if (this.copy) {
      for (let i = 0; i < this.copies; i++) {
        if (!(this.toner > 0 && !this.busy && this.copy)) break;
        let copyAsPaper = true;
        if (this.copy.isType("/obj/item/paper/contract/employment")) {
          // A contract for whoever the original binds; the toner isn't counted
          const targetUserkey = (this.copy as Paper & { targetUserkey?: string | null }).targetUserkey;
          const current = [...world.mobs].find((m) => m.userkey === targetUserkey && m.mind);
          if (current instanceof Human) employmentContract(this.loc!, current);
          copyAsPaper = false;
        }
        if (copyAsPaper) {
          const c = world.spawn<Paper>("/obj/item/paper", this.loc);
          // Only print and add content if the copied doc has words on it
          if (this.copy.info.length > 0) {
            c.info = this.copy.info;
            c.name = this.copy.name;
            c.signatures = [...this.copy.signatures];
            c.stamps = this.copy.stamps.map((s) => ({ ...s }));
            c.updateIcon();
            this.toner--;
          }
        }
        this.busy = true;
        await this.pause();
        this.busy = false;
      }
      this.updateUsrDialog();
    } else if (this.photocopy) {
      for (let i = 0; i < this.copies; i++) {
        // Was set to = 0, but if there was say 3 toner left and this ran, you would get -2 which would be weird for ink
        if (!(this.toner >= 5 && !this.busy && this.photocopy?.picture)) break;
        // the toner isn't counted for photos
        newPhoto(this.loc, copyPicture(this.photocopy.picture, this.greytoggle === ToggleColour.Greyscale));
        this.busy = true;
        await this.pause();
        this.busy = false;
      }
    } else if (this.doccopy) {
      for (let i = 0; i < this.copies; i++) {
        if (!(this.toner > 5 && !this.busy && this.doccopy)) break;
        const D = world.spawn<DocumentsPhotocopy>("/obj/item/documents/photocopy", this.loc);
        D.copyFrom(this.doccopy);
        // the sprite shows 6 papers, yes I checked
        this.toner -= 6;
        this.busy = true;
        await this.pause();
        this.busy = false;
      }
      this.updateUsrDialog();
    } else if (this.ass) {
      // ASS COPY. By Miauw
      const ass = this.ass;
      for (let i = 0; i < this.copies; i++) {
        let image: string;
        if (ass instanceof Human && (ass.getSlot("w_uniform") || ass.getSlot("wear_suit"))) {
          usr.toChat(`<span class='notice'>You feel kind of silly, copying ${ass === usr ? "your" : e(ass.name)}${ass === usr ? "" : "'s"} ass with ${ass === usr ? "your" : pTheir(ass)} clothes on.</span>`);
          break;
        }
        // You have to be sitting on the copier and either be a xeno or a human without clothes on.
        if (!(this.toner >= 5 && !this.busy && this.checkAss())) break;
        // Xenos have their own asses, thanks to Pybro.
        if (ass.isType("/mob/living/carbon/alien/humanoid") || ass.isType("/mob/living/simple_animal/hostile/alien")) image = "icons/ass/assalien.png";
        else if (ass instanceof Human) image = (ass as Human & { gender?: string }).gender === "female" ? "icons/ass/assfemale.png" : "icons/ass/assmale.png";
        else if (ass.isType("/mob/living/simple_animal/drone")) image = "icons/ass/assdrone.png";
        else break;
        this.busy = true;
        await this.pause();
        const p = world.spawn<Photo>("/obj/item/photo", this.loc);
        const toEmbed: Picture = { name: `${ass.name}'s Ass`, desc: `You see ${ass.name}'s ass on the photo.`, caption: "", w: 4, h: 4, atoms: [], mobsSeen: [], deadSeen: [], hasBlueprints: false, image };
        p.pixelX = rand(-10, 10);
        p.pixelY = rand(-10, 10);
        p.setPicture(toEmbed, true, true);
        this.toner -= 5;
        this.busy = false;
      }
    }
  }

  /** do_insertion() */
  private doInsertion(O: Item, user: Mob) {
    O.forceMove(this);
    user.toChat(`<span class='notice'>You insert ${e(O.name)} into ${e(this.name)}.</span>`);
    this.flick("photocopier1");
    this.updateUsrDialog();
  }

  /** remove_photocopy(): into the hands, unless it's a silicon taking it out */
  private removePhotocopy(O: Item, user: Mob) {
    if (!user.isType("/mob/living/silicon")) {
      O.forceMove(user.loc);
      user.putInHands(O);
    } else O.forceMove(this.dropLocation());
    user.toChat(`<span class='notice'>You take ${e(O.name)} out of ${e(this.name)}.</span>`);
  }

  override async attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (await this.defaultUnfastenWrench(user, O)) return true;
    if (O instanceof Paper) {
      if (this.copierEmpty()) {
        if (O.isType("/obj/item/paper/contract/infernal")) {
          user.toChat(`<span class='warning'>${e(this.name)} smokes, smelling of brimstone!</span>`);
          this.resistanceFlags |= FLAMMABLE;
          this.fireAct(0, 0);
        } else {
          if (!user.unequip(O)) return true;
          this.copy = O;
          this.doInsertion(O, user);
        }
      } else user.toChat(`<span class='warning'>There is already something in ${e(this.name)}!</span>`);
      return true;
    }
    if (O instanceof Photo) {
      if (this.copierEmpty()) {
        if (!user.unequip(O)) return true;
        this.photocopy = O;
        this.doInsertion(O, user);
      } else user.toChat(`<span class='warning'>There is already something in ${e(this.name)}!</span>`);
      return true;
    }
    if (O.isType("/obj/item/documents")) {
      if (this.copierEmpty()) {
        if (!user.unequip(O)) return true;
        this.doccopy = O;
        this.doInsertion(O, user);
      } else user.toChat(`<span class='warning'>There is already something in ${e(this.name)}!</span>`);
      return true;
    }
    if (O.isType("/obj/item/toner")) {
      if (this.toner <= 0) {
        if (!user.unequip(O)) return true;
        O.qdel();
        this.toner = 40;
        user.toChat(`<span class='notice'>You insert ${e(O.name)} into ${e(this.name)}.</span>`);
        this.updateUsrDialog();
      } else user.toChat("<span class='warning'>This cartridge is not yet ready for replacement! Use up the rest of the toner.</span>");
      return true;
    }
    if (O.isType("/obj/item/areaeditor/blueprints")) {
      user.toChat("<span class='warning'>The Blueprint is too large to put into the copier. You need to find something else to record the document</span>");
      return true;
    }
    return super.attackBy(O, user, params);
  }

  /** obj_break(): the toner spills */
  override objBreak() {
    super.objBreak();
    if (this.toner > 0) {
      world.spawn("/obj/effect/decal/cleanable/oil", this.getTurf());
      this.toner = 0;
    }
  }

  /** MouseDrop_T(): climb on, or put someone on */
  override async mouseDrop(target: Atom, user: Mob) {
    // Just to make sure that you can re-drag somebody onto it after they moved off.
    this.checkAss();
    if (!(target instanceof Living) || target.anchored || target.buckledTo || !this.adjacent(target) || !(user instanceof Living) || !user.canUseTopic(this, true) || target === this.ass || this.copierBlocked()) return false;
    addFingerprint(this, user);
    if (target === user) user.visibleMessage(`${e(user.name)} starts climbing onto the photocopier!`, "<span class='notice'>You start climbing onto the photocopier...</span>");
    else user.visibleMessage(`<span class='warning'>${e(user.name)} starts putting ${e(target.name)} onto the photocopier!</span>`, `<span class='notice'>You start putting ${e(target.name)} onto the photocopier...</span>`);
    if (await user.doAfter(2000, this)) {
      // check if the photocopier/target still exists.
      if (target.destroyed || this.destroyed || !this.adjacent(target)) return true;
      if (target === user) user.visibleMessage(`${e(user.name)} climbs onto the photocopier!`, "<span class='notice'>You climb onto the photocopier.</span>");
      else user.visibleMessage(`<span class='warning'>${e(user.name)} puts ${e(target.name)} onto the photocopier!</span>`, `<span class='notice'>You put ${e(target.name)} onto the photocopier.</span>`);
      target.forceMove(this.dropLocation());
      this.ass = target;
      if (this.photocopy) {
        this.photocopy.forceMove(this.dropLocation());
        this.visibleMessage(`<span class='warning'>${e(this.photocopy.name)} is shoved out of the way by ${e(this.ass.name)}!</span>`);
        this.photocopy = null;
      } else if (this.copy) {
        this.copy.forceMove(this.dropLocation());
        this.visibleMessage(`<span class='warning'>${e(this.copy.name)} is shoved out of the way by ${e(this.ass.name)}!</span>`);
        this.copy = null;
      }
    }
    this.updateUsrDialog();
    return true;
  }

  /** check_ass(): someone still on it, and bare if they're human */
  checkAss(): boolean {
    if (!this.ass) return false;
    if (this.ass.loc !== this.loc) {
      this.ass = null;
      this.updateUsrDialog();
      return false;
    }
    if (this.ass instanceof Human) return !this.ass.getSlot("w_uniform") && !this.ass.getSlot("wear_suit");
    return true;
  }

  copierBlocked(): boolean {
    if (this.destroyed || !this.loc) return false;
    if (this.loc.density) return true;
    return this.loc.contents.some((AM) => AM !== this && AM.density);
  }

  /** copier_empty(): documents don't count, so a paper can go in on top of them */
  copierEmpty(): boolean {
    return !(this.copy || this.photocopy || this.checkAss());
  }
}

/** /obj/item/documents/photocopy: nobody will notice they aren't the originals... right? */
export class DocumentsPhotocopy extends Item {
  override type = "/obj/item/documents/photocopy";
  forgedseal: string | null = null;
  copyType: string | null = null;

  /** New(loc, copy): what it's a copy of, all the way back to the original */
  copyFrom(copy: Item) {
    this.copyType = copy instanceof DocumentsPhotocopy ? copy.copyType : copy.type;
  }

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (O instanceof Crayon && (O.isType("/obj/item/toy/crayon/red") || O.isType("/obj/item/toy/crayon/blue"))) {
      if (this.forgedseal) user.toChat(`<span class='warning'>You have already forged a seal on ${e(this.name)}!</span>`);
      else {
        this.name = `${O.itemColor} secret documents`;
        this.iconState = `docs_${O.itemColor}`;
        this.forgedseal = O.itemColor;
        user.toChat(`<span class='notice'>You forge the official seal with a ${O.itemColor} crayon. No one will notice... right?</span>`);
        this.updateIcon();
      }
      return true;
    }
    return super.attackBy(O, user, params);
  }
}

registerType("/obj/machinery/photocopier", Photocopier);
registerType("/obj/item/documents/photocopy", DocumentsPhotocopy);
