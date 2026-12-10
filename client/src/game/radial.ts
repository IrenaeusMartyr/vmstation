// Radial menus (_onclick/hud/radial.dm): slices of icons/mob/radial.dmi in a ring around the anchor atom, each with its
// choice's icon on top, and the close button in the middle. The server lays the page out; picks go back to it
import Phaser from "phaser";
import type { Overlay, RadialPacket } from "@vmstation/shared";
import { SOUTH } from "@vmstation/shared";
import { loadIcon, frameIndex } from "./icons";
import { net } from "./net";
import { tooltip } from "./tooltip";

const RADIAL = "icons/mob/radial";
/** ABOVE_HUD_LAYER: over everything on the map */
const DEPTH = 1e9;
/** A slice is a 32 pixel icon */
const HALF = 16;

interface Slice {
  id: string;
  name: string;
  px: number;
  py: number;
  bg: Phaser.GameObjects.Image | null;
  objs: Phaser.GameObjects.Image[];
  center?: boolean;
}

export class RadialMenu {
  private id = 0;
  private anchor = 0;
  private tooltips = false;
  private slices: Slice[] = [];
  private hovered: Slice | null = null;
  private readonly container: Phaser.GameObjects.Container;

  constructor(
    private readonly scene: Phaser.Scene,
    layer: Phaser.GameObjects.Layer,
    private readonly anchorPos: (id: number) => { x: number; y: number } | null,
  ) {
    this.container = scene.add.container(0, 0).setDepth(DEPTH);
    layer.add(this.container);
  }

  get open() {
    return this.slices.length > 0;
  }

  /** show_to(), next_page() and hide() */
  apply(p: RadialPacket) {
    if (p.close) {
      if (p.id === this.id) this.clear();
      return;
    }
    this.clear();
    this.id = p.id;
    this.anchor = p.anchor ?? 0;
    this.tooltips = !!p.tooltips;
    // The close button in the middle
    this.slices.push(this.makeSlice({ id: "", name: "Close Menu", px: 0, py: 0, image: null }, "radial_center", true, 0, false));
    (p.elements ?? []).forEach((e, i) => this.slices.push(this.makeSlice(e, "radial_slice", false, i + 1, !!p.anim)));
    this.follow();
  }

  private makeSlice(e: { id: string; name: string; px: number; py: number; image: Overlay[] | null; next?: boolean }, state: string, center: boolean, order: number, anim: boolean): Slice {
    const slice: Slice = { id: e.id, name: e.name, px: e.px, py: e.py, bg: null, objs: [], center };
    const layers: Overlay[] = [{ icon: RADIAL, state }, ...(e.next ? [{ icon: RADIAL, state: "radial_next" }] : (e.image ?? []))];
    const holder = this.scene.add.container(e.px, -e.py);
    this.container.add(holder);
    layers.forEach((l, i) => {
      void loadIcon(l.icon).then((meta) => {
        const def = meta?.states[l.state];
        if (!def || !this.slices.includes(slice)) return;
        const img = this.scene.add.image(0, 0, l.icon, frameIndex(def, l.dir ?? SOUTH, 0)).setDepth(i);
        if (l.color && /^#[0-9a-f]{6}$/i.test(l.color)) img.setTint(parseInt(l.color.slice(1), 16));
        holder.add(img);
        holder.sort("depth");
        slice.objs.push(img);
        if (i === 0) slice.bg = img;
      });
    });
    // The entry animation: each slice grows out of the middle, the later ones slower (anim_order * 0.5)
    if (anim) {
      holder.setPosition(0, 0).setScale(0.1);
      this.scene.tweens.add({ targets: holder, x: e.px, y: -e.py, scale: 1, duration: order * 50 });
    }
    (slice as Slice & { holder: Phaser.GameObjects.Container }).holder = holder;
    return slice;
  }

  private clear() {
    for (const s of this.slices) (s as Slice & { holder?: Phaser.GameObjects.Container }).holder?.destroy();
    this.slices = [];
    this.hovered = null;
    tooltip.hide();
  }

  /** Kept over the anchor as it moves */
  follow() {
    if (!this.open) return;
    const at = this.anchorPos(this.anchor);
    if (at) this.container.setPosition(at.x, at.y);
  }

  private hit(worldX: number, worldY: number): Slice | null {
    if (!this.open) return null;
    for (const s of this.slices) {
      const x = this.container.x + s.px;
      const y = this.container.y - s.py;
      if (Math.abs(worldX - x) <= HALF && Math.abs(worldY - y) <= HALF) return s;
    }
    return null;
  }

  /** MouseEntered()/MouseExited(): the focus states, and the tooltip if the menu has them */
  hover(worldX: number, worldY: number, screenX: number, screenY: number) {
    const s = this.hit(worldX, worldY);
    if (s === this.hovered) return;
    if (this.hovered?.bg) this.hovered.bg.setFrame(this.focusFrame(this.hovered, false));
    this.hovered = s;
    if (s?.bg) s.bg.setFrame(this.focusFrame(s, true));
    tooltip.hide();
    if (s && this.tooltips && !s.center) tooltip.show({ title: s.name, content: "", theme: "" }, screenX, screenY);
  }

  private focusFrame(s: Slice, focus: boolean): number {
    const state = `${s.center ? "radial_center" : "radial_slice"}${focus ? "_focus" : ""}`;
    return this.frames.get(state) ?? 0;
  }
  private readonly frames = new Map<string, number>();

  /** Click(): a slice picks its choice or turns the page; the middle closes the menu. True if the click was ours */
  click(worldX: number, worldY: number): boolean {
    const s = this.hit(worldX, worldY);
    if (!s) return false;
    if (s.center) net.ui("radial", "close", { menu: this.id });
    else net.ui("radial", "choose", { menu: this.id, choice: s.id });
    return true;
  }

  /** The frames of the slice states, once the icon has loaded */
  async load() {
    const meta = await loadIcon(RADIAL);
    if (!meta) return;
    for (const state of ["radial_slice", "radial_slice_focus", "radial_center", "radial_center_focus"]) {
      const def = meta.states[state];
      if (def) this.frames.set(state, frameIndex(def, SOUTH, 0));
    }
  }
}
