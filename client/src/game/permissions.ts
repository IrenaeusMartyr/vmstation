// The start screen. Before connecting we ask the browser for the two things the game needs:
//  - audio playback: browsers block sound until the player clicks something on the page
//  - HTML5 canvas image data: sprites are composed on canvases and read back (icons.ts). Firefox's
//    fingerprinting protection asks "Allow HTML5 canvas image data?" the first time a page does that
// One click on "Allow and play" unlocks audio and triggers the canvas prompt straight away.
import { h } from "../ui/dom";
import { sound } from "./sound";

/** draws a known pixel and reads it back. blocked or randomised canvas data fails this */
function canvasReadable(): boolean {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 4;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "rgb(12, 34, 56)";
    ctx.fillRect(0, 0, 4, 4);
    c.toDataURL(); // the call Firefox prompts on
    const d = ctx.getImageData(1, 1, 1, 1).data;
    return d[0] === 12 && d[1] === 34 && d[2] === 56 && d[3] === 255;
  } catch {
    return false;
  }
}

export function askPermissions(): Promise<void> {
  return new Promise((resolve) => {
    const status = h("div", { class: "small", style: "min-height:32px; max-width:460px; text-align:center" });
    const allow = h("button", { style: "font-size:16px; padding:8px 24px" }, "Allow and play") as HTMLButtonElement;
    const skip = h("button", { style: "display:none" }, "Continue anyway") as HTMLButtonElement;
    const el = h("div", { class: "overlay permissions" },
      h("img", { class: "logo", src: "/vm-logo.png", alt: "" }),
      h("div", { class: "big" }, "/vm/station needs two permissions"),
      h("ul", { style: "text-align:left; font-size:13px; line-height:170%" },
        h("li", null, h("b", null, "Audio playback"), ": music, ambience and sounds"),
        h("li", null, h("b", null, "HTML5 canvas image data"), ": drawing sprites, character previews and icons"),
      ),
      h("div", { class: "row" }, allow, skip),
      status,
    );
    document.body.append(el);
    const done = () => {
      el.remove();
      resolve();
    };
    skip.onclick = done;
    allow.onclick = async () => {
      allow.disabled = true;
      const audio = await sound.unlock();
      // give the browser's canvas prompt a moment to be answered before checking again
      let canvas = canvasReadable();
      for (let i = 0; !canvas && i < 20; i++) {
        status.textContent = "Waiting for canvas permission. Look for the prompt next to the address bar.";
        await new Promise((r) => setTimeout(r, 500));
        canvas = canvasReadable();
      }
      if (audio && canvas) return done();
      const problems: string[] = [];
      if (!audio) problems.push("Audio is blocked. Allow sound for this site in your browser's site settings.");
      if (!canvas) problems.push("Canvas image data is blocked. Please click on the canvas icon in the address bar and choose Allow, then reload.");
      status.textContent = problems.join(" ");
      allow.disabled = false;
      allow.textContent = "Try again";
      skip.style.display = "";
    };
  });
}
