// Gondolas (simple_animal/friendly/gondola.dm) and the gondola delivery pod (modules/cargo/gondolapod.dm). A gondola
// is drawn from a random body, eyes and moustache, and is silent. A gondola-styled supply pod lands as a living
// gondolapod carrying the delivery in its belly, which it lets out when its pod opens (or, with a player in it, when
// they choose to)
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../../engine/registry";
import type { Mob } from "../../../engine/mob";
import { PetAnimal } from "./pets";
import { addVerb } from "../../verbs";
import { pick } from "../../util";
import type { SupplyPod } from "../../cargo/supplypod";

/** GONDOLA_HEIGHT, GONDOLA_COLOR, GONDOLA_MOUSTACHE, GONDOLA_EYES */
const GONDOLA_HEIGHTS = ["gondola_body_long", "gondola_body_medium", "gondola_body_short"] as const;
const GONDOLA_COLORS = ["A87855", "915E48", "683E2C"] as const;
const GONDOLA_MOUSTACHES = ["gondola_moustache_large", "gondola_moustache_small"] as const;
const GONDOLA_EYES = ["gondola_eyes_close", "gondola_eyes_far"] as const;
/** How far the face moves down on the shorter bodies */
const FACE_OFFSETS: Record<string, number> = { gondola_body_medium: -4, gondola_body_short: -8 };

export class Gondola extends PetAnimal {
  override type = "/mob/living/simple_animal/pet/gondola";
  private gondolaOverlays: Overlay[] = [];

  override initialize() {
    super.initialize();
    if (!(this instanceof GondolaPod)) this.createGondola();
  }

  /** CreateGondola(): a random body, coloured, with the face moved to fit its height */
  private createGondola(): void {
    this.iconState = "";
    this.iconLiving = "";
    const height = pick(GONDOLA_HEIGHTS);
    const faceY = FACE_OFFSETS[height] ?? 0;
    this.gondolaOverlays = [
      { icon: this.icon, state: height, color: `#${pick(GONDOLA_COLORS)}`, layer: 0.1 },
      { icon: this.icon, state: pick(GONDOLA_EYES), py: faceY, layer: 0.2 },
      { icon: this.icon, state: pick(GONDOLA_MOUSTACHES), py: faceY, layer: 0.3 },
    ];
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), ...this.gondolaOverlays];
  }

  /** Gondolas are the silent walker */
  override isVocal(): boolean {
    return false;
  }
}
registerType("/mob/living/simple_animal/pet/gondola", Gondola);

export class GondolaPod extends Gondola {
  override type = "/mob/living/simple_animal/pet/gondola/gondolapod";
  opened = false;
  linkedPod: SupplyPod | null = null;

  /** Initialize(mapload, pod): the pod it belongs to, whose name it takes */
  linkTo(pod: SupplyPod): void {
    this.linkedPod = pod;
    this.name = pod.name;
  }

  override updateIcon(): void {
    this.iconState = this.opened ? "gondolapod_open" : "gondolapod";
    super.updateIcon();
  }

  /** deliver(): the Release Contents verb */
  deliver(): void {
    this.linkedPod?.open(this, false, true);
  }

  override examine(user: Mob): string[] {
    const l = super.examine(user);
    if (this.contents.length) l.push("<span class='notice'>It looks like it hasn't made its delivery yet.</b></span>");
    else l.push("<span class='notice'>It looks like it has already made its delivery.</b></span>");
    return l;
  }

  /** check(): the Count Contents verb */
  check(): void {
    const total = this.contents.length;
    if (total) this.toChat(`<span class='notice'>You detect ${total} object${total === 1 ? "" : "s"} within your incredibly vast belly.</span>`);
    else this.toChat("<span class='notice'>A closer look inside yourself reveals... nothing.</span>");
  }

  setOpened(): void {
    this.opened = true;
    this.updateIcon();
    this.addTimer(() => this.setClosed(), 5000);
  }

  setClosed(): void {
    this.opened = false;
    this.updateIcon();
  }

  /** death(): deleting the pod was meant to dump the delivery, but the pod opens itself, not the gondola */
  override death(gibbed = false) {
    this.linkedPod?.qdel();
    this.qdel();
    super.death(gibbed);
  }
}
registerType("/mob/living/simple_animal/pet/gondola/gondolapod", GondolaPod);

addVerb({ name: "gondola_deliver", label: "Release Contents", category: "Gondola", available: (p) => p.mob instanceof GondolaPod, run: (p) => (p.mob as GondolaPod).deliver() });
addVerb({ name: "gondola_check", label: "Count Contents", category: "Gondola", available: (p) => p.mob instanceof GondolaPod, run: (p) => (p.mob as GondolaPod).check() });
