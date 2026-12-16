// The map editor's page: a download for the player's own computer. The editor itself is in tools/web-map-editor
import "./styles/base.css";
import "./styles/signin.css";
import { h } from "./ui/dom";

async function main() {
  const cfg = await fetch("/api/config").then((r) => r.json()) as { tabTitle: string; mapEditor: number | null; links: { wiki: string; sourceCode: string } };
  document.title = `${cfg.tabTitle} - Map Editor`;
  document.getElementById("map-editor")!.append(
    h("div", { class: "signin-box" },
      h("img", { class: "logo", src: "/vm-logo.png", alt: "/vm/station" }),
      h("h1", null, "Map Editor"),
      h("div", { class: "subtitle" }, "Open, change and make maps on your own computer. It has every map, sprite and type of the game in it."),
      cfg.mapEditor === null
        ? h("div", { class: "notice" }, "There is no download on this server at the moment.")
        : h("a", { class: "btn play", href: "/map-editor/download", download: "" }, `Download (${Math.ceil(cfg.mapEditor / 1e6)} MB)`),
      h("ol", { class: "steps" },
        h("li", null, "Unpack the whole download."),
        h("li", null, "Open index.html in your browser. There is nothing to install, and it works without a connection."),
        h("li", null, "Save your map. It goes to a file on your computer."),
      ),
      h("div", { class: "links" },
        h("a", { href: "/signin" }, "Back to sign in"),
        h("a", { href: "/wiki/Guide_to_mapping", target: "_blank" }, "Guide to mapping"),
        h("a", { href: cfg.links.sourceCode, target: "_blank", rel: "noopener" }, "Source Code"),
      ),
      h("div", { class: "license" }, "AGPLv3. Maps and sprites CC BY-SA 3.0 from /tg/station and friends."),
    ),
  );
}

void main();
