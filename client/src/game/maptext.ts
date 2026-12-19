// maptext: small text drawn over an atom's icon, on the map or in the hud. Plain text, "\n" for new lines, with an
// optional "#rrggbb|" in front for its colour, or "#rrggbb@size|" for its colour and <font> size
import Phaser from "phaser";

const TILE = 32;
/** How high the text of each <font> size is; what has no size is drawn as small as a 1 */
const FONT_SIZES = [7, 7, 9, 12, 14];

/** The text as a game object, not yet added to anything. `left` and `bottom` are the icon's bottom left corner; `at` is
 *  maptext_x and maptext_y from there, without which the text is centred on the icon */
export function makeMaptext(scene: Phaser.Scene, maptext: string, left: number, bottom: number, at?: { x: number; y: number }): Phaser.GameObjects.Text {
  const colour = /^(#[0-9a-fA-F]{3,6})(?:@(\d))?\|/.exec(maptext);
  const text = scene.make.text({
    x: at ? left + at.x : left + TILE / 2,
    y: at ? bottom - at.y : bottom - TILE / 2 - 0.5,
    add: false,
    text: colour ? maptext.slice(colour[0].length) : maptext,
    style: { fontFamily: "monospace", fontSize: `${FONT_SIZES[Number(colour?.[2] ?? 1)] ?? 7}px`, color: colour ? colour[1] : "#ffffff", align: "center", resolution: 3 },
  });
  return at ? text.setOrigin(0, 1) : text.setOrigin(0.5, 0.5);
}
