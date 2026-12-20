// The rest of modules/photography: photo albums (album.dm; the heads' ones keep their photos between rounds),
// picture frames (frame.dm), and the cameras inside silicons (silicon_camera.dm): the AI's, a pAI's and a cyborg's,
// whose pictures go to its AI's camera while it has one
import fs from "node:fs";
import path from "node:path";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { DATA } from "../../config";
import { Storage } from "./storage";
import { Camera, Photo, newPhoto, type Picture } from "./camera";
import { Wallframe } from "../objects/wallframes";
import { Sign } from "../objects/signs";
import { Cyborg } from "../mobs/silicon";
import { addVerb } from "../verbs";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { pick, rand } from "../util";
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
world.events.on("collectData", () => {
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
/** load_photo_from_disk() */
const photoFrom = (pic: Picture, loc: Atom | null) => newPhoto(loc, pic);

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
  override destroy() {
    albums.delete(this);
    super.destroy();
  }
}

// ---- picture frames ----
/** update_icon(): the photo shown in the frame */
const photoOverlay = (p: Photo | null): Overlay[] => (p ? [{ icon: p.icon, state: p.iconState, layer: 0.1 }] : []);

/** /obj/item/wallframe/picture */
export class PictureWallframe extends Wallframe {
  override type = "/obj/item/wallframe/picture";
  displayed: Photo | null = null;

  override attackBy(I: Item, user: Mob) {
    if (I instanceof Photo) {
      if (!this.displayed) {
        if (!user.transferItemTo(I, this)) return true;
        this.displayed = I;
        this.updateIcon();
      } else user.toChat(`<span class=notice>${escapeHtml(this.name)} already contains a photo.</span>`);
    }
    return this.destroyed || super.attackBy(I, user);
  }

  /** attack_hand(): from the other hand, a photo comes out */
  override attackHand(user: Mob) {
    if (user.getInactiveHeld() !== this) return super.attackHand(user);
    const inside = this.contents.filter((c): c is Item => c instanceof Item);
    if (inside.length) {
      user.putInHands(pick(inside));
      user.toChat(`<span class='notice'>You carefully remove the photo from ${escapeHtml(this.name)}.</span>`);
      this.displayed = null;
      this.updateIcon();
    }
    return true;
  }

  override attackSelf(user: Mob) {
    user.examinate(this);
  }

  override examine(user: Mob) {
    if (user.isHolding(this) && this.displayed) {
      this.displayed.show(user);
      return [];
    }
    return super.examine(user);
  }

  override buildOverlays() {
    return photoOverlay(this.displayed);
  }

  override afterAttach(O: Atom) {
    super.afterAttach(O);
    if (!(O instanceof PictureFrame)) return;
    if (this.displayed) O.framed = this.displayed;
    const inside = this.contents.filter((c): c is Item => c instanceof Item);
    if (inside.length) pick(inside).forceMove(O);
    O.updateIcon();
  }
}

/** /obj/structure/sign/picture_frame */
export class PictureFrame extends Sign {
  override type = "/obj/structure/sign/picture_frame";
  framed: Photo | null = null;
  persistenceId = "";
  canDecon = true;
  /** Initialize(mapload, dir, building): built from a wall frame */
  building = false;

  override initialize() {
    super.initialize();
    frames.add(this);
    if (this.building) {
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -30 : 30;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -30 : 30) : 0;
    }
  }

  lateInitialize() {
    const pic = this.persistenceId ? load().frames[this.persistenceId] : null;
    if (pic) this.loadFrom(pic);
  }

  /** load_from_id(): a photo from the records, the old one dropped */
  loadFrom(pic: Picture) {
    const P = photoFrom(pic, this);
    if (this.framed) this.framed.forceMove(this.getTurf());
    this.framed = P;
    this.updateIcon();
  }

  override destroy() {
    frames.delete(this);
    super.destroy();
  }

  override buildOverlays() {
    return photoOverlay(this.framed);
  }

  override examine(user: Mob) {
    if (user.adjacent(this) && this.framed) {
      this.framed.show(user);
      return [];
    }
    return super.examine(user);
  }

  override async attackBy(I: Item, user: Mob) {
    if (this.canDecon && (I.isTool("screwdriver") || I.isTool("wrench"))) {
      user.toChat(`<span class='notice'>You start unsecuring ${escapeHtml(this.name)}...</span>`);
      if (await I.useTool(this, user, 3000, 50)) {
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        user.toChat(`<span class='notice'>You unsecure ${escapeHtml(this.name)}.</span>`);
        this.deconstruct(true);
      }
    } else if (I.isTool("wirecutter") && this.framed) {
      this.framed.forceMove(this.getTurf());
      this.framed = null;
      // The frame's already empty by the time it says what was cut away
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} cuts away  from ${escapeHtml(this.name)}!</span>`);
      this.updateIcon();
      return true;
    } else if (I instanceof Photo) {
      if (!this.framed) {
        if (!user.transferItemTo(I, this)) return true;
        this.framed = I;
        this.updateIcon();
      } else user.toChat(`<span class=notice>${escapeHtml(this.name)} already contains a photo.</span>`);
    }
    return this.destroyed || super.attackBy(I, user);
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    this.framed?.show(user);
    return true;
  }

  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const F = world.spawn<PictureWallframe>("/obj/item/wallframe/picture", this.loc);
      if (this.framed) {
        F.displayed = this.framed;
        this.framed = null;
      }
      const inside = this.contents.filter((c): c is Item => c instanceof Item);
      if (inside.length) pick(inside).forceMove(F);
      F.updateIcon();
    }
    super.deconstruct(disassembled);
  }
}

// ---- the cameras inside silicons ----

/** /obj/item/camera/siliconcam: pictures kept, not printed */
export class SiliconCamera extends Camera {
  override type = "/obj/item/camera/siliconcam";
  inCameraMode = false;
  /** stored: its pictures, in the order taken */
  readonly stored: Picture[] = [];

  /** The silicon it's in */
  protected get owner(): Mob | null {
    return this.loc?.isType("/mob/living/silicon") ? (this.loc as Mob) : null;
  }

  toggleCameraMode(user: Mob | null) {
    if (this.inCameraMode) this.cameraModeOff(user);
    else this.cameraModeOn(user);
  }

  cameraModeOff(user: Mob | null) {
    this.inCameraMode = false;
    user?.toChat("<B>Camera Mode deactivated</B>");
  }

  cameraModeOn(user: Mob | null) {
    this.inCameraMode = true;
    user?.toChat("<B>Camera Mode activated</B>");
  }

  /** selectpicture(): one by name (pictures sharing a name are one choice, the last of them) */
  async selectPicture(user: Mob): Promise<Picture | null> {
    if (!this.stored.length) {
      user.toChat("<span class='boldannounce'>No images saved</span>");
      return null;
    }
    const byName = new Map<string, Picture>();
    for (const p of this.stored) byName.set(p.name, p);
    const find = await prompts.choose(user, "Select image", [...this.stored.map((p) => p.name)]);
    return find ? byName.get(find) ?? null : null;
  }

  async viewPictures(user: Mob) {
    const selection = await this.selectPicture(user);
    if (selection) this.showPicture(user, selection);
  }

  /** Stored rather than printed, once taken */
  keep(picture: Picture) {
    if (!this.stored.includes(picture)) this.stored.push(picture);
  }
}

/** /obj/item/camera/siliconcam/ai_camera: numbered from naught */
export class AICamera extends SiliconCamera {
  override type = "/obj/item/camera/siliconcam/ai_camera";

  override async afterPicture(user: Mob, picture: Picture) {
    picture.name = `Image ${this.stored.length} (taken by ${this.loc?.name ?? ""})`;
    this.keep(picture);
    user.toChat("<span class='unconscious'>Image recorded</span>");
  }
}

/** /obj/item/camera/siliconcam/robot_camera: saved to its AI's camera, else its own until it syncs */
export class RobotCamera extends SiliconCamera {
  override type = "/obj/item/camera/siliconcam/robot_camera";
  printcost = 2;

  private get connectedAICamera(): SiliconCamera | null {
    const C = this.owner;
    const ai = C instanceof Cyborg ? C.connectedAi : null;
    return ai?.aicamera instanceof SiliconCamera ? ai.aicamera : null;
  }

  override async afterPicture(user: Mob, picture: Picture) {
    const aiCamera = this.connectedAICamera;
    if (aiCamera) {
      picture.name = `Image ${aiCamera.stored.length} (taken by ${this.loc?.name ?? ""})`;
      aiCamera.keep(picture);
      user.toChat("<span class='unconscious'>Image recorded and saved to remote database</span>");
    } else {
      picture.name = `Image ${this.stored.length} (taken by ${this.loc?.name ?? ""})`;
      this.keep(picture);
      user.toChat("<span class='unconscious'>Image recorded and saved to local storage. Upload will happen automatically if unit is lawsynced.</span>");
    }
  }

  override async selectPicture(user: Mob) {
    const R = this.owner;
    const aiCamera = this.connectedAICamera;
    if (R instanceof Cyborg && aiCamera) {
      pictureSync(R);
      return aiCamera.selectPicture(user);
    }
    return super.selectPicture(user);
  }

  /** borgprint(): a photo out of a slot in the chassis, for toner */
  async borgPrint(user: Mob) {
    const C = this.owner;
    if (!(C instanceof Cyborg) || C.toner < 20) {
      user.toChat("<span class='warning'>Insufficent toner to print image.</span>");
      return;
    }
    const selection = await this.selectPicture(user);
    if (!selection) {
      user.toChat("<span class='warning'>Invalid Image.</span>");
      return;
    }
    const p = newPhoto(C.loc, selection);
    p.pixelX = rand(-10, 10);
    p.pixelY = rand(-10, 10);
    // All fun allowed
    C.toner -= this.printcost;
    this.visibleMessage(`${escapeHtml(C.name)} spits out a photograph from a narrow slot on its chassis.`);
    user.toChat("<span class='notice'>You print a photograph.</span>");
  }
}

/** picturesync(): a cyborg's pictures and its AI's, each given the other's */
export function pictureSync(R: Cyborg) {
  const own = R.aicamera instanceof SiliconCamera ? R.aicamera : null;
  const theirs = R.connectedAi?.aicamera instanceof SiliconCamera ? R.connectedAi.aicamera : null;
  if (!own || !theirs) return;
  for (const p of own.stored) if (!theirs.stored.includes(p)) theirs.stored.push(p);
  for (const p of theirs.stored) if (!own.stored.includes(p)) own.stored.push(p);
}

world.events.on("cyborgPictureSync", pictureSync);

// Print Image: a cyborg's verb
addVerb({
  name: "borgprinting",
  label: "Print Image",
  category: "Robot Commands",
  available: (p) => p.mob instanceof Cyborg && p.mob.aicamera instanceof RobotCamera,
  run: (p) => {
    const user = p.mob;
    if (!(user instanceof Cyborg) || user.stat === Stat.Dead || !(user.aicamera instanceof RobotCamera)) return;
    void user.aicamera.borgPrint(user);
  },
});

registerType("/obj/item/storage/photo_album", PhotoAlbum);
registerType("/obj/item/wallframe/picture", PictureWallframe);
registerType("/obj/structure/sign/picture_frame", PictureFrame);
registerType("/obj/item/camera/siliconcam", SiliconCamera);
registerType("/obj/item/camera/siliconcam/ai_camera", AICamera);
registerType("/obj/item/camera/siliconcam/robot_camera", RobotCamera);
