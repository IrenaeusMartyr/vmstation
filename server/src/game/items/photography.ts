// The rest of modules/photography: photo albums (the heads' ones remember their photos between rounds), picture
// frames for your wall, and the AI / cyborg cameras. Say cheese, it's for the album
import fs from "node:fs";
import path from "node:path";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { DATA } from "../../config";
import { Storage } from "./storage";
import { Photo, capture, type Picture } from "./camera";
import { Wallframe } from "../objects/wallframes";
import { Structure } from "../objects/structures";
import { AI, Cyborg, Silicon } from "../mobs/silicon";
import { addVerb } from "../verbs";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { rand } from "../util";
import { readJson } from "../../util/json";

// ---- persistence (original SSpersistence photo albums/frames) ----
const SAVE = path.join(DATA, "runtime/photo_persistence.json");
interface Saved { albums: Record<string, Picture[]>; frames: Record<string, Picture> }
let saved: Saved | null = null;
function load(): Saved {
  if (saved) return saved;
  try {
    saved = readJson(SAVE) as Saved;
  } catch {
    saved = { albums: {}, frames: {} };
  }
  saved.albums ??= {};
  saved.frames ??= {};
  return saved;
}
const albums = new Set<PhotoAlbum>();
const frames = new Set<PictureFrame>();
world.events.on("roundEnd", () => {
  if (process.env.VMSTATION_ENV === "testing") return;
  const s = load();
  for (const a of albums) if (a.persistenceId && !a.destroyed) s.albums[a.persistenceId] = a.contents.filter((c): c is Photo => c instanceof Photo && !!c.picture).map((p) => p.picture!);
  for (const f of frames) if (f.persistenceId && !f.destroyed && f.framed?.picture) s.frames[f.persistenceId] = f.framed.picture;
  try {
    fs.mkdirSync(path.dirname(SAVE), { recursive: true });
    fs.writeFileSync(SAVE, JSON.stringify(s));
  } catch (e) {
    log(LogCategory.Game, `couldn't save photo albums: ${e}`);
  }
});
function photoFrom(pic: Picture, loc: Atom | null) {
  const p = world.spawn<Photo>("/obj/item/photo", loc);
  p.setPicture(pic);
  return p;
}

// ---- photo albums ----
export class PhotoAlbum extends Storage {
  override type = "/obj/item/storage/photo_album";
  persistenceId = "";
  override applyStorageDefaults() {
    this.canHold = ["/obj/item/photo"];
    this.maxCombinedWClass = 42;
    this.storageSlots = 21;
  }
  override initialize() {
    super.initialize();
    albums.add(this);
  }
  lateInitialize() {
    // Mapped head-of-staff albums come back with last round's photos
    if (!this.persistenceId) return;
    for (const pic of load().albums[this.persistenceId] ?? []) {
      if (this.contents.length >= this.storageSlots) break;
      photoFrom(pic, this);
    }
  }
  override qdel() {
    albums.delete(this);
    super.qdel();
  }
}

// ---- picture frames ----
const photoOverlay = (p: Photo | null): Overlay[] => (p ? [{ icon: p.icon, state: p.iconState, layer: 0.1 }] : []);

export class PictureWallframe extends Wallframe {
  override type = "/obj/item/wallframe/picture";
  displayed: Photo | null = null;
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Photo) {
      if (this.displayed) return user.toChat(`<span class='notice'>${escapeHtml(this.name)} already contains a photo.</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      this.displayed = item;
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    // Pull the photo out with your other hand
    if (user.isHolding(this) && user.getActiveHeld() !== this && this.displayed) {
      const p = this.displayed;
      this.displayed = null;
      user.putInHands(p);
      user.toChat(`<span class='notice'>You carefully remove the photo from ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackHand(user);
  }
  override attackSelf(user: Mob) {
    if (this.displayed) this.displayed.show(user);
    else user.toChat(`<span class='notice'>${escapeHtml(this.name)} is empty.</span>`);
  }
  override buildOverlays() {
    return photoOverlay(this.displayed);
  }
  override afterAttach(made: Atom) {
    if (!(made instanceof PictureFrame) || !this.displayed) return;
    made.setPhoto(this.displayed);
    this.displayed = null;
  }
}

export class PictureFrame extends Structure {
  override type = "/obj/structure/sign/picture_frame";
  framed: Photo | null = null;
  persistenceId = "";
  canDecon = true;
  /** Initialize(mapload, dir, building): built from a wall frame */
  building = false;
  override initialize() {
    super.initialize();
    if (this.building) {
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -30 : 30;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -30 : 30) : 0;
    }
    frames.add(this);
  }
  lateInitialize() {
    const pic = this.persistenceId ? load().frames[this.persistenceId] : null;
    if (pic && !this.framed) this.setPhoto(photoFrom(pic, null));
  }
  override qdel() {
    frames.delete(this);
    super.qdel();
  }
  setPhoto(p: Photo | null) {
    if (p) p.forceMove(this);
    this.framed = p;
    this.updateIcon();
  }
  override buildOverlays() {
    return photoOverlay(this.framed);
  }
  override examine(user: Mob) {
    if (this.framed && user.adjacent(this)) {
      this.framed.show(user);
      return [`That's ${escapeHtml(this.name)}.`];
    }
    return super.examine(user);
  }
  override async attackBy(item: Item, user: Mob) {
    if (this.canDecon && (item.isTool("screwdriver") || item.isTool("wrench"))) {
      user.toChat(`<span class='notice'>You start unsecuring ${escapeHtml(this.name)}...</span>`);
      if (!(await user.doAfter(30, this))) return true;
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      user.toChat(`<span class='notice'>You unsecure ${escapeHtml(this.name)}.</span>`);
      const f = world.spawn<PictureWallframe>("/obj/item/wallframe/picture", user.getTurf());
      if (this.framed) {
        this.framed.forceMove(f);
        f.displayed = this.framed;
        this.framed = null;
        f.updateIcon();
      }
      this.qdel();
      return true;
    }
    if (item.isTool("wirecutter") && this.framed) {
      const p = this.framed;
      this.setPhoto(null);
      p.forceMove(user.getTurf());
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} cuts away ${escapeHtml(p.name)} from ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    if (item instanceof Photo) {
      if (this.framed) return user.toChat(`<span class='notice'>${escapeHtml(this.name)} already contains a photo.</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      this.setPhoto(item);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.framed) return this.framed.show(user), true;
    return super.attackHand(user);
  }
}

// ---- silicon cameras: the AI's image library, borgs upload to it ----
interface Library { mode: boolean; pics: Picture[] }
const libraries = new WeakMap<Silicon, Library>();
const lib = (s: Silicon) => libraries.get(s) ?? (libraries.set(s, { mode: false, pics: [] }), libraries.get(s)!);
/** Original connected_ai: borgs here just sync to whichever AI is up */
const borgAI = () => [...world.mobs].find((m): m is AI => m instanceof AI && m.stat !== Stat.Dead) ?? null;
/** Where a silicon's photos actually live */
export function siliconLibrary(s: Silicon) {
  if (s instanceof Cyborg) {
    const ai = borgAI();
    if (ai) return lib(ai);
  }
  return lib(s);
}

// In camera mode the AI's, a cyborg's or a pAI's click takes a picture, and camera_mode_off() (called with no user,
// so it says nothing) ends the mode
Silicon.cameraModeClick = (mob, target) => {
  const l = lib(mob);
  if (!l.mode) return false;
  l.mode = false;
  const from = mob instanceof AI ? mob.aiEye ?? mob : mob;
  const t = target.getTurf(), f = from.getTurf();
  if (!t || !f || t.z !== f.z || Math.max(Math.abs(t.x - f.x), Math.abs(t.y - f.y)) > 7) return true;
  const pic = capture(mob, target, 1, from);
  if (!pic) return true;
  const store = siliconLibrary(mob);
  pic.name = `Image ${store.pics.length + 1} (taken by ${mob.name})`;
  store.pics.push(pic);
  mob.playSound(Math.random() < 0.5 ? "sound/items/polaroid1.ogg" : "sound/items/polaroid2.ogg", 30, true);
  mob.toChat(mob instanceof Cyborg && store !== lib(mob) ? "<span class='unconscious'>Image recorded and saved to remote database</span>" : "<span class='unconscious'>Image recorded</span>");
  log(LogCategory.Game, `${mob.ckey} (silicon) took a photo at ${t.x},${t.y},${t.z}`);
  return true;
};

const isSilicon = (p: { mob: Mob | null }) => p.mob instanceof AI || p.mob instanceof Cyborg;
const pickImage = (p: { mob: Mob | null; openWindow(w: unknown): void }, verb: string) => {
  const s = p.mob as Silicon;
  const pics = siliconLibrary(s).pics;
  if (!pics.length) return void s.toChat("<span class='boldannounce'>No images saved</span>");
  p.openWindow({ id: `picker:${verb}`, kind: "picker", title: "Select image", width: 300, height: 360, data: { verb, arg: "n", options: pics.map((x, i) => ({ id: String(i), name: x.name })) } });
};
/** toggle_camera_mode(): the next click takes a picture */
export function toggleSiliconCameraMode(s: Silicon) {
  const l = lib(s);
  l.mode = !l.mode;
  s.toChat(`<B>Camera Mode ${l.mode ? "activated" : "deactivated"}</B>`);
}
/** viewpictures(): pick one of the stored images to look at */
export function viewSiliconPictures(s: Silicon) {
  const p = s.client;
  if (!p) return;
  const pics = siliconLibrary(s).pics;
  if (!pics.length) return void s.toChat("<span class='boldannounce'>No images saved</span>");
  p.openWindow({ id: "picker:siliconpictures", kind: "picker", title: "Select image", width: 300, height: 360, data: { ui: "siliconpictures", action: "view", arg: "n", options: pics.map((x, i) => ({ id: String(i), name: x.name })) } });
}
registerUI("siliconpictures", (p, action, params) => {
  if (action !== "view" || !(p.mob instanceof Silicon)) return;
  const pic = siliconLibrary(p.mob).pics[Number(params.n)];
  if (pic) p.openWindow({ id: "siliconphoto", kind: "photo", title: pic.name, width: Math.max(220, pic.w * 64 + 30), height: pic.h * 64 + 110, data: { picture: pic } });
});
addVerb({
  name: "siliconcameramode",
  label: "Take Image",
  category: "Silicon Commands",
  available: isSilicon,
  run: (p) => toggleSiliconCameraMode(p.mob as Silicon),
});
addVerb({
  name: "siliconviewimages",
  label: "View Images",
  category: "Silicon Commands",
  available: isSilicon,
  run: (p, args) => {
    const s = p.mob as Silicon;
    if (args.n === undefined) return pickImage(p, "siliconviewimages");
    const pic = siliconLibrary(s).pics[Number(args.n)];
    if (pic) p.openWindow({ id: "siliconphoto", kind: "photo", title: pic.name, width: Math.max(220, pic.w * 64 + 30), height: pic.h * 64 + 110, data: { picture: pic } });
  },
});
addVerb({
  name: "silicondeleteimage",
  label: "Delete Image",
  category: "Silicon Commands",
  available: isSilicon,
  run: (p, args) => {
    const s = p.mob as Silicon;
    if (args.n === undefined) return pickImage(p, "silicondeleteimage");
    const pics = siliconLibrary(s).pics;
    const i = Number(args.n);
    if (pics[i]) pics.splice(i, 1);
  },
});
addVerb({
  name: "borgprintimage",
  label: "Print Image",
  category: "Silicon Commands",
  available: (p) => p.mob instanceof Cyborg,
  run: (p, args) => {
    const b = p.mob as Cyborg & { toner?: number };
    if (b.stat === Stat.Dead) return;
    b.toner ??= 40;
    if (b.toner < 20) return void b.toChat("<span class='warning'>Insufficent toner to print image.</span>");
    if (args.n === undefined) return pickImage(p, "borgprintimage");
    const pic = siliconLibrary(b).pics[Number(args.n)];
    if (!pic) return void b.toChat("<span class='warning'>Invalid Image.</span>");
    const photo = photoFrom(pic, b.getTurf());
    photo.pixelX = rand(-10, 10);
    photo.pixelY = rand(-10, 10);
    b.toner -= 2; // All fun allowed
    b.visibleMessage(`${escapeHtml(b.name)} spits out a photograph from a narrow slot on its chassis.`);
    b.toChat("<span class='notice'>You print a photograph.</span>");
  },
});

registerType("/obj/item/storage/photo_album", PhotoAlbum);
registerType("/obj/item/wallframe/picture", PictureWallframe);
registerType("/obj/structure/sign/picture_frame", PictureFrame);
