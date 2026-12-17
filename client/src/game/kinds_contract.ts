// The Syndicate contract uplink, drawn from synd_contract.ract
import { h } from "../ui/dom";
import { registerWindow } from "./windows";
import { button, display } from "./tgui_parts";

const CONTRACT_INTRO = [
  "We've identified potentional high-value targets that are currently assigned to your mission area. They are believed to hold valuable information which could be of immediate importance to our organisation.",
  "Listed below are all of the contracts available to you. You are to bring the specified target to the designated drop-off, and contact us via this uplink. We will send a specialised extraction unit to put the body into.",
  "We want targets alive - but we will sometimes pay slight amounts if they're not, you just won't recieve the shown bonus. You can redeem your payment through this uplink in the form of raw telecrystals, which can be put into your regular Syndicate uplink to purchase whatever you may need. We provide you with these crystals the moment you send the target up to us, which can be collected at anytime through this system.",
  "Targets extracted will be ransomed back to the station once their use to us is fulfilled, with us providing you a small percentage cut. You may want to be mindful of them identifying you when they come back. We provide you with the standard contractor loadout, which will help cover your identity.",
];
registerWindow("synd_contract", (c) => {
  const d = c.data;
  const inner = h("div", { style: "position:relative;" });
  if (d.error)
    inner.append(
      h(
        "div",
        { style: "position:absolute; margin:auto; padding:5px; top:2px; background-color: black; border: 1px solid #750000; text-align:center; z-index: 5000;" },
        h("div", { style: "color:white; font-weight: bold; font-style: italic; margin-bottom: 10px" }, d.error),
        h("div", { style: "text-align:center; margin-bottom:3px" }, button(c, "Confirm", "clear_error")),
      ),
    );
  if (!d.logged_in) inner.append(h("div", { style: "text-align:center" }, button(c, "Assign", "login"), h("br"), d.error ? d.error : null));
  else if (d.page === "CONTRACTS") {
    // The cancel and extraction buttons check a name the page doesn't have, so they never disable
    const row = (C: any, action: string, label: string) => h("tr", null, h("td", null, C.target ?? ""), h("td", null, `${C.payout} (+${C.payout_bonus}) TC`), h("td", null, C.dropoff ?? ""), h("td", null, button(c, label, action, { contract_id: String(C.id) })));
    const rows = (d.contracts ?? []).flatMap((C: any) => {
      if (d.ongoing_contract) return C.status === 2 || C.status === 3 || C.status === 4 ? [row(C, "abort", "Cancel")] : [];
      return C.status !== 5 && C.status !== 6 ? [row(C, "accept", "Accept")] : [];
    });
    inner.append(
      h("div", { style: "position:absolute; top:2px; right:2px" }, button(c, h("div", { style: "padding-top:6px; padding-bottom:3px" }, h("i", { class: "fas fa-satellite-dish fa-3x" })), "hub")),
      h("div", { style: "text-align:center" }, h("h1", null, "Welcome Agent..."), h("br"), h("h3", null, `Current status: Onboard ${d.station_name}.`)),
      ...CONTRACT_INTRO.map((p) => h("p", null, p)),
      h("p", null, `You have ${d.redeemable_tc} TC to redeem. `, button(c, "Collect", "redeem_tc")),
      ...(d.ongoing_contract ? [h("div", { style: "text-align:center; margin-bottom:3px" }, button(c, "Call Extraction", "call_extraction"))] : []),
      h("table", { style: "text-align:center;", border: "2", cellspacing: "0", width: "100%" }, h("tr", null, h("th", null, "Target"), h("th", null, "Payment"), h("th", null, "Drop-Off"), h("th")), ...rows),
      ...(d.ongoing_contract ? [h("div", { style: "text-align:center;" }, display("Dropoff Locator", `Current Location: ${d.current_location}`, h("br"), `Dropoff Location: ${d.dropoff_direction}`))] : []),
    );
  } else {
    inner.append(
      h("div", { style: "position:absolute; top:2px; left:2px" }, button(c, "Back", "hub_back", undefined, null, "arrow-left")),
      h("div", { style: "position:absolute; top:2px; right:2px" }, `Contractor Rep: ${d.contract_rep}`),
      h("br"),
      h("br"),
      h("p", null, "The items available on the Hub are available only to contractors. They are bought using Contractor Rep, with one Rep being given on the completion of a contract."),
      h(
        "div",
        null,
        ...(d.contractor_hub_items ?? [])
          .filter((I: any) => I.limited !== 0)
          .map((I: any) =>
            h(
              "div",
              { style: "margin-top:10px; border: 1px solid white" },
              h("div", { style: "text-align:center; margin-top:5px; margin-bottom:3px" }, `${I.name} - ${I.cost} Rep`),
              h("div", { style: "text-align:center; margin-top: 10px" }, h("i", { class: `fas ${I.item_icon} fa-3x` })),
              h("div", { style: "text-align:center; padding:15px" }, h("p", null, I.desc)),
              h("div", { style: "text-align:center; margin-bottom:5px" }, button(c, I.limited !== -1 ? `Purchase - ${I.limited} remaining` : "Purchase", "buy_hub", { item: I.name, cost: String(I.cost) })),
            ),
          ),
      ),
    );
  }
  c.body.append(display(null, inner));
});
