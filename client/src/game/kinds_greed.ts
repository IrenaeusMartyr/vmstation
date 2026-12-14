// The vend-a-tray (tgui Vendatray): the item on the tray, its price and owner, buying it, and the owner's controls.
import { h } from "../ui/dom";
import { registerWindow } from "./windows";
import { iconImg } from "./icons";

registerWindow("vendatray", (c) => {
  const d = c.data;
  const product = d.product_name
    ? h("div", { class: "row" }, d.product_icon ? iconImg(d.product_icon.icon, d.product_icon.state, { size: 64 }) : "", h("b", null, d.product_name))
    : h("div", { class: "dim" }, "Tray Empty");
  c.body.append(
    h("div", { class: "section" },
      product,
      h("div", { class: "row" },
        h("button", { disabled: !d.product_name || !d.registered, onclick: () => c.act("Buy") }, h("i", { class: "fas fa-shopping-cart" }), ` Buy for ${d.product_cost} cr`)),
    ),
    h("div", { class: "section" },
      h("h3", null, d.registered ? `Pays to: ${d.owner_name}` : "No account registered"),
      h("div", { class: "row" },
        !d.registered ? h("button", { onclick: () => c.act("Register") }, h("i", { class: "fas fa-check" }), " Register Tray") : "",
        h("button", { onclick: () => c.act("Open") }, h("i", { class: d.tray_open ? "fas fa-lock-open" : "fas fa-lock" }), d.tray_open ? " Close" : " Open"),
        h("button", { onclick: () => c.act("Adjust") }, h("i", { class: "fas fa-pen" }), " Change Price")),
    ),
  );
});
