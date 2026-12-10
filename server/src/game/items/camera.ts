// Cameras, film and photos (modules/photography: camera.dm, camera_image_capturing.dm, _pictures.dm, film.dm,
// other.dm, photo.dm). A picture keeps how everything in frame looked, and the client paints it; there is no
// server-side image to scale down for the photo's icon or to log to disk.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { flashLightingFx } from "./flash";
import { prompts } from "../input";
import { addVerb } from "../verbs";
import { aAn, pick, pTheyre } from "../util";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { cameranet } from "../silicon/cameranet";
import { HoloRecord, type Holodisk } from "../silicon/holopad";

const CAMERA_PICTURE_SIZE_HARD_LIMIT = 21;
/** suicide_act()'s damage type */
const OXYLOSS = 1 << 3;
const MAX_NAME_LEN = 42;

/** see_ghosts: whether the camera's pictures show ghosts */
export enum CameraSeeGhosts {
  None = 0,
  Basic = 1,
  Orbit = 2,
}

/** One thing in a picture, as it looked, by its tile in the frame */
export interface PictureAtom {
  x: number;
  y: number;
  icon: string;
  state: string;
  dir: number;
  color?: string;
  alpha?: number;
  px?: number;
  py?: number;
  layer: number;
  overlays?: { icon: string; state: string; color?: string; dir?: number }[];
}

/** /datum/picture */
export interface Picture {
  /** picture_name */
  name: string;
  /** picture_desc */
  desc: string;
  caption: string;
  /** The frame in tiles (psize_x and psize_y over the icon size) */
  w: number;
  h: number;
  /** picture_image: what's in it */
  atoms: PictureAtom[];
  /** mobs_seen and dead_seen: the ids of the mobs in frame, and of those dead */
  mobsSeen: number[];
  deadSeen: number[];
  /** The station blueprints were in frame (they count for the blueprints theft objective) */
  hasBlueprints: boolean;
  /** A picture_image that is a whole picture of its own (the photocopier's icons/ass/*.png), not atoms in frame */
  image?: string;
  /** Copy(greyscale): MapColors to shades of grey */
  greyscale?: boolean;
}

/** /datum/picture/Copy(): name, description, image, size and blueprints; no caption, and nobody seen */
export function copyPicture(P: Picture, greyscale = false): Picture {
  return { name: P.name, desc: P.desc, caption: "", w: P.w, h: P.h, atoms: P.atoms.map((a) => ({ ...a })), mobsSeen: [], deadSeen: [], hasBlueprints: P.hasBlueprints, image: P.image, greyscale: greyscale || P.greyscale };
}

/** get_photo_description() */
function photoDescription(M: Mob, camera: Camera): string | null {
  if (M instanceof Observer) return !M.invisibility || camera.seeGhosts ? "You can also see a g-g-g-g-ghooooost!" : null;
  if (!(M instanceof Living)) return "a ... thing?";
  const held = M.held.filter((I): I is Item => !!I);
  let holding = "";
  held.forEach((I, i) => {
    if (!holding) holding += `They are holding ${aAn(I.name)}`;
    else if (i === M.held.length - 1) holding += `, and ${aAn(I.name)}.`;
    else holding += `, ${aAn(I.name)}`;
  });
  holding += ".";
  return `You can also see ${M.name} on the photo${M.health < M.maxHealth * 0.75 ? ", looking a bit hurt" : ""}${holding ? `. ${holding}` : "."}.`;
}

/** /obj/item/camera */
export class Camera extends Item {
  override type = "/obj/item/camera";
  flashEnabled = true;
  stateOn = "camera";
  stateOff = "camera_off";
  picturesMax = 10;
  picturesLeft = 10;
  on = true;
  cooldown = 64;
  /** Don't take pictures while the last is still being made */
  blending = false;
  seeGhosts = CameraSeeGhosts.None;
  disk: Holodisk | null = null;
  customSound: string | null = null;
  silent = false;
  pictureSizeX = 2;
  pictureSizeY = 2;
  pictureSizeXMin = 1;
  pictureSizeYMin = 1;
  pictureSizeXMax = 4;
  pictureSizeYMax = 4;
  canCustomise = true;
  defaultPictureName: string | null = null;

  /** attack_self(): the disk out of the back */
  override attackSelf(user: Mob) {
    if (!this.disk) return;
    user.toChat(`<span class='notice'>You eject ${e(this.disk.name)} out the back of ${e(this.name)}.</span>`);
    user.putInHands(this.disk);
    this.disk = null;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Alt-click to change its focusing, allowing you to set how big of an area it will capture.</span>");
    l.push(`It has ${this.picturesLeft} photos left.`);
    return l;
  }

  /** adjust_zoom() */
  async adjustZoom(user: Mob) {
    const desiredX = (await prompts.num(user, "Zoom", `How high do you want the camera to shoot, between ${this.pictureSizeXMin} and ${this.pictureSizeXMax}?`)) ?? 0;
    const desiredY = (await prompts.num(user, "Zoom", `How wide do you want the camera to shoot, between ${this.pictureSizeYMin} and ${this.pictureSizeYMax}?`)) ?? 0;
    const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
    this.pictureSizeX = Math.min(clamp(desiredX, this.pictureSizeXMin, this.pictureSizeXMax), CAMERA_PICTURE_SIZE_HARD_LIMIT);
    this.pictureSizeY = Math.min(clamp(desiredY, this.pictureSizeYMin, this.pictureSizeYMax), CAMERA_PICTURE_SIZE_HARD_LIMIT);
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || user.incapacitated() || !user.adjacent(this)) return;
    void this.adjustZoom(user);
  }

  /** attack(): it doesn't hit anyone */
  override attack(_target: Mob, _user: Mob) {
    return true;
  }

  override attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/camera_film")) {
      if (this.picturesLeft) {
        user.toChat(`<span class='notice'>${e(this.name)} still has some film in it!</span>`);
        return true;
      }
      if (!user.unequip(I)) return true;
      user.toChat(`<span class='notice'>You insert ${e(I.name)} into ${e(this.name)}.</span>`);
      I.qdel();
      this.picturesLeft = this.picturesMax;
      return true;
    }
    if (I.isType("/obj/item/disk/holodisk")) {
      if (!this.disk) {
        if (!user.transferItemTo(I, this)) {
          user.toChat(`<span class='warning'>${e(I.name)} is stuck to your hand!</span>`);
          return true;
        }
        user.toChat(`<span class='notice'>You slide ${e(I.name)} into the back of ${e(this.name)}.</span>`);
        this.disk = I as Holodisk;
      } else user.toChat(`<span class='warning'>There's already a disk inside ${e(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(I, user);
  }

  /** can_target(): ready, loaded, and the target in sight */
  canTarget(target: Atom, user: Atom) {
    if (!this.on || this.blending || !this.picturesLeft) return false;
    const T = target.getTurf();
    if (!T) return false;
    const mob = user as Mob;
    if (user.isType("/mob")) {
      if (mob.isType("/mob/living/silicon/ai") && !cameranet.checkTurfVis(T)) return false;
      if (mob.client && !world.inView(mob, T)) return false;
      if (!world.inView(mob, T)) return false;
    } else if (!world.inView(user, T)) return false;
    return true;
  }

  /** afterattack(): a holodisk inside records whoever it's pointed at (and nothing else), then the picture */
  override afterAttack(target: Atom, user: Mob, proximity = false) {
    if (this.disk) {
      if (!target.isType("/mob")) {
        user.toChat("<span class='warning'>Invalid holodisk target.</span>");
        return;
      }
      this.disk.record = new HoloRecord();
      this.disk.record.callerName = target.name;
      this.disk.record.setCallerImage(target as Mob);
    }
    if (!this.canTarget(target, user)) return;
    this.on = false;
    const realCooldown = (user as Living).hasTrait?.(Trait.Photographer) ? this.cooldown * 0.5 : this.cooldown;
    this.addTimer(() => this.cooldownDone(), realCooldown);
    this.iconState = this.stateOff;
    void this.captureImage(target, user, proximity, this.pictureSizeX - 1, this.pictureSizeY - 1);
  }

  /** cooldown(): ready again once the last picture is made */
  cooldownDone() {
    this.iconState = this.stateOn;
    this.on = true;
  }

  /** show_picture(): a look at a picture, as a photo that's gone again */
  showPicture(user: Mob, selection: Picture) {
    const P = newPhoto(this, selection);
    P.show(user);
    user.toChat(P.desc ?? "");
    P.qdel();
  }

  /** captureimage(): every visible turf in a box around the target, the mobs on them described */
  async captureImage(target: Atom, user: Mob, proximity = false, sizeX = 1, sizeY = 1) {
    if (this.flashEnabled) flashLightingFx(this, 8);
    this.blending = true;
    const targetTurf = target.getTurf();
    if (!targetTurf) {
      this.blending = false;
      return false;
    }
    sizeX = Math.min(Math.max(sizeX, 0), CAMERA_PICTURE_SIZE_HARD_LIMIT);
    sizeY = Math.min(Math.max(sizeY, 0), CAMERA_PICTURE_SIZE_HARD_LIMIT);
    const desc: string[] = [`This is a photo of an area of ${sizeX + 1} meters by ${sizeY + 1} meters.`];
    const mobsSpotted: Mob[] = [];
    const deadSpotted: Mob[] = [];
    const aiUser = user.isType("/mob/living/silicon/ai");
    const viewr = 7 + Math.max(sizeX, sizeY);
    const viewc: Atom = user.client ? user.eye ?? user : target;
    const turfs: Turf[] = [];
    let blueprints = false;
    for (let y = targetTurf.y - sizeY; y <= targetTurf.y + sizeY; y++) {
      for (let x = targetTurf.x - sizeX; x <= targetTurf.x + sizeX; x++) {
        const T = world.turfAt(x, y, targetTurf.z);
        if (!T) continue;
        if (!((aiUser && cameranet.checkTurfVis(T)) || world.inView(viewc, T, viewr))) continue;
        turfs.push(T);
        for (const M of T.contents) if (M.isType("/mob")) mobsSpotted.push(M as Mob);
        if (T.contents.some((A) => A.isType("/obj/item/areaeditor/blueprints"))) blueprints = true;
      }
    }
    for (const M of mobsSpotted) {
      if (M.stat === Stat.Dead) deadSpotted.push(M);
      const d = photoDescription(M, this);
      if (d) desc.push(d);
    }
    const picture: Picture = {
      name: "picture",
      desc: desc.join(" "),
      caption: "",
      w: sizeX * 2 + 1,
      h: sizeY * 2 + 1,
      atoms: this.cameraGetIcon(turfs, targetTurf, sizeX, sizeY),
      mobsSeen: mobsSpotted.map((M) => M.id),
      deadSeen: deadSpotted.map((M) => M.id),
      hasBlueprints: blueprints,
    };
    await this.afterPicture(user, picture, proximity);
    this.blending = false;
    return true;
  }

  /** camera_get_icon(): each turf, its area's icon where it has one, and everything visible on it, by layer */
  private cameraGetIcon(turfs: Turf[], center: Turf, sizeX: number, sizeY: number): PictureAtom[] {
    const out: PictureAtom[] = [];
    const add = (A: Atom, T: Turf) => {
      const ap = A.appearance();
      if (!ap.icon) return;
      out.push({
        x: T.x - center.x + sizeX,
        y: T.y - center.y + sizeY,
        icon: ap.icon,
        state: ap.state ?? "",
        dir: ap.dir ?? 2,
        color: ap.color,
        alpha: ap.alpha,
        px: ap.px,
        py: ap.py,
        layer: ap.layer ?? 2,
        overlays: (ap.overlays ?? []).filter((o) => o.icon).map((o) => ({ icon: o.icon, state: o.state, color: o.color, dir: o.dir })),
      });
    };
    for (const T of turfs) {
      add(T, T);
      // The clones of the original's reserved block, used for all but the flattest pictures, take the area too
      if (sizeY > 0 && T.area.iconState) add(T.area, T);
      for (const A of T.contents) if (!A.invisibility || (this.seeGhosts && A instanceof Observer)) add(A, T);
    }
    if (!this.silent) this.playSound(this.customSound ?? pick(["sound/items/polaroid1.ogg", "sound/items/polaroid2.ogg"]), 75, true, -3);
    // Sorted by layer alone, keeping the order they were found in
    return out.sort((a, b) => a.layer - b.layer);
  }

  /** after_picture() */
  async afterPicture(user: Mob, picture: Picture, _proximity: boolean) {
    await this.printPicture(user, picture);
  }

  /** printpicture(): into the photographer's hands, named and captioned as they like */
  async printPicture(user: Mob, picture: Picture) {
    const p = newPhoto(this.getTurf(), picture);
    // needed because of TK
    if (!world.adjacent(this, user) && this.getTurf() !== user.getTurf() && !user.holds(this)) return;
    user.putInHands(p);
    this.picturesLeft--;
    user.toChat(`<span class='notice'>${this.picturesLeft} photos left.</span>`);
    const customise = this.canCustomise ? await prompts.alert(user, "Do you want to customize the photo?", "Customization", ["Yes", "No"]) : "No";
    if (customise === "Yes") {
      const name1 = strip(await prompts.text(user, "Name", "Set a name for this photo, or leave blank. 32 characters max.", 32));
      const desc1 = strip(await prompts.text(user, "Caption", "Set a description to add to photo, or leave blank. 128 characters max.", 128));
      const caption = strip(await prompts.text(user, "Caption", "Set a caption for this photo, or leave blank. 256 characters max.", 256));
      if (name1) picture.name = name1;
      if (desc1) picture.desc = `${desc1} - ${picture.desc}`;
      if (caption) picture.caption = caption;
    } else if (this.defaultPictureName) picture.name = this.defaultPictureName;
    p.setPicture(picture, true, true);
  }
}

/** stripped_input(): no markup */
const strip = (t: string | null) => (t ?? "").replace(/[<>]/g, "").trim();

/** A photo of a picture: new /obj/item/photo(loc, picture), named after it outright */
export function newPhoto(loc: Atom | null, picture: Picture | null) {
  const p = world.spawn<Photo>("/obj/item/photo", loc);
  if (picture) p.setPicture(picture, true, true, true);
  return p;
}

/** /obj/item/photo */
export class Photo extends Item {
  override type = "/obj/item/photo";
  picture: Picture | null = null;
  /** Written on the back */
  scribble: string | null = null;

  /** set_picture() */
  setPicture(P: Picture, setName: boolean, setDesc: boolean, nameOverride = false) {
    this.picture = P;
    if (P.caption) this.scribble = P.caption;
    if (setName && P.name) this.name = nameOverride ? P.name : `photo - ${P.name}`;
    if (setDesc && P.desc) this.desc = P.desc;
  }

  /** suicide_act(): one last look */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is taking one last look at ${e(this.name)}! It looks like ${pTheyre(user)} giving in to death!</span>`);
    const gender = (user as Mob & { gender?: string }).gender;
    if (gender === "male") user.playSound("sound/voice/human/manlaugh1.ogg", 50, true);
    else if (gender === "female") user.playSound("sound/voice/human/womanlaugh.ogg", 50, true);
    return SuicideDamage.Oxy;
  }

  override attackSelf(user: Mob) {
    user.examinate(this);
  }

  override async attackBy(P: Item, user: Mob) {
    if (P.isType("/obj/item/pen") || P.isType("/obj/item/toy/crayon")) {
      if (!(user instanceof Human || user.isType("/mob/living/silicon"))) {
        user.toChat(`<span class='notice'>You scribble illegibly on ${e(this.name)}!</span>`);
        return true;
      }
      const txt = ((await prompts.text(user, "Photo Writing", "What would you like to write on the back?", 1024)) ?? "").replace(/[<>]/g, "").slice(0, 127);
      if (user instanceof Living && !user.incapacitated() && user.adjacent(this)) this.scribble = txt;
    }
    return super.attackBy(P, user);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.holds(this) || user instanceof Observer) this.show(user);
    else l.push("<span class='warning'>You need to get closer to get a good look at this photo!</span>");
    return l;
  }

  /** show(): the picture, and what's written on the back */
  show(user: Mob) {
    if (!this.picture?.atoms.length && !this.picture?.image) {
      user.toChat(`<span class='warning'>${e(this.name)} seems to be blank...</span>`);
      return;
    }
    const p = this.picture;
    user.client?.openWindow({ id: "photo_showing", kind: "photo", title: this.name, width: 480, height: 608, data: { picture: p, scribble: this.scribble } });
  }
}

// Rename photo: in hand, or in something in hand (a clipboard)
addVerb({
  name: "renamephoto",
  label: "Rename photo",
  category: "Object",
  available: (p) => !!p.mob && heldPhoto(p.mob) !== null,
  run: async (p) => {
    const user = p.mob;
    const photo = user && heldPhoto(user);
    if (!user || !photo) return;
    const nName = ((await prompts.text(user, "Photo Labelling", "What would you like to label the photo?", 1024)) ?? "").replace(/[<>]/g, "").slice(0, MAX_NAME_LEN - 1);
    if ((photo.loc === user || photo.loc?.loc === user) && user.stat === Stat.Conscious && !user.incapacitated()) photo.name = `photo${nName ? `- '${nName}'` : ""}`;
  },
});
function heldPhoto(user: Mob): Photo | null {
  for (const I of user.held) {
    if (I instanceof Photo) return I;
    const inside = I?.contents.find((c): c is Photo => c instanceof Photo);
    if (inside) return inside;
  }
  return null;
}

registerType("/obj/item/camera", Camera);
registerType("/obj/item/photo", Photo);
