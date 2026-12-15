// The picture-in-picture windows (/obj/screen/movable/pic_in_pic): each is a pair of cameras over the map, one for the
// window's background and one for the tiles in it, which the server lays out away from the view
import Phaser from "phaser";
import { SOUTH, type PictureWindow } from "@vmstation/shared";
import { frameAt, frameIndex, loadIcon, metaNow, type StateDef } from "./icons";
import { parseScreenLoc } from "./hud";
import { TILE, type MapScene } from "./map";

const ICON = "icons/misc/pic_in_pic";
const STATIC_ICON = "icons/effects/cameravis";
/** The background is half a tile larger than the window */
const MARGIN = 0.25;
/** Where the backgrounds are drawn, out of every other camera's sight */
const BACKGROUNDS_Y = 1_000_000;

interface Picture {
  data: PictureWindow;
  frame: Phaser.Cameras.Scene2D.Camera;
  view: Phaser.Cameras.Scene2D.Camera;
  background: Phaser.GameObjects.Image | null;
  light: Phaser.GameObjects.RenderTexture;
  corners: Phaser.Textures.CanvasTexture;
  cornerImage: Phaser.GameObjects.Image;
  statics: Phaser.GameObjects.Image[];
}

export class Pictures {
  private open = new Map<number, Picture>();
  private staticDef: StateDef | null = null;

  constructor(private scene: MapScene) {
    void loadIcon(ICON).then(() => this.layout());
    void loadIcon(STATIC_ICON).then((meta) => {
      this.staticDef = meta?.states[""] ?? null;
      for (const P of this.open.values()) this.drawStatic(P);
    });
  }

  /** The windows now on the screen, later ones on top */
  set(windows: PictureWindow[]) {
    const ids = new Set(windows.map((w) => w.id));
    for (const [id, P] of this.open) if (!ids.has(id)) this.close(id, P);
    for (const data of windows) {
      let P = this.open.get(data.id);
      if (P) P.data = data;
      else this.open.set(data.id, (P = this.create(data)));
      this.drawLight(P);
      this.drawStatic(P);
    }
    this.layout();
    this.scene.hud.rebuild();
  }

  clear() {
    for (const [id, P] of this.open) this.close(id, P);
  }

  list(): PictureWindow[] {
    return [...this.open.values()].map((P) => P.data);
  }

  private create(data: PictureWindow): Picture {
    const { scene } = this;
    const key = `picturecorners${data.id}`;
    const frame = scene.cameras.add(0, 0, 10, 10);
    const view = scene.cameras.add(0, 0, 10, 10);
    for (const cam of [frame, view]) cam.ignore(scene.hudLayer);
    const light = scene.add.renderTexture(0, 0, TILE, TILE).setOrigin(0, 0).setBlendMode(Phaser.BlendModes.MULTIPLY);
    // Onto the layer first: the layer sorts itself when a child's depth changes
    scene.worldLayer.add(light);
    light.setDepth(15000);
    const corners = scene.textures.createCanvas(key, 2, 2)!;
    const cornerImage = scene.make.image({ key, add: false }).setOrigin(0, 0).setScale(TILE);
    const P: Picture = { data, frame, view, background: null, light, corners, cornerImage, statics: [] };
    this.hideFromOthers(P, light);
    // Beneath the HUD, above the world and the windows before it
    const cams = scene.cameras.cameras;
    cams.splice(cams.indexOf(scene.hudCam), 1);
    cams.push(scene.hudCam);
    for (const other of this.open.values()) for (const obj of [other.light, ...other.statics]) view.ignore(obj);
    return P;
  }

  /** What belongs to one window isn't drawn in the others, which may show the same tiles */
  private hideFromOthers(P: Picture, obj: Phaser.GameObjects.GameObject) {
    for (const other of this.open.values()) if (other !== P) other.view.ignore(obj);
  }

  private close(id: number, P: Picture) {
    this.open.delete(id);
    this.scene.cameras.remove([P.frame, P.view]);
    P.background?.destroy();
    P.light.destroy();
    for (const s of P.statics) s.destroy();
    P.cornerImage.destroy();
    this.scene.textures.remove(P.corners.key);
  }

  /** Puts the cameras where the windows are, over the view's current place and zoom */
  layout() {
    const main = this.scene.cameras.main;
    const zoom = main.zoom;
    const px = (n: number) => n * TILE * zoom;
    const meta = metaNow(ICON);
    let index = 0;
    for (const P of this.open.values()) {
      const d = P.data;
      const at = this.corner(d);
      const left = main.x + at.x * zoom;
      const bottom = main.y + at.y * zoom;
      const shown = d.width > 0 && d.height > 0;
      P.frame.setVisible(shown);
      P.view.setVisible(d.w > 0 && d.h > 0);
      P.frame.setViewport(left - px(MARGIN), bottom - px(d.height + MARGIN), px(d.width + MARGIN * 2), px(d.height + MARGIN * 2)).setZoom(zoom);
      P.view.setViewport(left, bottom - px(d.h), px(d.w), px(d.h)).setZoom(zoom);
      P.view.centerOn((d.x0 - 1 + d.w / 2) * TILE, (-d.y0 + d.h / 2) * TILE);
      const x = index++ * 1000;
      P.frame.centerOn(x, BACKGROUNDS_Y);
      const def = meta?.states[d.highlighted ? "background_highlight" : "background"];
      P.background?.destroy();
      P.background = null;
      if (!def) continue;
      P.background = this.scene.add.image(x, BACKGROUNDS_Y, ICON, frameIndex(def, SOUTH, 0)).setDisplaySize((d.width + MARGIN * 2) * TILE, (d.height + MARGIN * 2) * TILE);
      this.scene.worldLayer.add(P.background);
    }
  }

  /** The bottom left corner of a window's first tile, in view pixels from the view's top left */
  private corner(d: PictureWindow) {
    const loc = parseScreenLoc(d.loc, this.scene.viewW, this.scene.viewH) ?? { tx: 1, ox: 0, ty: 1, oy: 0 };
    return { x: (loc.tx - 1) * TILE + loc.ox, y: this.scene.viewH * TILE - (loc.ty - 1) * TILE - loc.oy };
  }

  /** The topmost window under a point of the canvas, and whether it is on the tiles rather than the border */
  at(x: number, y: number): { id: number; camera: Phaser.Cameras.Scene2D.Camera | null } | null {
    const inside = (c: Phaser.Cameras.Scene2D.Camera) => c.visible && x >= c.x && x < c.x + c.width && y >= c.y && y < c.y + c.height;
    for (const P of [...this.open.values()].reverse()) {
      if (inside(P.view)) return { id: P.data.id, camera: P.view };
      if (inside(P.frame)) return { id: P.data.id, camera: null };
    }
    return null;
  }

  private drawLight(P: Picture) {
    const d = P.data;
    const lit = !!d.lighting && d.w > 0 && d.h > 0 && this.scene.lightingOn && this.scene.lightingAlpha > 0;
    P.light.setVisible(lit);
    if (!lit) return;
    P.light.resize(d.w * TILE, d.h * TILE);
    P.corners.setSize(d.w + 1, d.h + 1);
    P.light.clear();
    P.light.setAlpha(this.scene.lightingAlpha / 255);
    P.light.setPosition((d.x0 - 1) * TILE, -d.y0 * TILE);
    this.scene.paintLighting(P.light, P.corners, P.cornerImage, d.x0, d.y0, d.w, d.h, d.lighting);
  }

  private drawStatic(P: Picture) {
    for (const s of P.statics) s.destroy();
    P.statics = [];
    const def = this.staticDef;
    if (!def) return;
    const d = P.data;
    for (let row = 0; row < d.h; row++) {
      for (let col = 0; col < d.w; col++) {
        if (d.static[row * d.w + col] !== "1") continue;
        const img = this.scene.add.image((d.x0 + col - 1) * TILE, -(d.y0 - row) * TILE, STATIC_ICON, frameIndex(def, SOUTH, 0)).setOrigin(0, 0);
        this.scene.worldLayer.add(img);
        img.setDepth(17000);
        this.hideFromOthers(P, img);
        P.statics.push(img);
      }
    }
  }

  /** The viewer's lighting changed */
  relight() {
    for (const P of this.open.values()) this.drawLight(P);
  }

  update(now: number) {
    const def = this.staticDef;
    if (!def || !this.open.size) return;
    const frame = frameIndex(def, SOUTH, frameAt(def, now, false));
    for (const P of this.open.values()) for (const img of P.statics) img.setFrame(frame);
  }
}
