// Windows for machines: apc, smes, canister, air alarm, radio
import { h } from "../ui/dom";
import { registerWindow, type WinCtx } from "./windows";
import { paintPicture } from "./picture";
import { iconImg } from "./icons";

function bar(pct: number, color = "") {
  return h("div", { class: "bar" }, h("div", { style: `width:${Math.max(0, Math.min(100, pct))}%;${color ? `background:${color}` : ""}` }));
}

// The APC (tgui apc.ract)
registerWindow("apc", (c) => {
  const d = c.data;
  const canAct = !d.locked || d.siliconUser;
  const stateClass = (s: number) => (s === 2 ? "good" : s === 1 ? "average" : "bad");
  if (d.failTime) {
    c.body.append(h("div", { class: "section bad" }, h("h3", null, "SYSTEM FAILURE"), h("i", null, "I/O regulators malfunction detected! Waiting for system reboot..."), h("br"), `Automatic reboot in ${d.failTime} seconds... `, h("button", { onclick: () => c.act("reboot") }, "Reboot Now")));
    return;
  }
  const notice = d.siliconUser
    ? h("div", { class: "row" }, "Interface Lock: ", h("button", { onclick: () => c.act("lock") }, d.locked ? "Engaged" : "Disengaged"))
    : h("div", { class: "row" }, `Swipe an ID card to ${d.locked ? "unlock" : "lock"} this interface.`);
  const cellState = d.powerCellStatus > 50 ? "" : d.powerCellStatus > 25 ? "#c90" : "#d33";
  c.body.append(
    h("div", { class: "section" }, notice),
    h("div", { class: "section" }, h("h3", null, "Power Status"),
      h("div", { class: "row" }, "Main Breaker: ", canAct ? h("button", { class: d.isOperating ? "selected" : "", onclick: () => c.act("breaker") }, d.isOperating ? "On" : "Off") : h("span", { class: d.isOperating ? "good" : "bad" }, d.isOperating ? "On" : "Off")),
      h("div", { class: "row" }, "External Power: ", h("span", { class: stateClass(d.externalPower) }, d.externalPower === 2 ? "Good" : d.externalPower === 1 ? "Low" : "None")),
      h("div", { class: "row" }, "Power Cell: ", d.powerCellStatus !== null ? `${Math.round(d.powerCellStatus)}%` : h("span", { class: "bad" }, "Removed")),
      d.powerCellStatus !== null ? bar(d.powerCellStatus, cellState) : null,
      d.powerCellStatus !== null ? h("div", { class: "row" }, "Charge Mode: ", canAct ? h("button", { class: d.chargeMode ? "selected" : "", onclick: () => c.act("charge") }, d.chargeMode ? "Auto" : "Off") : h("span", { class: d.chargeMode ? "good" : "bad" }, d.chargeMode ? "Auto" : "Off"), " [", h("span", { class: stateClass(d.chargingStatus) }, d.chargingStatus === 2 ? "Fully Charged" : d.chargingStatus === 1 ? "Charging" : "Not Charging"), "]") : null,
    ),
    h("div", { class: "section" }, h("h3", null, "Power Channels"),
      ...d.powerChannels.map((ch: any) => h("div", { class: "row" },
        h("span", { style: "width:100px; display:inline-block" }, ch.title),
        h("span", { style: "width:80px; display:inline-block" }, ch.powerLoad),
        h("span", { class: ch.status >= 2 ? "good" : "bad", style: "width:40px; display:inline-block" }, ch.status >= 2 ? "On" : "Off"),
        h("span", { style: "width:70px; display:inline-block" }, `[${ch.status === 1 || ch.status === 3 ? "Auto" : "Manual"}]`),
        ...(canAct ? [
          h("button", { class: ch.status === 1 || ch.status === 3 ? "selected" : "", onclick: () => c.act("channel", ch.topicParams.auto) }, "Auto"),
          h("button", { class: ch.status === 2 ? "selected" : "", onclick: () => c.act("channel", ch.topicParams.on) }, "On"),
          h("button", { class: ch.status === 0 ? "selected" : "", onclick: () => c.act("channel", ch.topicParams.off) }, "Off"),
        ] : []),
      )),
      h("div", { class: "row" }, "Total Load: ", h("b", null, d.totalLoad)),
    ),
    d.siliconUser ? h("div", { class: "section" }, h("h3", null, "System Overrides"),
      h("button", { onclick: () => c.act("overload") }, "Overload"),
      d.malfStatus ? h("button", { disabled: d.malfStatus === 4, onclick: () => c.act(({ 1: "hack", 2: "occupy", 3: "deoccupy" } as Record<number, string>)[d.malfStatus] ?? "") }, ({ 1: "Override Programming", 2: "Shunt Core Process", 3: "Return to Main Core", 4: "Shunt Core Process" } as Record<number, string>)[d.malfStatus]) : null) : "",
    h("div", { class: "row" }, "Emergency Light Fallback: ", canAct ? h("button", { onclick: () => c.act("emergency_lighting") }, d.emergencyLights ? "Enabled" : "Disabled") : h("span", null, d.emergencyLights ? "Enabled" : "Disabled")),
    h("div", { class: "row" }, "Night Shift Lighting: ", canAct ? h("button", { onclick: () => c.act("toggle_nightshift") }, d.nightshiftLights ? "Enabled" : "Disabled") : h("span", null, d.nightshiftLights ? "Enabled" : "Disabled")),
    h("div", { class: "row" }, "Cover Lock: ", canAct ? h("button", { onclick: () => c.act("cover") }, d.coverLocked ? "Engaged" : "Disengaged") : h("span", null, d.coverLocked ? "Engaged" : "Disengaged")),
  );
});

// The SMES (tgui smes.ract)
registerWindow("smes", (c) => {
  const d = c.data;
  const capState = d.capacityPercent > 50 ? "" : d.capacityPercent > 15 ? "#c90" : "#d33";
  const adjust = (key: string, level: number, max: number) => h("div", { class: "row" },
    h("button", { disabled: level === 0, onclick: () => c.act(key, { target: "min" }) }, "<<"),
    h("button", { disabled: level === 0, onclick: () => c.act(key, { adjust: -10000 }) }, "<"),
    h("button", { onclick: () => c.act(key, { target: "input" }) }, "Set"),
    h("button", { disabled: level === max, onclick: () => c.act(key, { adjust: 10000 }) }, ">"),
    h("button", { disabled: level === max, onclick: () => c.act(key, { target: "max" }) }, ">>"));
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Storage"), h("div", { class: "row" }, `Stored Energy: ${d.capacityPercent}%`), bar(d.capacityPercent, capState)),
    h("div", { class: "section" }, h("h3", null, "Input"),
      h("div", { class: "row" }, "Charge Mode: ", h("button", { class: d.inputAttempt ? "selected" : "", onclick: () => c.act("tryinput") }, d.inputAttempt ? "Auto" : "Off"), " [",
        h("span", { class: d.capacityPercent >= 100 ? "good" : d.inputting ? "average" : "bad" }, d.capacityPercent >= 100 ? "Fully Charged" : d.inputting ? "Charging" : "Not Charging"), "]"),
      h("div", { class: "row" }, `Target Input: ${d.inputLevel_text}`), bar((d.inputLevel / Math.max(1, d.inputLevelMax)) * 100),
      adjust("input", d.inputLevel, d.inputLevelMax),
      h("div", { class: "row" }, `Available: ${d.inputAvailable}`)),
    h("div", { class: "section" }, h("h3", null, "Output"),
      h("div", { class: "row" }, "Output Mode: ", h("button", { class: d.outputAttempt ? "selected" : "", onclick: () => c.act("tryoutput") }, d.outputAttempt ? "On" : "Off"), " [",
        h("span", { class: d.outputting ? "good" : d.charge > 0 ? "average" : "bad" }, d.outputting ? "Sending" : d.charge > 0 ? "Not Sending" : "No Charge"), "]"),
      h("div", { class: "row" }, `Target Output: ${d.outputLevel_text}`), bar((d.outputLevel / Math.max(1, d.outputLevelMax)) * 100),
      adjust("output", d.outputLevel, d.outputLevelMax),
      h("div", { class: "row" }, `Outputting: ${d.outputUsed}`)),
  );
});

registerWindow("canister", (c) => {
  const d = c.data;
  const rp = h("input", { type: "range", min: String(d.min), max: String(d.max), value: String(d.releasePressure), "data-key": "rp" }) as HTMLInputElement;
  rp.addEventListener("change", () => c.act("pressure", { value: Number(rp.value) }));
  c.body.append(
    h("div", { class: "section" }, h("div", null, `Tank Pressure: ${d.pressure} kPa`), ...d.contents.map((l: string) => h("div", { class: "dim", html: l }))),
    h("div", { class: "section" }, h("div", { class: "row" }, `Release Pressure: ${d.releasePressure} kPa`), rp,
      h("div", { class: "row" }, "Valve: ", h("button", { class: d.valveOpen ? "selected" : "", onclick: () => c.act("valve") }, d.valveOpen ? "Open" : "Closed"))),
    h("div", { class: "section" }, d.holding ? h("div", { class: "row" }, `Holding: ${d.holding.name} (${d.holding.pressure} kPa) `, h("button", { onclick: () => c.act("eject") }, "Eject")) : h("div", { class: "dim" }, "No tank inserted.")),
  );
});

registerWindow("airalarm", (c) => {
  const d = c.data;
  const status = ["Optimal", "Caution", "DANGER"][d.danger] ?? "?";
  c.body.append(
    h("div", { class: "section" }, h("h3", null, d.area ?? "Air Alarm"), h("div", { class: d.danger >= 2 ? "bad" : d.danger ? "" : "good" }, `Status: ${status}`), ...d.lines.map((l: string) => h("div", { html: l }))),
    d.locked ? h("div", { class: "dim" }, "Swipe an ID to unlock the controls.") : h("button", { onclick: () => c.act("reset") }, "Reset Alarm"),
  );
});

// tgui Radio: the frequency (unless locked), the microphone and speaker, the loud voice, subspace and the key's channels
registerWindow("radio", (c) => {
  const d = c.data;
  const fmt = (f: number) => `${Math.floor(f / 10)}.${f % 10}`;
  const freq = d.freqlock
    ? h("span", { class: "good" }, fmt(d.frequency))
    : h("span", null,
      h("button", { onclick: () => c.act("frequency", { adjust: -1 }) }, "-"),
      h("button", { onclick: () => c.act("frequency", { adjust: -0.2 }) }, "−"),
      h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.act("frequency", { tune: "input" }); } }, ` ${fmt(d.frequency)} `),
      h("button", { onclick: () => c.act("frequency", { adjust: 0.2 }) }, "+"),
      h("button", { onclick: () => c.act("frequency", { adjust: 1 }) }, "+"));
  const toggles = [
    h("button", { class: d.listening ? "selected" : "", onclick: () => c.act("listen") }, d.listening ? "Speaker on" : "Speaker off"),
    h("button", { class: d.broadcasting ? "selected" : "", onclick: () => c.act("broadcast") }, d.broadcasting ? "Microphone on" : "Microphone off"),
  ];
  if (d.command) toggles.push(h("button", { class: d.useCommand ? "selected" : "", onclick: () => c.act("command") }, `High volume ${d.useCommand ? "ON" : "OFF"}`));
  if (d.subspaceSwitchable) toggles.push(h("button", { class: d.subspace ? "selected" : "", onclick: () => c.act("subspace") }, `Subspace Tx ${d.subspace ? "ON" : "OFF"}`));
  const channels = Object.keys(d.channels ?? {});
  c.body.append(
    h("div", { class: "row" }, "Frequency: ", freq),
    h("div", { class: "row" }, "Audio: ", ...toggles),
    channels.length ? h("div", { class: "section" }, h("h3", null, "Channels"), ...channels.map((ch) => h("div", { class: "row" }, h("button", { class: d.channels[ch] ? "selected" : "", onclick: () => c.act("channel", { channel: ch }) }, d.channels[ch] ? "On" : "Off"), ` ${ch}`))) : "",
  );
});

const fixed = (n: number, d = 0) => Number(n).toFixed(d);
const cap = (s: string) => s.replace(/\b\w/, (m) => m.toUpperCase());
/** A reagent list as the tgui chemistry windows print it, "N units of X" */
const contents = (list: any[] | undefined, empty: string) =>
  list?.length ? list.map((r: any) => h("div", { class: "highlight" }, `${fixed(r.volume, 2)} units of ${r.name}`)) : [h("span", { class: "bad" }, empty)];

// The chem dispenser (tgui chem_dispenser.ract): energy, recipe recording, the reagent buttons, the beaker
registerWindow("chemdispenser", (c) => {
  const d = c.data;
  const amounts: number[] = d.beakerTransferAmounts ?? [];
  const recording = !!d.recordingRecipe;
  c.body.append(h("div", { class: "section" }, h("h3", null, "Status"), h("div", { class: "row" }, "Energy: ", `${fixed(d.energy)} Units`), bar((d.energy / d.maxEnergy) * 100)));
  if (recording) {
    c.body.append(h("div", { class: "section" }, h("div", { class: "average" }, "● Recording"),
      ...Object.keys(d.recordingRecipe).map((k) => h("div", { class: "row" }, h("span", { class: "dim", style: "width:140px;display:inline-block" }, cap(k)), String(d.recordingRecipe[k]))),
      h("div", { class: "row" }, h("button", { onclick: () => c.act("save_recording") }, "Save"), h("button", { onclick: () => c.act("cancel_recording") }, "Cancel"))));
  }
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Saved Recipes"),
      h("div", { class: "row" }, h("button", { disabled: recording, onclick: () => c.act("record_recipe") }, "+ Record Recipe"), h("button", { disabled: recording, onclick: () => c.act("clear_recipes") }, "- Clear Recipes")),
      h("div", { class: "stat-verbs" }, ...Object.keys(d.recipes ?? {}).map((k) => h("a", { onclick: () => c.act("dispense_recipe", { recipe: k }) }, k)))),
    h("div", { class: "section" }, h("h3", null, "Dispense ", ...amounts.map((a) => h("button", { class: d.amount == a ? "selected" : "", onclick: () => c.act("amount", { target: a }) }, `+${a}`))),
      h("div", { class: "stat-verbs" }, ...(d.chemicals ?? []).map((r: any) => h("a", { onclick: () => c.act("dispense", { reagent: r.id }) }, r.title)))),
    h("div", { class: "section" }, h("h3", null, "Beaker ", ...amounts.map((a) => h("button", { disabled: recording, onclick: () => c.act("remove", { amount: a }) }, `-${a}`)), h("button", { disabled: !d.isBeakerLoaded, onclick: () => c.act("eject") }, "Eject")),
      ...(d.isBeakerLoaded ? [h("div", null, `${Math.round(d.beakerCurrentVolume)}/${d.beakerMaxVolume} Units`), ...contents(d.beakerContents, "Beaker Empty")] : [h("span", { class: "average" }, "No Beaker")])),
  );
});

// The chem heater (tgui chem_heater.ract)
registerWindow("chemheater", (c) => {
  const d = c.data;
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Thermostat"),
      h("div", { class: "row" }, "Power: ", h("button", { class: d.isActive ? "selected" : "", disabled: !d.isBeakerLoaded, onclick: () => c.act("power") }, d.isActive ? "On" : "Off")),
      h("div", { class: "row" }, "Target: ", h("button", { onclick: () => c.act("temperature", { target: "input" }) }, `${Math.round(d.targetTemp)} K`))),
    h("div", { class: "section" }, h("h3", null, "Beaker ", h("button", { disabled: !d.isBeakerLoaded, onclick: () => c.act("eject") }, "Eject")),
      ...(d.isBeakerLoaded ? [h("div", null, `Temperature: ${Math.round(d.currentTemp)} K`), ...contents(d.beakerContents, "Beaker Empty")] : [h("span", { class: "average" }, "No Beaker")])),
  );
});

// The debug chem synthesizer (tgui chem_synthesizer.ract)
registerWindow("chemsynthesizer", (c) => {
  const d = c.data;
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Recipient Contents"), h("div", { class: "row" },
      h("button", { disabled: !d.isBeakerLoaded, onclick: () => c.act("ejectBeaker") }, "Eject"),
      h("button", { disabled: !d.isBeakerLoaded, onclick: () => c.act("input") }, "Input"),
      h("button", { disabled: !d.isBeakerLoaded, onclick: () => c.act("amount") }, `${d.amount}U`),
      h("button", { disabled: !!d.isBeakerLoaded, onclick: () => c.act("makecup") }, "Create Beaker"))),
    h("div", { class: "section" }, h("h3", null, "Recipient"),
      ...(d.isBeakerLoaded ? [h("div", null, `${Math.round(d.beakerCurrentVolume)}/${d.beakerMaxVolume} Units`), ...contents(d.beakerContents, "Recipient Empty")] : [h("span", { class: "average" }, "No Recipient")])),
  );
});

// The smoke machine (tgui smoke_machine.ract)
registerWindow("smoke_machine", (c) => {
  const d = c.data;
  if (d.screen !== "home") return;
  c.body.append(h("div", { class: "section" }, h("h3", null, "Dispersal Tank"),
    h("div", { class: "row" }, "Power: ", h("button", { class: d.active ? "selected" : "", disabled: !d.isTankLoaded, onclick: () => c.act("power") }, d.active ? "On" : "Off")),
    h("div", { class: "row" }, "Smoke Radius Setting: ", ...[1, 2, 3, 4, 5].map((n) => h("button", { class: d.setting == n ? "selected" : "", disabled: !(d.maxSetting >= n), onclick: () => c.act("setting", { amount: n }) }, `+${n * 3}`))),
    h("div", null, "Contents: ", ...(d.isTankLoaded ? [h("div", null, `${Math.round(d.TankCurrentVolume)}/${d.TankMaxVolume} Units`), h("br"),
      ...d.TankContents.map((r: any) => h("div", { class: "highlight" }, `${fixed(r.volume, 2)} units of ${r.name}`))] : [h("span", { class: "bad" }, "Tank Empty")]),
    h("div", null, h("button", { class: d.isTankLoaded ? "selected" : "", disabled: !d.isTankLoaded, onclick: () => c.act("purge") }, d.isTankLoaded ? "Purge Contents" : "No chemicals detected")))));
});

// The plumbing acclimator (tgui acclimator.ract)
registerWindow("acclimator", (c) => {
  const d = c.data;
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Acclimator"),
      h("div", null, `Current Temperature - ${d.chem_temp}`),
      h("div", null, "Target Temperature - ", h("button", { onclick: () => c.act("set_target_temperature") }, String(d.target_temperature))),
      h("div", null, "Acceptable Temperature Difference - ", h("button", { onclick: () => c.act("set_allowed_temperature_difference") }, String(d.allowed_temperature_difference)))),
    h("div", { class: "section" }, h("h3", null, "Status"),
      h("div", null, `Current Operation - ${d.acclimate_state ?? ""}`),
      h("div", { class: "row" }, h("button", { class: d.enabled ? "selected" : "", onclick: () => c.act("turn_on") }, "On"), h("button", { class: d.enabled ? "" : "selected", onclick: () => c.act("turn_off") }, "Off"))),
  );
});

// The plumbing chemical synthesizer (tgui synthesizer.ract)
registerWindow("synthesizer", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "section" }, h("h3", null, "Select"),
    h("div", { class: "row" }, ...(d.possible_amounts ?? []).map((a: number) => h("button", { class: d.amount == a ? "selected" : "", onclick: () => c.act("amount", { target: a }) }, `+${a}`))),
    h("div", { class: "stat-verbs" }, ...(d.chemicals ?? []).map((r: any) => h("a", { class: d.current_reagent == r.id ? "selected" : "", onclick: () => c.act("select", { reagent: r.id }) }, r.title)))));
});

// The ChemMaster 3000 and CondiMaster (tgui chem_master.ract): beaker and buffer transfers, then pills, patches and bottles
registerWindow("chemmaster", (c) => {
  const d = c.data;
  if (d.screen === "analyze") {
    const v = d.analyzeVars ?? {};
    const line = (label: string, value: any) => h("div", null, h("span", { class: "highlight" }, `${label}: `), value);
    c.body.append(h("div", { class: "section" }, h("h3", null, v.name ?? ""),
      line("Description", v.description), line("Color", h("span", { style: `color:${v.color};background-color:${v.color}` }, v.color)), line("State", v.state),
      line("Metabolization Rate", `${v.metaRate}µ/minute`), line("Overdose Threshold", v.overD), line("Addiction Threshold", v.addicD),
      h("br"), h("button", { onclick: () => c.act("goScreen", { screen: "home" }) }, "Back")));
    return;
  }
  const row = (r: any, act: string) => h("div", { class: "row" }, h("span", { style: "flex:1" }, `${fixed(r.volume, 2)} units of ${r.name}`),
    ...([[1, "1"], [5, "5"], [10, "10"], [1000, "All"], [-1, "Custom"]] as const).map(([a, t]) => h("button", { onclick: () => c.act(act, { id: r.id, amount: a }) }, t)),
    h("button", { onclick: () => c.act("analyze", { id: r.id }) }, "Analyze"));
  const hasBuffer = !!d.bufferContents;
  const make = (action: string, many: number, label: string) => h("div", null, h("button", { disabled: !hasBuffer, onclick: () => c.act(action, { many }) }, label));
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Beaker ", h("button", { class: d.isBeakerLoaded ? "selected" : "", disabled: !d.isBeakerLoaded, onclick: () => c.act("eject") }, d.isBeakerLoaded ? "Eject" : "No beaker")),
      ...(d.isBeakerLoaded ? (d.beakerContents?.length ? d.beakerContents.map((r: any) => row(r, "transferToBuffer")) : [h("span", { class: "bad" }, "Beaker Empty")]) : [h("span", { class: "average" }, "No Beaker")])),
    h("div", { class: "section" }, h("h3", null, "Buffer"),
      h("div", { class: "row" }, h("button", { class: d.mode ? "" : "selected", onclick: () => c.act("toggleMode") }, "Destroy"), h("button", { class: d.mode ? "selected" : "", onclick: () => c.act("toggleMode") }, "Transfer to Beaker")),
      ...(d.bufferContents ?? []).map((r: any) => row(r, "transferFromBuffer"))),
  );
  if (!d.condi) {
    const styles = h("div", { class: "row" }, ...(d.pillStyles ?? []).map((p: any) => {
      const state = /data-state='([^']+)'/.exec(p.htmltag)?.[1] ?? "";
      return h("button", { class: p.id == d.chosenPillStyle ? "selected" : "", onclick: () => c.act("pillStyle", { id: p.id }) }, iconImg("icons/obj/chemical", state, { size: 32 }));
    }));
    c.body.append(h("div", { class: "section" }, h("h3", null, "Pills, Bottles and Patches"), styles,
      d.isPillBottleLoaded ? h("div", null, h("button", { onclick: () => c.act("ejectp") }, "Eject"), ` ${d.pillBotContent}/${d.pillBotMaxContent}`) : h("span", { class: "average" }, "No Pillbottle"),
      make("createPill", 0, "Create Pill (max 50µ)"), make("createPill", 1, "Create Multiple Pills"), h("br"),
      make("createPatch", 0, "Create Patch (max 40µ)"), make("createPatch", 1, "Create Multiple Patches"), h("br"),
      make("createBottle", 0, "Create Bottle (max 30µ)"), make("createBottle", 1, "Dispense Buffer to Bottles")));
  } else {
    c.body.append(h("div", { class: "section" }, h("h3", null, "Condiments bottles and packs"), make("createPill", 0, "Create Pack (max 10µ)"), h("br"), make("createBottle", 0, "Create Bottle (max 50µ)")));
  }
});

// The PanD.E.M.I.C 2200 (tgui pandemic.js): the blood sample's viruses and antibodies, or one symptom's details
registerWindow("pandemic", (c) => {
  const d = c.data;
  const stat = (label: string, value: unknown) => h("div", { class: "row" }, h("span", { class: "dim", style: "width:110px;display:inline-block" }, label), String(value));
  if (d.mode === 2 && d.symptom) {
    const S = d.symptom;
    c.body.append(
      h("div", { class: "row" }, h("button", { onclick: () => c.act("back") }, "Back")),
      h("div", { class: "section" }, h("h3", null, S.name, S.neutered ? h("span", { class: "bad" }, " (Neutered)") : null),
        h("div", { style: "margin-bottom:6px" }, S.desc),
        stat("Level", S.level), stat("Resistance", S.resistance), stat("Stealth", S.stealth), stat("Stage Speed", S.stageSpeed), stat("Transmission", S.transmission)),
      ...(S.thresholdDesc ? [h("div", { class: "section" }, h("h3", null, "Thresholds"), h("div", { html: S.thresholdDesc }))] : []),
    );
    return;
  }
  const beaker = h("div", { class: "section" }, h("h3", null, "Beaker ",
    h("button", { disabled: !d.hasBeaker, onclick: () => c.act("empty_eject_beaker") }, "Empty and Eject"),
    h("button", { disabled: !d.hasBeaker, onclick: () => c.act("empty_beaker") }, "Empty"),
    h("button", { disabled: !d.hasBeaker, onclick: () => c.act("eject_beaker") }, "Eject")));
  c.body.append(beaker);
  if (!d.hasBeaker) return void beaker.append(h("div", { class: "dim" }, "No beaker loaded."));
  if (d.beakerEmpty) return void beaker.append(h("div", { class: "dim" }, "Beaker is empty."));
  if (!d.hasBlood) return void beaker.append(h("div", { class: "dim" }, "No blood sample detected in the loaded container."));
  beaker.append(stat("Blood DNA", d.blood?.dna ?? "none"), stat("Blood Type", d.blood?.type ?? "none"));
  const viruses = h("div", { class: "section" }, h("h3", null, "Diseases"));
  if (!d.viruses?.length) viruses.append(h("div", { class: "dim" }, "No detectable virus in the blood sample."));
  for (const v of d.viruses ?? []) {
    viruses.append(h("div", { style: "border-top:1px solid var(--border);padding:4px 0" },
      h("div", { class: "row" }, h("b", { style: "flex:1" }, v.name),
        v.canRename ? h("button", { onclick: () => c.act("rename_disease", { index: v.index }) }, "Name Disease") : null,
        h("button", { disabled: !d.isReady, onclick: () => c.act("create_culture_bottle", { index: v.index }) }, "Create culture bottle")),
      h("div", { class: "dim" }, v.description),
      stat("Agent", v.agent), stat("Spread", v.spread), stat("Possible Cure", v.cure),
      v.isAdv ? h("div", null,
        stat("Resistance", v.resistance), stat("Stealth", v.stealth), stat("Stage Speed", v.stageSpeed), stat("Transmission", v.transmission),
        h("div", { class: "row" }, "Symptoms: ", ...(v.symptoms ?? []).map((s: any) => h("button", { onclick: () => c.act("symptom_details", { index: v.index, pickedSymptom: s.symIndex }) }, s.name)))) : null));
  }
  const antibodies = h("div", { class: "section" }, h("h3", null, "Antibodies"));
  if (!d.resistances?.length) antibodies.append(h("div", { class: "dim" }, "No antibodies detected in the blood sample."));
  for (const r of d.resistances ?? []) {
    antibodies.append(h("div", { class: "row" }, h("span", { style: "flex:1" }, r.name ?? "Unknown"),
      h("button", { disabled: !d.isReady || !r.id, onclick: () => c.act("create_vaccine_bottle", { index: r.id }) }, "Create vaccine bottle")));
  }
  c.body.append(viruses, antibodies);
});

// The sleeper (tgui sleeper.ract)
registerWindow("sleeper", (c) => {
  const d = c.data;
  const o = d.occupant ?? {};
  const occ = h("div", { class: "section" }, h("h3", null, "Occupant"), h("div", null, o.name ? o.name : "No Occupant"));
  if (d.occupied) {
    const span = (from: number, to: number, v: number) => ((v - from) / (to - from)) * 100;
    occ.append(
      h("div", null, "State: ", h("span", { class: o.statstate }, o.stat)),
      h("div", null, `Health: ${Math.round(o.health)}`), bar(span(o.minHealth, o.maxHealth, o.health), o.health >= 0 ? "" : "#d93"),
      ...[["Brute", "bruteLoss"], ["Respiratory", "oxyLoss"], ["Toxin", "toxLoss"], ["Burn", "fireLoss"]].map(([label, type]) => h("div", null, `${label}: ${Math.round(o[type])}`, bar(span(0, o.maxHealth, o[type]), "#d33"))),
      h("div", null, "Cells: ", h("span", { class: o.cloneLoss ? "bad" : "good" }, o.cloneLoss ? "Damaged" : "Healthy")),
      h("div", null, "Brain: ", h("span", { class: o.brainLoss ? "bad" : "good" }, o.brainLoss ? "Abnormal" : "Healthy")),
      h("div", null, "Bloodstream: ", ...(o.reagents.length ? o.reagents.map((r: any) => h("div", { class: "highlight" }, `${r.volume.toFixed(1)} units of ${r.name}`)) : [h("span", { class: "good" }, "Pure")])),
    );
  }
  c.body.append(
    occ,
    h("div", { class: "section" }, h("h3", null, "Controls"),
      h("div", { class: "row" }, h("span", { style: "flex:1" }, "Door"), h("button", { onclick: () => c.act("door") }, d.open ? "Open" : "Closed")),
      h("div", null, "Inject"), ...d.chems.map((ch: any) => h("div", { class: "row" }, h("button", { disabled: !(d.occupied && ch.allowed), onclick: () => c.act("inject", { chem: ch.id }) }, ch.name)))),
  );
});

registerWindow("nuke", (c) => {
  const d = c.data;
  const authed = d.diskPresent && d.codeApproved;
  const key = (digit: string) => h("button", { disabled: !d.diskPresent, onclick: () => c.act("keypad", { digit }) }, digit);
  const timer = (change: string, label: string, enabled: boolean) => h("button", { disabled: !enabled, onclick: () => c.act("timer", { change }) }, label);
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Auth. Disk:"),
      d.diskPresent ? h("button", { class: "selected", onclick: () => c.act("eject_disk") }, "++++++++++") : h("button", { onclick: () => c.act("insert_disk") }, "----------")),
    h("div", { class: "section" }, h("h3", null, "Status"), h("span", null, `${d.status1}-${d.status2}`)),
    h("div", { class: "section" }, h("h3", null, "Timer"),
      h("div", { class: "row" }, h("span", { style: "flex:1" }, "Time to Detonation"), h("span", null, String(d.timing ? d.timeLeft : d.timerSet))),
      d.timing ? "" : h("div", { class: "row" }, h("span", { style: "flex:1" }, "Adjust Timer"),
        timer("reset", "Reset", authed && d.timerIsNotDefault), timer("decrease", "Decrease", authed && d.timerIsNotMin), timer("input", "Set", authed), timer("increase", "Increase", authed && d.timerIsNotMax)),
      h("div", { class: "row" }, h("span", { style: "flex:1" }, "Timer"),
        h("button", { class: d.timing ? "bad" : "average", disabled: !(authed && !d.safety), onclick: () => c.act("toggle_timer") }, d.timing ? "On" : "Off"))),
    h("div", { class: "section" }, h("h3", null, "Anchoring"),
      h("button", { class: d.anchored ? "" : "average", disabled: !authed, onclick: () => c.act("anchor") }, d.anchored ? "Engaged" : "Off")),
    h("div", { class: "section" }, h("h3", null, "Safety"),
      h("button", { class: d.safety ? "average" : "bad", disabled: !authed, onclick: () => c.act("safety") }, d.safety ? "On" : "Off")),
    h("div", { class: "section" }, h("h3", null, "Code"),
      h("div", { class: "row" }, h("span", { style: "flex:1" }, "Message"), h("span", null, d.message)),
      h("div", { style: "display:grid; grid-template-columns: repeat(3, 40px); gap: 4px" }, ...["1", "2", "3", "4", "5", "6", "7", "8", "9", "R", "0", "E"].map(key))),
  );
});

registerWindow("shuttleconsole", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "section" }, d.status), ...d.destinations.map((x: any) => h("div", { class: "row" }, h("button", { disabled: x.current, onclick: () => c.act("move", { dest: x.id }) }, x.current ? `${x.name} (here)` : `Send to ${x.name}`))));
});

// tgui cargo: the shuttle and credits, CentCom's message and the loan, the cart, the requests, and a tab per group
registerWindow("cargo", (c) => {
  const d = c.data;
  const tabs = Object.keys(d.supplies);
  const cur = (c.state.tab ??= tabs[0]);
  const rerender = () => window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  const section = (label: string, ...content: any[]) => h("div", { class: "row" }, h("span", { class: "label", style: "min-width:120px" }, label), ...content);
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Cargo"),
      section("Shuttle", d.docked && !d.requestonly ? h("button", { onclick: () => c.act("send") }, d.location) : h("span", null, d.location)),
      section("Credits", h("span", null, String(Math.floor(d.points ?? 0)))),
      section("CentCom Message", h("span", null, d.message)),
      d.loan && !d.requestonly ? section("Loan", !d.loan_dispatched ? h("button", { disabled: !(d.away && d.docked), onclick: () => c.act("loan") }, "Loan Shuttle") : h("span", { class: "bad" }, "Loaned to CentCom")) : ""),
    !d.requestonly ? h("div", { class: "section" }, h("h3", null, "Cart ", h("button", { disabled: !d.cart.length, onclick: () => c.act("clear") }, "Clear")),
      ...(d.cart.length ? (d.cart as any[]).map((o) => h("div", { class: "row" }, `#${o.id} `, `${o.object} `, `${o.cost} Credits `, h("button", { onclick: () => c.act("remove", { id: String(o.id) }) }, "-"), o.paid ? h("b", null, " (Paid privately)") : "")) : [h("span", null, "Nothing in Cart")])) : "",
    h("div", { class: "section" }, h("h3", null, "Requests ", !d.requestonly ? h("button", { disabled: !d.requests.length, onclick: () => c.act("denyall") }, "Clear") : ""),
      ...(d.requests.length ? (d.requests as any[]).map((o) => h("div", { class: "row" }, `#${o.id} `, `${o.object} `, `${o.cost} Credits `, `By ${o.orderer} `, `Comment: ${o.reason} `,
        !d.requestonly ? h("button", { onclick: () => c.act("approve", { id: String(o.id) }) }, "✓") : "", !d.requestonly ? h("button", { onclick: () => c.act("deny", { id: String(o.id) }) }, "✗") : "")) : [h("span", null, "No Requests")])),
    h("div", { class: "row" }, ...tabs.map((t) => h("button", { class: t === cur ? "selected" : "", onclick: () => { c.state.tab = t; rerender(); } }, t))),
    ...((d.supplies[cur]?.packs ?? []) as any[]).map((p) => h("div", { class: "row" }, h("span", { style: "flex:1" }, p.name), h("span", null, p.small_item ? "Small Item" : " "), h("span", null, p.access ? "Restrictions Apply" : " "),
      h("button", { title: p.desc, onclick: () => c.act("add", { id: p.id, self_paid: "0" }) }, `${p.cost}Credits`),
      h("button", { title: "Pay with your bank account instead of the cargo budget. Costs 10% extra for handling fees.", onclick: () => c.act("add", { id: p.id, self_paid: "1" }) }, "Buy Directly"))),
  );
});

// tgui ore_redemption_machine: the points to claim, the design disk, the materials to release and the alloys to smelt
registerWindow("orm", (c) => {
  const d = c.data;
  const count = (key: string) => {
    const i = h("input", { type: "number", min: "1", max: "50", value: String(c.state[key] ?? 1), style: "width:48px" }) as HTMLInputElement;
    i.addEventListener("change", () => (c.state[key] = Math.max(1, Math.min(50, Number(i.value) || 1))));
    return i;
  };
  c.body.append(
    h("div", { class: "section" },
      h("div", null, "This machine only accepts ore. Gibtonite and Slag are not accepted."),
      h("div", { class: "row" }, `Current unclaimed points: ${d.unclaimedPoints} `, h("button", { onclick: () => c.act("Claim") }, "Claim"))),
    d.disconnected ? h("div", { class: "section bad" }, `Warning: ${d.disconnected}.`) : "",
    h("div", { class: "section" },
      d.hasDisk
        ? h("div", null, h("button", { onclick: () => c.act("diskEject") }, "Eject"),
          ...(d.diskDesigns as any[]).map((x) => h("div", { class: "row" }, `File ${x.index}: ${x.name} `, h("button", { disabled: !x.canupload, onclick: () => c.act("diskUpload", { design: x.index }) }, "Upload"))))
        : h("button", { onclick: () => c.act("diskInsert") }, "Insert Disk")),
    h("div", { class: "section" }, h("h3", null, "Materials"),
      ...(d.materials as any[]).map((m) => { const n = count(`m:${m.id}`); return h("div", { class: "row" }, h("span", { style: "flex:1;text-transform:capitalize" }, `${m.name}: ${m.amount} sheets${m.value ? ` (${m.value} points per ore)` : ""}`), n, h("button", { disabled: m.amount < 1, onclick: () => c.act("Release", { id: m.id, sheets: c.state[`m:${m.id}`] ?? 1 }) }, "Release")); })),
    h("div", { class: "section" }, h("h3", null, "Alloys"),
      ...((d.alloys ?? []) as any[]).map((a) => { const n = count(`a:${a.id}`); return h("div", { class: "row" }, h("span", { style: "flex:1" }, `${a.name}: ${a.amount}`), n, h("button", { disabled: a.amount < 1, onclick: () => c.act("Smelt", { id: a.id, sheets: c.state[`a:${a.id}`] ?? 1 }) }, "Smelt")); })),
  );
});

registerWindow("miningvendor", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "section" }, d.hasCard ? `Account balance: ${d.points} cr` : h("span", { class: "bad" }, "An ID with a registered account is required.")),
    h("div", { class: "section" }, h("b", null, "Equipment point cost list:")),
    ...d.prizes.map((p: any) => h("div", { class: "row" }, h("span", { style: "flex:1" }, p.name), h("button", { disabled: p.cost > d.points, onclick: () => c.act("buy", { path: p.path }) }, `${p.cost} cr`))));
});

// security.dm: citations (fines, paid with a holochip in hand), minor crimes and major crimes
function recordCrimes(c: any, sel: any) {
  const del = (kind: string, cid: number) => h("button", { onclick: () => c.act("crime_delete", { id: sel.id, kind, cid }) }, "X");
  const cites = h("div", { class: "section" },
    h("h3", null, "Citations ", h("button", { onclick: () => { const cr = prompt("Please input citation crime:"); if (!cr) return; const fine = prompt("Please input citation fine:", "50"); if (fine !== null) c.act("citation", { id: sel.id, crime: cr, fine: Number(fine) }); } }, "Add New")),
    ...sel.citations.map((x: any) => {
      const owed = x.fine - x.paid;
      return h("div", null, `${x.time} ${x.crime}: $${x.fine} (${x.author}) `, owed > 0 ? h("button", { onclick: () => c.act("pay", { id: sel.id, cid: x.dataId }) }, `Pay $${owed}`) : h("span", { class: "good" }, "All Paid Off "), del("citation", x.dataId));
    }));
  const crimes = (title: string, kind: string, list: any[]) => h("div", { class: "section" },
    h("h3", null, `${title} `, h("button", { onclick: () => { const cr = prompt(`Please input ${kind} crime names:`); if (cr) c.act("crime", { id: sel.id, kind, crime: cr, details: prompt(`Please input ${kind} crime details:`) ?? "" }); } }, "Add New")),
    ...list.map((x: any) => h("div", null, `${x.time} ${x.crime}: ${x.details} (${x.author}) `, del(kind, x.dataId))));
  return [cites, crimes("Minor Crimes", "minor", sel.minorCrimes), crimes("Major Crimes", "major", sel.majorCrimes)];
}

registerWindow("records", (c) => {
  const d = c.data;
  if (!d.allowed) c.body.append(h("div", { class: "bad" }, "Access denied. You can read, but not edit."));
  const sel = d.records.find((r: any) => r.id === c.state.sel);
  if (!sel) {
    c.body.append(...d.records.map((r: any) => h("div", { class: "row" }, h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.state.sel = r.id; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, `${r.name} - ${r.rank}`), d.kind === "sec" && r.criminal !== "None" ? h("span", { class: "bad" }, r.criminal) : "")));
    return;
  }
  const notes = h("textarea", { "data-key": "notes", style: "width:100%;height:80px" }) as HTMLTextAreaElement;
  notes.value = sel.notes;
  c.body.append(
    h("button", { onclick: () => { c.state.sel = null; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, "< Back"),
    h("div", { class: "section" }, h("h3", null, `${sel.name} - ${sel.rank}`), ...sel.fields.map(([k, v]: [string, string]) => h("div", null, h("b", null, `${k}: `), v))),
    d.kind === "sec" ? h("div", { class: "row" }, ...["None", "*Arrest*", "Incarcerated", "Paroled", "Discharged"].map((s) => h("button", { class: s === sel.criminal ? "selected" : "", onclick: () => c.act("status", { id: sel.id, value: s }) }, s))) : "",
    ...(d.kind === "sec" ? recordCrimes(c, sel) : []),
    h("div", { class: "section" }, h("h3", null, "Notes"), notes, h("button", { onclick: () => c.act("notes", { id: sel.id, text: notes.value }) }, "Save notes")),
  );
});

// The GPS (tgui gps.ract): controls, where you are, and every signal it picks up
registerWindow("gps", (c) => {
  const d = c.data;
  const row = (label: string, ...kids: (Node | string)[]) => h("div", { class: "row" }, h("b", null, `${label}: `), ...kids);
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Controls"),
      row("Power", h("button", { class: d.power ? "selected" : "danger", onclick: () => c.act("power") }, d.power ? "Enabled" : "Disabled")),
      row("Tag", h("button", { onclick: () => c.act("rename") }, d.tag)),
      row("Scanning mode", h("button", { class: d.updating ? "" : "danger", title: "Toggle between automatic scanning or scan only when a button is pressed.", onclick: () => c.act("updating") }, d.updating ? "AUTO" : "MANUAL")),
      row("Detection range", h("button", { class: d.globalmode ? "" : "selected", title: "Local sector or whole region scanning.", onclick: () => c.act("globalmode") }, d.globalmode ? "MAXIMUM" : "LOCAL")),
    ),
  );
  if (!d.power) return;
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Current Location"), h("span", null, d.current ?? "")),
    h("div", { class: "section" }, h("h3", null, "Detected Signals"),
      ...(d.signals ?? []).map((s: any) => row(s.entrytag, h("span", null, `${s.area} (${s.coord}) `), ...(s.direction ? [h("span", null, `Dist: ${s.dist}m Dir: ${s.degrees}° (${s.direction})`)] : []))),
    ),
  );
});

registerWindow("crewmonitor", (c) => {
  const t = h("table", null, h("tr", null, h("th", null, "Name"), h("th", null, "Status"), h("th", null, "Vitals"), h("th", null, "Location")));
  for (const m of c.data.crew) t.append(h("tr", null, h("td", null, `${m.name} (${m.job})`), h("td", { class: m.alive ? "good" : "bad" }, m.alive ? "Alive" : "DEAD"), h("td", null, m.vitals ? `${m.vitals.oxy}/${m.vitals.tox}/${m.vitals.burn}/${m.vitals.brute}` : "-"), h("td", null, m.area ? `${m.area} (${m.pos.join(",")})` : "-")));
  c.body.append(h("div", { class: "dim" }, "Vitals: oxy/tox/burn/brute"), t);
});

registerWindow("cameras", (c) => {
  c.body.append(h("button", { onclick: () => c.act("stop") }, "Stop watching"), ...c.data.cameras.map((cam: any) => h("div", null, h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.act("view", { id: cam.id }); } }, cam.name))));
});

// Signalers, timers, proximity sensors (one window kind, the server tells us which)
registerWindow("assembly", (c) => {
  const d = c.data;
  const num = (key: string, value: number, min: number, max: number, step: number, act: string, scale = 1) => {
    const i = h("input", { type: "number", min: String(min), max: String(max), step: String(step), value: String(value / scale), style: "width:70px", "data-key": key }) as HTMLInputElement;
    i.addEventListener("change", () => c.act(act, { value: Math.round(Number(i.value) * scale) }));
    return i;
  };
  if (d.kind === "signaler") {
    c.body.append(
      h("div", { class: "row" }, h("button", { onclick: () => c.act("send") }, "Send Signal")),
      h("div", { class: "row" }, "Frequency: ", num("f", d.frequency, 120.1, 159.9, 0.2, "freq", 10)),
      h("div", { class: "row" }, "Code: ", num("c", d.code, 1, 100, 1, "code")),
    );
  } else if (d.kind === "timer") {
    c.body.append(
      h("div", { class: "row" }, h("button", { class: d.timing ? "selected" : "", onclick: () => c.act("toggle") }, d.timing ? "Timing" : "Not Timing"), ` ${Math.floor(d.time / 60)}:${String(d.time % 60).padStart(2, "0")}`),
      h("div", { class: "row" }, "Seconds: ", num("t", d.time, 1, 600, 1, "time")),
      h("div", { class: "row" }, h("button", { class: d.loop ? "selected" : "", onclick: () => c.act("loop") }, d.loop ? "Repeating" : "Once")),
    );
  } else if (d.kind === "prox") {
    c.body.append(
      h("div", { class: "row" }, h("button", { class: d.timing ? "selected" : "", onclick: () => c.act("arm") }, d.timing ? "Arming" : "Not Arming"), ` ${Math.floor(d.time / 60)}:${String(d.time % 60).padStart(2, "0")}`),
      h("div", { class: "row" }, "Arming delay: ", num("t", d.time, 1, 600, 1, "time")),
      h("div", { class: "row" }, h("button", { class: d.scanning ? "selected" : "", onclick: () => c.act("scan") }, d.scanning ? "Armed" : "Unarmed")),
      h("div", { class: "row" }, "Detection range: ", h("button", { onclick: () => c.act("sense", { value: "down" }) }, "-"), ` ${d.sensitivity} `, h("button", { onclick: () => c.act("sense", { value: "up" }) }, "+")),
    );
  } else if (d.kind === "infra") {
    c.body.append(
      h("div", { class: "row" }, "Status: ", h("button", { class: d.on ? "selected" : "", onclick: () => c.act("power") }, d.on ? "On" : "Off")),
      h("div", { class: "row" }, "Visibility: ", h("button", { class: d.visible ? "selected" : "", onclick: () => c.act("visible") }, d.visible ? "Visible" : "Invisible")),
      h("div", { class: "dim" }, "Alt-click to rotate the beam."),
    );
  } else c.body.append(h("div", { class: "dim" }, "Nothing to configure."));
});

// Identification console: two card slots, login, job assignment, access by region, job slots, manifest
registerWindow("idconsole", (c) => {
  const d = c.data;
  const redraw = () => window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  c.state.tab ??= "access";
  c.body.append(h("div", { class: "section" },
    h("div", { class: "row" }, "Authorized: ", h("button", { onclick: () => c.act("ejectScan") }, d.scan ?? "--------"), d.authenticated ? h("button", { onclick: () => c.act("logout") }, "Log Out") : h("button", { disabled: !d.scan && !d.silicon, onclick: () => c.act("login") }, "Log In")),
    h("div", { class: "row" }, "Target: ", h("button", { onclick: () => c.act("ejectModify") }, d.modify?.name ?? "--------")),
  ));
  c.body.append(h("div", { class: "row" }, ...[["access", "Access Modification"], ["manifest", "Crew Manifest"], ...(d.authenticated === 2 && !d.minor ? [["slots", "Job Management"]] : [])].map(([t, n]) =>
    h("button", { class: c.state.tab === t ? "selected" : "", onclick: () => { c.state.tab = t; redraw(); } }, n))));
  if (c.state.tab === "manifest") {
    c.body.append(h("div", { class: "section" }, ...d.manifest.map((e: any) => h("div", null, `${e.name} - ${e.job}`)), h("button", { onclick: () => c.act("print") }, "Print")));
    return;
  }
  if (c.state.tab === "slots") {
    const t = h("table");
    for (const s of d.slots) t.append(h("tr", null, h("td", null, s.title), h("td", null, `${s.current}/${s.total}`),
      h("td", null, h("button", { disabled: s.open !== "ok", title: s.open, onclick: () => c.act("openSlot", { job: s.title }) }, "Open Position")),
      h("td", null, h("button", { disabled: s.close !== "ok", title: s.close, onclick: () => c.act("closeSlot", { job: s.title }) }, "Close Position"))));
    c.body.append(t);
    return;
  }
  if (!d.authenticated) return void c.body.append(h("div", { class: "dim" }, "Insert your ID in the authorization slot and log in."));
  if (!d.modify) return void c.body.append(h("div", { class: "dim" }, "Insert the ID to modify in the target slot."));
  const name = h("input", { "data-key": "rn", value: c.state.rn ?? d.modify.owner }) as HTMLInputElement;
  name.addEventListener("input", () => (c.state.rn = name.value));
  c.body.append(h("div", { class: "row" }, "Registered name: ", name, h("button", { onclick: () => c.act("rename", { name: name.value }) }, "Rename")));
  c.body.append(h("div", { class: "row" }, `Assignment: ${d.modify.rank} `, d.canDemote ? h("button", { onclick: () => c.act("demote") }, "Demote") : ""));
  if (d.authenticated === 2) {
    const custom = h("input", { "data-key": "custom", placeholder: "custom assignment", value: c.state.custom ?? "" }) as HTMLInputElement;
    custom.addEventListener("input", () => (c.state.custom = custom.value));
    c.body.append(h("div", { class: "section" }, h("h3", null, "Assign a job"),
      h("div", null, ...d.jobs.map((j: string) => h("button", { class: j === d.modify.rank ? "selected" : "", onclick: () => c.act("assign", { job: j, custom: custom.value }) }, j))), custom));
  }
  const grid = h("div", { style: "display:flex; flex-wrap:wrap; gap:6px" });
  d.regions.forEach((r: any, i: number) => {
    if (!r.editable) return;
    grid.append(h("div", { class: "section", style: "min-width:140px" },
      h("div", null, h("b", null, r.name), " ", h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.act("region", { region: i, on: true }); } }, "all"), " / ", h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.act("region", { region: i, on: false }); } }, "none")),
      ...r.access.map((a: any) => h("div", null, h("a", { href: "#", class: a.on ? "good" : "dim", onclick: (e: Event) => { e.preventDefault(); if (a.canEdit) c.act("access", { access: a.id, on: !a.on }); } }, a.name)))));
  });
  c.body.append(grid);
});

// Keycard authentication device: pick an event, then someone else swipes at another device
registerWindow("keycard", (c) => {
  const d = c.data;
  if (d.authRequired) {
    c.body.append(h("div", { class: "bad" }, `Authorization required for: ${d.authRequired}`), h("button", { onclick: () => c.act("auth_swipe") }, "Swipe ID"));
    return;
  }
  if (d.waiting) return void c.body.append(h("div", { class: "dim" }, "Waiting for YOU to swipe your ID..."));
  c.body.append(
    h("div", { class: "row" }, h("button", { disabled: d.redAlert, onclick: () => c.act("red_alert") }, "Red Alert")),
    h("div", { class: "row" }, h("button", { disabled: d.emergencyMaint, onclick: () => c.act("emergency_maint") }, "Emergency Maintenance Access")),
    h("div", { class: "row" }, h("button", { onclick: () => c.act("bsa_unlock") }, d.bsaUnlock ? "Bluespace Artillery Lock" : "Bluespace Artillery Unlock")),
  );
});

// Portable pumps + scrubbers
registerWindow("portableatmos", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "section" },
    h("div", { class: "row" }, "Power: ", h("button", { class: d.on ? "selected" : "", onclick: () => c.act("power") }, d.on ? "On" : "Off")),
    h("div", { class: "row" }, `Pressure: ${d.pressure} kPa`),
    h("div", { class: "row" }, "Port: ", d.connected ? h("span", { class: "good" }, "Connected") : h("span", { class: "dim" }, "Not Connected")),
  ));
  if (d.kind === "pump") {
    const p = h("input", { type: "number", min: String(d.min), max: String(d.max), value: String(d.targetPressure), style: "width:80px", "data-key": "tp" }) as HTMLInputElement;
    p.addEventListener("change", () => c.act("pressure", { value: Number(p.value) }));
    c.body.append(h("div", { class: "section" },
      h("div", { class: "row" }, "Pump direction: ", h("button", { onclick: () => c.act("direction") }, d.direction === "out" ? "Out" : "In")),
      h("div", { class: "row" }, "Target pressure: ", p, " kPa"),
    ));
  } else {
    c.body.append(h("div", { class: "section" }, h("h3", null, "Filters"), ...d.filters.map((f: any) => h("button", { class: f.on ? "selected" : "", onclick: () => c.act("toggle_filter", { gas: f.id }) }, f.id))));
  }
  c.body.append(h("div", { class: "section" }, h("h3", null, "Holding Tank"), d.holding ? h("div", null, `${d.holding.name}: ${d.holding.pressure} kPa `, h("button", { onclick: () => c.act("eject") }, "Eject")) : h("div", { class: "dim" }, "No holding tank")));
});

// Turret control panel
registerWindow("turretid", (c) => {
  const d = c.data;
  if (d.locked) return void c.body.append(h("div", { class: "dim" }, "Swipe ID card to unlock interface"));
  if (!d.silicon) c.body.append(h("div", { class: "dim" }, "Swipe ID card to lock interface"));
  c.body.append(
    h("div", { class: "row" }, `Turrets ${d.enabled ? "activated" : "deactivated"} - `, h("button", { onclick: () => c.act("toggleOn") }, d.enabled ? "Disable" : "Enable")),
    h("div", { class: "row" }, `Currently set for ${d.lethal ? "lethal" : "stun repeatedly"} - `, h("button", { onclick: () => c.act("toggleLethal") }, d.lethal ? "Change to Stun repeatedly" : "Change to Lethal")),
  );
});

// station alert / atmos alert consoles
registerWindow("alerts", (c) => {
  for (const g of c.data.groups as { name: string; areas: string[]; clearable?: boolean }[]) {
    c.body.append(h("div", { class: "section" }, h("h3", null, g.name.endsWith("Alerts") ? g.name : `${g.name} Alarms`),
      ...(g.areas.length ? g.areas.map((a) => h("div", { class: "row bad" }, a, g.clearable ? h("button", { style: "margin-left:6px", onclick: () => c.act("clear", { zone: a }) }, "Clear") : null)) : [h("div", { class: "dim" }, "No alarms.")])));
  }
});

// Power monitor (tgui power_monitor.ract)
registerWindow("powermonitor", (c) => {
  const d = c.data;
  if (!d.attached) return void c.body.append(h("div", { class: "bad" }, "No connection."));
  const chState = (s: number) => (s >= 2 ? "good" : "bad");
  const chText = (s: number) => `${s >= 2 ? "On" : "Off"} [${s === 1 || s === 3 ? "Auto" : "Manual"}]`;
  const charging = (s: number) => h("span", { class: s === 2 ? "good" : s === 1 ? "average" : "bad" }, s === 2 ? "Full" : s === 1 ? "Charging" : "Draining");
  const t = h("table", { style: "width:100%" }, h("tr", null, ...["Area", "Charge", "Load", "Status", "Equipment", "Lighting", "Environment"].map((x) => h("th", { style: "text-align:left" }, x))));
  for (const a of d.areas) t.append(h("tr", null, h("td", null, a.name), h("td", null, `${Math.round(a.charge)} %`), h("td", null, a.load), h("td", null, charging(a.charging)),
    h("td", { class: chState(a.eqp) }, chText(a.eqp)), h("td", { class: chState(a.lgt) }, chText(a.lgt)), h("td", { class: chState(a.env) }, chText(a.env))));
  c.body.append(h("div", { class: "section" }, h("h3", null, "Network"), h("div", { class: "row" }, `Available: ${d.supply}`), h("div", { class: "row" }, `Load: ${d.demand}`)), h("div", { class: "section" }, h("h3", null, "Areas"), t));
});

// Suit storage unit
// The suit storage unit (tgui suit_storage_unit.ract)
registerWindow("ssu", (c) => {
  const d = c.data;
  if (d.occupied && d.safeties) c.body.append(h("div", { class: "bad" }, "Biological entity detected in contents. Please remove."));
  if (d.uv_active) return void c.body.append(h("div", { class: "bad" }, "Contents are being decontaminated. Please wait."));
  const buttons = h("div", { class: "row" });
  if (!d.open) buttons.append(h("button", { onclick: () => c.act("lock") }, d.locked ? "Unlock" : "Lock"));
  if (!d.locked) buttons.append(h("button", { onclick: () => c.act("door") }, d.open ? "Close" : "Open"));
  const section = h("div", { class: "section" }, h("h3", null, "Storage"), buttons);
  if (d.locked) section.append(h("div", { class: "average" }, "Unit Locked"));
  else if (d.open) {
    for (const [label, item] of [["Helmet", "helmet"], ["Suit", "suit"], ["Mask", "mask"], ["Storage", "storage"]]) {
      section.append(h("div", { class: "row" }, h("span", { style: "flex:1" }, label), h("button", { disabled: !d[item], onclick: () => c.act("dispense", { item }) }, d[item] || "Empty")));
    }
  } else section.append(h("button", { disabled: d.occupied && d.safeties, onclick: () => c.act("uv") }, "Decontaminate"));
  c.body.append(section);
});

// Space Villain 2000
registerWindow("arcade", (c) => {
  const d = c.data;
  c.body.append(
    h("div", { style: "text-align:center" }, h("h3", null, d.enemy), h("div", { style: "font-size:1.2em; margin:8px 0" }, d.temp),
      h("div", null, `Health: ${d.playerHp} | Magic: ${d.playerMp} | Enemy Health: ${d.enemyHp}`),
      d.gameover ? h("button", { onclick: () => c.act("newgame") }, "New Game") : h("div", { class: "row", style: "justify-content:center" },
        h("button", { disabled: d.blocked, onclick: () => c.act("attack") }, "Attack"), h("button", { disabled: d.blocked, onclick: () => c.act("heal") }, "Heal"), h("button", { disabled: d.blocked, onclick: () => c.act("charge") }, "Recharge Power"))),
  );
});

// DNA modifier console. Genes are shown as pairs (top/bottom letter), click a letter then pick what it should be
// The DNA scanner access console (machinery/computer/dna_console.dm), laid out as its browse() page with
// html/browser/scannernew.css
registerWindow("dnaconsole", (c) => {
  const d = c.data;
  const page = h("div", { class: "browse-page scannernew" });
  c.body.append(page);
  const link = (text: string, task: string, params: Record<string, unknown> = {}, cls = "") => h("a", { href: "#", class: cls, onclick: (e: Event) => { e.preventDefault(); c.act(task, params); } }, text);
  const off = (text: string) => h("span", { class: "linkOff" }, text);
  const line = (label: string, ...value: (Node | string)[]) => h("div", { class: "line" }, h("div", { class: "statusLabel" }, label), h("div", { class: "statusValue" }, ...value));
  const bar = (pct: number, cls: string) => h("div", { class: "progressBar" }, h("div", { class: `progressFill ${cls}`, style: `width: ${Math.max(0, Math.min(100, pct))}%;` }));

  // The status display
  const status = h("div", { class: "statusDisplay" });
  const scannerStatus = !d.scanner ? h("span", { class: "bad" }, "Error: No scanner detected")
    : d.scanner.open ? "Open" : h("span", null, "Closed", d.scanner.locked ? h("span", { class: "bad" }, "(Locked)") : h("span", { class: "good" }, "(Unlocked)"));
  status.append(line("Scanner:", scannerStatus));
  if (d.occupantState === "viable" && d.occupant) {
    const o = d.occupant;
    status.append(line("Subject Status:", `${o.name} => `, h("span", { class: o.stat === "Conscious" ? "good" : o.stat === "Unconscious" ? "average" : "bad" }, o.stat)));
    status.append(h("div", { class: "line" }, h("div", { class: "statusLabel" }, "Health:"), bar(o.health, "good"), h("div", { class: "statusValue" }, `${o.health} %`)));
    status.append(h("div", { class: "line" }, h("div", { class: "statusLabel" }, "Radiation Level:"), bar(o.radiation, "bad"), h("div", { class: "statusValue" }, `${o.radiation} %`)));
    status.append(line("Unique Enzymes :", h("span", { class: "highlight" }, o.ue)));
    status.append(line("Last Operation:", o.lastChange));
  } else status.append(line("Subject Status:", h("span", { class: "bad" }, d.occupantState === "invalid" ? "Invalid DNA structure" : d.occupantState === "none" ? "No subject detected" : "----")));
  status.append(h("div", { class: "line" }, h("h3", null, "Radiation Emitter Status")));
  status.append(line("Output Level:", String(d.radstrength)));
  status.append(line("\u00a0\u00a0> Mutation:", d.mutationSpread));
  status.append(line("Pulse Duration:", String(d.radduration)));
  status.append(line("\u00a0\u00a0> Accuracy:", d.chanceToHit));
  status.append(h("br"));

  // The buttons
  const buttons = h("div", null, link("Scan", "scan"));
  if (d.scanner) {
    buttons.append(link(`${d.scanner.open ? "Close" : "Open"} Scanner`, "toggleopen"));
    buttons.append(d.scanner.open ? off(`${d.scanner.locked ? "Unlock" : "Lock"} Scanner`) : link(`${d.scanner.locked ? "Unlock" : "Lock"} Scanner`, "togglelock"));
  } else buttons.append(off("Open Scanner"), " ", off("Lock Scanner"));
  buttons.append(d.canScramble ? link("Scramble DNA", "scramble") : off("Scramble DNA"));
  buttons.append(d.hasDisk ? link("Disk", "screen", { text: "disk" }) : off("Disk"));
  buttons.append(d.screen === "mutations" ? off("Mutations") : link("Mutations", "screen", { text: "mutations" }));
  buttons.append(d.screen === "mainmenu" || !d.screen ? off("Genetic Sequencer") : link("Genetic Sequencer", "screen", { text: "mainmenu" }));
  buttons.append(d.screen === "ui" ? off("Unique Identifiers") : link("Unique Identifiers", "screen", { text: "ui" }));

  // A gene's name, sequence and actions (display_sequence())
  const sequence = (q: any) => {
    const out = h("div", { class: "statusDisplay" });
    if (!q) return out;
    if (q.showName) {
      out.append(h("div", { class: "statusLine" }, h("span", { class: q.quality ?? "" }, h("b", null, q.name)), h("small", null, ` (${q.alias})`)));
      out.append(h("div", { class: "statusLine" }, `Instability : ${q.instability}`));
    } else out.append(h("div", { class: "statusLine" }, h("b", null, q.alias)));
    out.append(h("div", { class: "statusLine" }, q.desc));
    if (q.chromosome) out.append(h("div", { class: "statusLine" }, "Chromosome status: ", q.chromosome.name ?? link("----", "applychromosome", { path: q.path, num: q.chromosome.num })));
    if (q.scrambled) out.append(h("div", { class: "statusLine" }, "Sequence unreadable due to unpredictable mutation."));
    else {
      out.append(h("div", { class: "statusLine" }, "Sequence:"));
      for (const b of q.blocks) {
        const row = (cells: any[]) => h("tr", null, ...cells.map((g) => h("td", null, h("div", { class: "statusLine" }, h("span", { class: "dnaBlockNumber" }, link(g.gene, "pulsegene", { num: g.num, alias: q.alias }))))));
        out.append(h("div", { class: "statusLine" }, h("table", { class: "statusDisplay" }, row(b.top), h("tr", null, ...b.top.map(() => h("td", null, h("div", { class: "statusLine" }, "|")))), row(b.bottom))));
      }
      out.append(h("div", { class: "clearBoth" }));
    }
    const acts = h("div", { class: "statusLine" });
    if (q.canPrint) acts.append(link("Print Activator", "activator", { path: q.path, slot: q.storageSlot }), link("Print Mutator", "mutator", { path: q.path, slot: q.storageSlot }));
    else acts.append(off("Print Activator"), off("Print Mutator"));
    acts.append(h("br"));
    if (q.storageSlot) {
      acts.append(link("Delete", "deletemut", { num: q.storageSlot }));
      acts.append(q.canExport ? link("Export", "exportdiskmut", { path: q.path }) : off("Export"));
      acts.append(link("Back", "screen", { text: "mutations" }));
    } else if (q.canStore) acts.append(link("Store", "savemut", { path: q.path }));
    acts.append(q.canNullify ? link("Nullify", "nullify") : off("Nullify"));
    out.append(acts);
    return out;
  };

  switch (d.screen) {
    case "working":
      page.append(status, h("h1", null, "System Busy"), `Working ... Please wait (${d.workingTime} seconds)`);
      break;
    case "ui": {
      page.append(status, buttons, h("h1", null, "Unique Identifiers"));
      page.append(h("div", null, link("--", "setstrength", { num: d.radstrength - 1 }), " ", link("Output Level", "setstrength"), " ", link("++", "setstrength", { num: d.radstrength + 1 })));
      page.append(h("div", null, link("--", "setduration", { num: d.radduration - 1 }), " ", link("Pulse Duration", "setduration"), " ", link("++", "setduration", { num: d.radduration + 1 })));
      page.append(h("h3", null, "Irradiate Subject"));
      const ui = h("div", { class: "statusValue" });
      if (d.uniIdentity) {
        let rowDiv = h("div", { class: "clearBoth" }, h("div", { class: "dnaBlockNumber" }, "1"));
        ui.append(rowDiv);
        const len = d.uniIdentity.length;
        for (let i = 1; i <= len; i++) {
          rowDiv.append(link(d.uniIdentity[i - 1], "pulseui", { num: i }, "dnaBlock"));
          if (i % 21 === 0) ui.append((rowDiv = h("div", { class: "clearBoth" })));
          if (i % 3 === 0 && i < len) rowDiv.append(h("div", { class: "dnaBlockNumber" }, String(i / 3 + 1)));
        }
      } else ui.append("---------");
      page.append(h("div", { class: "line" }, h("div", { class: "statusLabel" }, "Unique Identifier:"), ui), h("br"), h("h1", null, "Buffer Menu"));
      for (const b of d.buffers) {
        const s = h("div", null, h("br"), `Slot ${b.i}: `);
        if (b.empty) {
          s.append(h("br"), "\tNo Data", h("br"), d.viable ? link("Save to Buffer", "setbuffer", { num: b.i }) : off("Save to Buffer"), off("Clear Buffer"), d.hasDisk ? link("Load from Disk", "loaddisk", { num: b.i }) : off("Load from Disk"), off("Save to Disk"));
        } else {
          s.append(h("br"), link("Label", "setbufferlabel", { num: b.i }), `: ${b.label}`, h("br"), `Subject: ${b.name}`);
          if (b.UE && b.name && b.bloodType) {
            s.append(h("br"), `Blood Type: ${b.bloodType}`, h("br"), `UE: ${b.UE} `, d.viable ? link("Occupant", "transferbuffer", { num: b.i, text: "ue" }) : off("Occupant"), link("Occupant:Delayed", "setdelayed", { num: b.i, delayaction: 3 }), d.injectorReady ? link("Injector", "injector", { num: b.i, text: "ue" }) : off("Injector"));
          } else s.append(h("br"), "Blood Type: No Data", h("br"), "UE: No Data");
          if (b.UI) s.append(h("br"), `UI: ${b.UI} `, d.viable ? link("Occupant", "transferbuffer", { num: b.i, text: "ui" }) : off("Occupant"), link("Occupant:Delayed", "setdelayed", { num: b.i, delayaction: 2 }), d.injectorReady ? link("Injector", "injector", { num: b.i, text: "ui" }) : off("Injector"));
          else s.append(h("br"), "UI: No Data");
          if (b.UE && b.name && b.bloodType && b.UI) s.append(h("br"), `UI+UE: ${b.UI}/${b.UE} `, d.viable ? link("Occupant", "transferbuffer", { num: b.i, text: "mixed" }) : off("Occupant"), link("Occupant:Delayed", "setdelayed", { num: b.i, delayaction: 4 }), d.injectorReady ? link("UI+UE Injector", "injector", { num: b.i, text: "mixed" }) : off("UI+UE Injector"));
          s.append(h("br"), d.viable ? link("Save to Buffer", "setbuffer", { num: b.i }) : off("Save to Buffer"), link("Clear Buffer", "clearbuffer", { num: b.i }), d.hasDisk ? link("Load from Disk", "loaddisk", { num: b.i }) : off("Load from Disk"), d.hasDisk && !d.diskReadOnly ? link("Save to Disk", "savedisk", { num: b.i }) : off("Save to Disk"));
        }
        page.append(s);
      }
      break;
    }
    case "disk":
      page.append(status, buttons);
      if (d.disk) {
        page.append(h("h3", null, d.disk.name), h("br"), link("Eject Disk", "ejectdisk"), h("br"));
        if (d.disk.mutations.length) page.append(h("table", null, ...d.disk.mutations.map((m: any) => h("tr", null, h("td", null, off(m.name)), h("td", null, link("Delete", "deletediskmut", { num: m.num })), h("td", null, d.disk.canImport ? link("Import", "importdiskmut", { num: m.num }) : off("Import"))))));
      } else page.append(h("br"), "Load diskette to start ----------");
      break;
    case "info":
      page.append(sequence(d.sequence));
      break;
    case "mutations":
      page.append(status, buttons, h("h3", null, "Mutation Storage:"));
      page.append(h("table", null, ...d.stored.map((m: any) => h("tr", null, h("td", null, link(m.name, "inspectstorage", { num: m.num })), h("td", null, d.hasDisk ? link("Export", "exportdiskmut", { path: m.path }) : off("Export")), h("td", null, link("Delete", "deletemut", { num: m.num })), h("td", null, m.combine ? off("Combine") : link("Combine", "combine", { num: m.num }))))), h("br"));
      page.append(h("h3", null, "Chromosome Storage:"), h("table", null, ...d.chromosomes.map((x: any) => h("tr", null, h("td", null, link(x.name, "ejectchromosome", { num: x.num }))))));
      break;
    default: {
      page.append(status, buttons);
      const seq = h("div", { class: "line" }, h("div", { class: "statusLabel" }, "Genetic Sequence:"), h("br"));
      if (d.genes) {
        for (const g of d.genes) seq.append(h("a", { href: "#", class: "clean", onclick: (e: Event) => { e.preventDefault(); c.act("inspect", { num: g.num }); } },
          h("img", { class: g.selected ? "selected" : "unselected", src: `/assets/genetics/dna_${g.kind}.png`, width: "65", alt: g.kind === "extra" ? "Extra Mutation" : g.kind === "discovered" ? "Discovered Mutation" : "Undiscovered Mutation" })));
        seq.append(h("br"));
        if (d.sequence) seq.append(sequence(d.sequence));
      } else seq.append("----------");
      page.append(seq);
    }
  }
});

// bot control panel (beepsky, medibots, cleanbots...)
registerWindow("botcontrol", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "section" },
    h("div", { class: "row" }, "Status: ", h("button", { class: d.on ? "selected" : "", onclick: () => c.act("power") }, d.on ? "On" : "Off")),
    h("div", null, `Mode: ${d.mode}`),
    h("div", { class: "dim" }, `Maintenance panel is ${d.open ? "opened" : "closed"}`),
    h("div", { class: "dim" }, d.silicon ? "" : `Behaviour controls are ${d.locked ? "locked" : "unlocked"}`)));
  if (d.locked) return;
  const s = h("div", { class: "section" }, h("div", { class: "row" }, "Auto Patrol: ", h("button", { class: d.autoPatrol ? "selected" : "", onclick: () => c.act("patrol") }, d.autoPatrol ? "On" : "Off")));
  for (const [id, label, val] of d.settings as [string, string, boolean | string][]) s.append(h("div", { class: "row" }, `${label}: `, h("button", { class: val === true ? "selected" : "", onclick: () => c.act("setting", { id }) }, typeof val === "boolean" ? (val ? "Yes" : "No") : val)));
  if (d.silicon) s.append(h("div", { class: "row" }, h("button", { onclick: () => c.act("hack") }, d.hacked ? "Reset programming" : "Hack bot")));
  c.body.append(s);
});

// Photos: the server sends what everything looked like, we paint it
registerWindow("photo", (c) => {
  const p = c.data.picture;
  const canvas = h("canvas", { style: "image-rendering:pixelated; background:#000; display:block; margin:0 auto" }) as HTMLCanvasElement;
  void paintPicture(canvas, p, 2);
  // What's written on the back
  const scribble = c.data.scribble as string | null | undefined;
  c.body.append(canvas, scribble ? h("div", { style: "margin-top:6px" }, "Written on the back:", h("br"), h("i", null, scribble)) : "");
});

// text adventure screens (orion trail). The server escapes everything it puts in lines
registerWindow("textgame", (c) => {
  const d = c.data;
  c.body.append(h("h2", { style: "text-align:center; margin:4px 0 8px" }, d.title));
  for (const l of d.lines as string[]) c.body.append(h("div", { style: "margin:4px 0", html: l }));
  const btns = h("div", { style: "display:flex; flex-direction:column; align-items:flex-end; gap:4px; margin-top:10px" });
  for (const b of d.buttons as { act: string; label: string; params?: Record<string, unknown> }[]) btns.append(h("button", { onclick: () => c.act(b.act, b.params ?? {}) }, b.label));
  c.body.append(btns);
});

// slot machine
registerWindow("slots", (c) => {
  const d = c.data;
  const grid = h("div", { style: "font-family:'Courier New',monospace; font-size:22px; text-align:center; letter-spacing:8px; margin:8px 0" });
  const colors: Record<string, string> = { "7": "red", "&": "orange", "@": "yellow", "$": "lime", "?": "#59f", "#": "grey", "!": "white", "%": "fuchsia" };
  for (let i = 0; i < 3; i++) grid.append(h("div", { style: i === 1 ? "background:#222" : "" }, ...d.reels.map((r: string[]) => h("span", { style: `color:${colors[r[i]] ?? "white"}` }, r[i]))));
  c.body.append(grid,
    h("div", null, `Credit remaining: ${d.balance} | ${d.price} credits per spin`),
    h("div", { class: "dim" }, `Plays: ${d.plays} | Jackpots: ${d.jackpots} | Prize pool: ${d.money}`),
    h("div", { class: "row" }, h("button", { disabled: d.working, onclick: () => c.act("spin") }, d.working ? "Spinning..." : "Play!"), h("button", { disabled: d.working || !d.balance, onclick: () => c.act("refund") }, "Refund balance")),
    h("div", { class: "dim" }, `Accepts ${d.coins ? "coins" : "holochips"}. Alt-click your ID to withdraw a holochip.`));
});

// Prisoner management
registerWindow("prisoner", (c) => {
  const d = c.data;
  if (!d.authenticated) return void c.body.append(h("button", { onclick: () => c.act("login") }, "Log In"));
  c.body.append(h("div", { class: "row" }, h("button", { onclick: () => c.act("logout") }, "Log Out")));
  const chem = h("div", { class: "section" }, h("h3", null, "Chemical Implants"));
  if (!d.chem.length) chem.append(h("div", { class: "dim" }, "None found."));
  for (const x of d.chem) chem.append(h("div", { class: "row" }, `${x.host} (${x.units}u) `, ...[1, 5, 10].map((n) => h("button", { onclick: () => c.act("inject", { id: x.id, amount: n }) }, `(${n})`))));
  const tr = h("div", { class: "section" }, h("h3", null, "Tracking Implants"));
  if (!d.track.length) tr.append(h("div", { class: "dim" }, "None found."));
  for (const x of d.track) {
    const msg = h("input", { placeholder: "message", "data-key": `m${x.id}`, style: "width:120px" }) as HTMLInputElement;
    tr.append(h("div", { class: "row" }, `${x.host} | ${x.loc} | Health: ${x.health} `, msg, h("button", { onclick: () => c.act("warn", { id: x.id, text: msg.value }) }, "Message")));
  }
  const id = h("div", { class: "section" }, h("h3", null, "Prisoner ID"));
  if (d.id) {
    const g = h("input", { type: "number", value: String(d.id.goal), style: "width:70px", "data-key": "goal" }) as HTMLInputElement;
    id.append(h("div", null, `${d.id.name}: ${d.id.points}/${d.id.goal} points`), h("div", { class: "row" }, "Goal: ", g, h("button", { onclick: () => c.act("goal", { value: Number(g.value) }) }, "Set"), h("button", { onclick: () => c.act("eject") }, "Eject")));
  } else id.append(h("div", { class: "dim" }, "Insert a prisoner ID."));
  c.body.append(chem, tr, id);
});

// operating computer + mech bay console
registerWindow("operating", (c) => {
  const d = c.data;
  if (!d.table) return void c.body.append(h("div", { class: "bad" }, "No table detected"));
  c.body.append(h("div", { class: "row" },
    h("button", { class: d.menu === 1 ? "selected" : "", onclick: () => c.act("change_menu", { menu: 1 }) }, "Patient State"),
    h("button", { class: d.menu === 2 ? "selected" : "", onclick: () => c.act("change_menu", { menu: 2 }) }, "Surgery Procedures")));
  if (d.menu === 2) {
    const s = h("div", { class: "section" }, h("h3", null, "Advanced Surgery Procedures"), h("button", { onclick: () => c.act("sync") }, "Sync Research Database"));
    for (const x of d.surgeries ?? []) s.append(h("div", { class: "section" }, h("b", null, x.name), h("div", { class: "dim" }, x.desc)));
    return void c.body.append(s);
  }
  const p = d.patient;
  const ps = h("div", { class: "section" }, h("h3", null, "Patient State"));
  if (!p) ps.append(h("div", { class: "dim" }, "No patient detected"));
  else {
    const pct = (v: number) => Math.round(((v - p.minHealth) / (p.maxHealth - p.minHealth)) * 100);
    ps.append(h("div", null, "State: ", h("span", { class: p.statstate }, p.stat)), h("div", null, `Blood Type: ${p.bloodType}`),
      h("div", null, `Health: ${Math.round(p.health)}`), bar(pct(p.health), p.health >= 0 ? "" : "#d33"));
    for (const [label, v] of [["Brute", p.bruteLoss], ["Burn", p.fireLoss], ["Toxin", p.toxLoss], ["Respiratory", p.oxyLoss]] as [string, number][]) ps.append(h("div", null, `${label}: ${Math.round(v)}`), bar(Math.round((v / p.maxHealth) * 100), "#d33"));
  }
  c.body.append(ps);
  if (!p) return;
  const s = h("div", { class: "section" }, h("h3", null, "Initiated Procedures"));
  if (!d.procedures?.length) s.append(h("div", { class: "dim" }, "No Active Procedures"));
  for (const o of d.procedures ?? []) {
    const box = h("div", { class: "section" }, h("b", null, o.name), h("div", null, `Next Step: ${o.nextStep}${o.chemsNeeded ? ` (Required chemicals: ${o.chemsNeeded})` : ""}`));
    if (o.alternativeStep) box.append(h("div", null, `Alternative Step: ${o.alternativeStep}${o.altChemsNeeded ? ` (Required chemicals: ${o.altChemsNeeded})` : ""}`));
    s.append(box);
  }
  c.body.append(s);
});
registerWindow("mechbay", (c) => {
  const d = c.data;
  if (!d.port) return void c.body.append(h("div", { class: "bad" }, "No recharge port detected."));
  if (!d.mech) return void c.body.append(h("div", { class: "dim" }, "No exosuit in the bay."));
  c.body.append(h("div", null, h("b", null, d.mech.name)), h("div", null, `Integrity: ${d.mech.integrity}%`), bar(d.mech.integrity),
    h("div", null, d.mech.charge === null ? "No power cell installed." : `Power: ${d.mech.charge}%`), d.mech.charge !== null ? bar(d.mech.charge) : "");
});

// Cargo bounty console
// Canvases: click a square with a crayon in hand to paint it, soap or a rag to scrub it
registerWindow("canvas", (c) => {
  const d = c.data;
  const grid = h("div", { style: `display:grid; grid-template-columns:repeat(${d.w}, 14px); gap:0; justify-content:center; margin:6px auto; border:2px solid #6b4a2b; width:max-content` });
  for (let y = d.h - 1; y >= 0; y--) for (let x = 0; x < d.w; x++) {
    grid.append(h("div", { style: `width:14px; height:14px; background:${d.pixels[y * d.w + x]}; cursor:${d.brush ? "crosshair" : "default"}`, onclick: () => d.brush && c.act("paint", { x, y }) }));
  }
  c.body.append(grid, h("div", { class: "dim", style: "text-align:center" }, d.brush ? h("span", null, "Brush: ", h("span", { style: `display:inline-block; width:10px; height:10px; background:${d.brush}; border:1px solid #888` })) : "Hold a crayon to paint, or soap to scrub."));
});

// MULEbot panel (tgui mulebot): power, status, load and destination; the controls unlock for silicons or by swipe
registerWindow("mulebot", (c) => {
  const d = c.data;
  const btn = (label: string, act: string, on = false, dis = false) => h("button", { class: on ? "selected" : "", disabled: dis, onclick: () => c.act(act) }, label);
  const locked = d.locked && !d.siliconUser;
  c.body.append(h("div", { class: "section" },
    h("div", { class: "row" }, "Status: ", h("span", { class: d.modeStatus || "" }, d.mode), " ", btn(d.on ? "On" : "Off", "power", d.on, locked),
      d.siliconUser ? btn(d.locked ? "Locked" : "Unlocked", "lock", d.locked) : ""),
    h("div", null, `Cell: ${d.cell ? `${d.cellPercent}%` : "No Cell"}`),
    h("div", null, "Load: ", d.load ?? h("span", { class: "dim" }, "None"), " ", btn("Unload", "unload", false, locked || !d.load)),
    d.haspai ? h("div", null, "pAI: ", btn("Eject pAI", "ejectpai", false, locked)) : "",
    h("div", null, "Destination: ", d.destination ?? h("span", { class: "dim" }, "None"))));
  if (locked) return void c.body.append(h("div", { class: "dim" }, "Swipe an ID card to unlock the controls."));
  c.body.append(h("div", { class: "section" },
    h("div", { class: "row" }, btn("Stop", "stop"), btn("Go", "go"), btn("Home", "home")),
    h("div", { class: "row" }, btn("Set Destination", "destination"), btn("Set ID", "setid"), btn("Set Home", "sethome")),
    h("div", { class: "row" }, btn("Auto-Return", "autoret", d.autoReturn), btn("Auto-Pickup", "autopick", d.autoPickup), btn("Delivery Report", "report", d.reportDelivery))));
});

// Holopad: request the AI, call another pad, answer incoming calls
registerWindow("holopad", (c) => {
  // The pad's menu, or what it shows in its place: links, rules and text, one a line
  for (const line of c.data.lines as any[]) {
    if (line.rule) c.body.append(h("hr"));
    else if (line.text !== undefined) c.body.append(h("div", null, line.text));
    else c.body.append(h("div", null, h("a", { href: "#", onclick: (e: Event) => (e.preventDefault(), c.act(line.act, line.params ?? {})) }, line.label)));
  }
});

// ---- nanites ----
/** One nanite program, with knobs if `edit` is given (the programmer) */
function naniteProgram(c: WinCtx, p: any, edit: ((act: string, params?: Record<string, unknown>) => void) | null, extra?: HTMLElement) {
  const box = h("div", { class: "section" }, h("div", { class: "row" }, h("b", null, p.name), extra ?? ""), h("div", { class: "dim" }, p.desc));
  if (p.activated !== undefined) box.append(h("div", null, `Status: ${p.activated ? "Active" : "Inactive"} | Use rate: ${p.useRate}${p.canTrigger ? ` | Trigger cost: ${p.triggerCost}, cooldown ${p.triggerCooldown}s` : ""}`));
  const numIn = (key: string, value: number, act: string, params: Record<string, unknown> = {}) => {
    const i = h("input", { type: "number", value: String(value), style: "width:70px", "data-key": `${key}` }) as HTMLInputElement;
    i.addEventListener("change", () => edit!(act, { ...params, value: Number(i.value) }));
    return i;
  };
  if (edit) {
    box.append(h("div", { class: "row" }, h("button", { class: p.activated ? "selected" : "", onclick: () => edit("toggle_active") }, p.activated ? "Active" : "Inactive")));
    box.append(h("div", { class: "row" }, "Activation delay (s): ", numIn("ad", p.activationDelay, "set_activation_delay"), " Timer (s): ", numIn("tm", p.timer, "set_timer"),
      " ", h("select", { onchange: (e: Event) => edit("set_timer_type", { value: (e.target as HTMLSelectElement).value }) }, ...(c.data.disk?.timerTypes ?? []).filter((t: string) => t !== "Trigger" || p.canTrigger).map((t: string) => h("option", { value: t, selected: t === p.timerType }, t)))));
    box.append(h("div", { class: "row" }, "Activation: ", numIn("ca", p.activationCode, "set_code", { which: "activation" }), " Deactivation: ", numIn("cd", p.deactivationCode, "set_code", { which: "deactivation" })));
    box.append(h("div", { class: "row" }, "Kill: ", numIn("ck", p.killCode, "set_code", { which: "kill" }), p.canTrigger ? h("span", null, " Trigger: ", numIn("ct", p.triggerCode, "set_code", { which: "trigger" })) : ""));
    for (const s of p.extra ?? []) {
      let input: HTMLElement;
      if (s.kind === "choice") input = h("select", { onchange: (e: Event) => edit("set_extra", { name: s.name, value: (e.target as HTMLSelectElement).value }) }, ...s.choices.map((o: string) => h("option", { value: o, selected: o === s.value }, o)));
      else {
        const i = h("input", { type: s.kind === "number" ? "number" : "text", value: String(s.value), style: s.kind === "number" ? "width:70px" : "width:220px", "data-key": `x_${s.name}` }) as HTMLInputElement;
        i.addEventListener("change", () => edit("set_extra", { name: s.name, value: i.value }));
        input = i;
      }
      box.append(h("div", { class: "row" }, `${s.name}: `, input));
    }
  } else if (p.activationCode !== undefined) {
    box.append(h("div", { class: "dim" }, `Codes: activate ${p.activationCode} / deactivate ${p.deactivationCode} / kill ${p.killCode}${p.canTrigger ? ` / trigger ${p.triggerCode}` : ""} | Delay ${p.activationDelay}s, timer ${p.timer}s (${p.timerType})`));
    for (const s of p.extra ?? []) box.append(h("div", { class: "dim" }, `${s.name}: ${s.value}`));
  }
  return box;
}
const diskRow = (c: WinCtx) => h("div", { class: "row" }, "Disk: ", c.data.disk ? h("span", null, `${c.data.disk.name} `, h("button", { onclick: () => c.act("eject") }, "Eject")) : h("span", { class: "dim" }, "none inserted"));

registerWindow("nanitehub", (c) => {
  const d = c.data;
  c.body.append(diskRow(c));
  if (d.disk) c.body.append(h("div", { class: "row" }, `Program on disk: ${d.disk.program ?? "none"} `, d.disk.program ? h("button", { onclick: () => c.act("clear") }, "Clear") : ""));
  const cats = Object.keys(d.categories).sort();
  if (!cats.length) c.body.append(h("div", { class: "dim" }, "No nanite programs researched yet."));
  for (const cat of cats) c.body.append(h("div", { class: "section" }, h("h3", null, cat), ...d.categories[cat].map((p: any) => h("div", { class: "row", title: p.desc }, h("button", { disabled: !d.disk, onclick: () => c.act("download", { id: p.id }) }, "Download"), ` ${p.name}`))));
});

registerWindow("naniteprogrammer", (c) => {
  const d = c.data;
  c.body.append(diskRow(c));
  if (!d.disk) return;
  if (!d.disk.program) return void c.body.append(h("div", { class: "dim" }, "Blank disk."));
  c.body.append(naniteProgram(c, d.disk.program, (act, params) => c.act(act, params ?? {})));
});

registerWindow("nanitecloud", (c) => {
  const d = c.data;
  c.body.append(diskRow(c));
  const idIn = h("input", { type: "number", min: "1", max: "100", style: "width:60px", "data-key": "newcloud" }) as HTMLInputElement;
  c.body.append(h("div", { class: "row" }, "Backups: ", ...d.backups.map((id: number) => h("button", { class: d.view === id ? "selected" : "", onclick: () => c.act("set_view", { view: id }) }, `#${id}`)), " New ID: ", idIn, h("button", { onclick: () => c.act("create_backup", { id: Number(idIn.value) }) }, "Create")));
  if (!d.view) return;
  c.body.append(h("div", { class: "row" }, h("b", null, `Cloud backup #${d.view}`), " ", h("button", { disabled: !d.disk?.program, onclick: () => c.act("upload_program") }, "Upload program from disk"), h("button", { onclick: () => c.act("delete_backup") }, "Delete backup")));
  for (const p of d.programs) c.body.append(naniteProgram(c, p, null, h("button", { onclick: () => c.act("remove_program", { id: p.id }) }, "Remove")));
});

registerWindow("nanitechamber", (c) => {
  const d = c.data;
  c.body.append(diskRow(c));
  if (!d.chamber) return void c.body.append(h("div", { class: "bad" }, "No chamber detected."));
  c.body.append(h("div", { class: "row" }, h("button", { class: d.chamber.locked ? "selected" : "", disabled: d.chamber.busy, onclick: () => c.act("toggle_lock") }, d.chamber.locked ? "Locked" : "Unlocked"), d.chamber.busy ? h("span", { class: "average" }, ` ${d.chamber.message}`) : ""));
  if (!d.occupant) return void c.body.append(h("div", { class: "dim" }, "No occupant detected."));
  c.body.append(h("div", null, `Occupant: ${d.occupant.name}`));
  const n = d.occupant.nanites;
  if (!n) return void c.body.append(h("button", { disabled: d.chamber.busy || !d.occupant.compatible, onclick: () => c.act("nanite_injection") }, "Implant Nanites"));
  const safety = h("input", { type: "number", value: String(n.safety), style: "width:60px", "data-key": "safety" }) as HTMLInputElement;
  safety.addEventListener("change", () => c.act("set_safety", { value: Number(safety.value) }));
  const cloud = h("input", { type: "number", value: String(n.cloudId), style: "width:60px", "data-key": "cloud" }) as HTMLInputElement;
  cloud.addEventListener("change", () => c.act("set_cloud", { value: Number(cloud.value) }));
  c.body.append(h("div", { class: "section" }, h("div", null, `Nanite volume: ${n.volume}/${n.max} | Growth: ${n.regen}/s`), h("div", { class: "row" }, "Safety threshold: ", safety, " Cloud ID: ", cloud),
    h("div", { class: "row" }, h("button", { disabled: d.chamber.busy || !d.disk?.program, onclick: () => c.act("add_program") }, "Install program from disk"))));
  for (const p of n.programs) c.body.append(naniteProgram(c, p, null, h("button", { disabled: d.chamber.busy, onclick: () => c.act("remove_program", { id: p.id }) }, "Uninstall")));
});

registerWindow("naniteremote", (c) => {
  const d = c.data;
  if (d.locked) return void c.body.append(h("div", { class: "bad" }, "This remote is locked. Alt-click with robotics access to unlock."));
  const numIn = (key: string, value: number, act: string) => {
    const i = h("input", { type: "number", value: String(value), style: "width:70px", "data-key": key }) as HTMLInputElement;
    i.addEventListener("change", () => c.act(act, { value: Number(i.value) }));
    return i;
  };
  c.body.append(h("div", { class: "row" }, "Mode: ", ...d.modes.map((m: string) => h("button", { class: d.mode === m ? "selected" : "", onclick: () => c.act("select_mode", { mode: m }) }, m))));
  if (d.comm) {
    const msg = h("input", { value: d.commMessage, style: "width:220px", "data-key": "msg" }) as HTMLInputElement;
    msg.addEventListener("change", () => c.act("set_message", { value: msg.value }));
    c.body.append(h("div", { class: "row" }, "Comm code: ", numIn("cc", d.commCode, "set_comm_code")), h("div", { class: "row" }, "Message: ", msg));
  } else c.body.append(h("div", { class: "row" }, "Signal code: ", numIn("code", d.code, "set_code")));
  if (d.mode === "Relay") c.body.append(h("div", { class: "row" }, "Relay channel: ", numIn("relay", d.relayCode, "set_relay_code")));
  const nm = h("input", { placeholder: "preset name", style: "width:140px", "data-key": "save" }) as HTMLInputElement;
  c.body.append(h("div", { class: "row" }, nm, h("button", { onclick: () => c.act("save", { name: nm.value }) }, "Save"), h("button", { onclick: () => c.act("lock") }, "Lock")));
  for (const s of d.saved) c.body.append(h("div", { class: "row" }, `${s.name} (${s.mode}, code ${s.commCode ?? s.code}) `, h("button", { onclick: () => c.act("load", { id: s.id }) }, "Load"), h("button", { onclick: () => c.act("remove_save", { id: s.id }) }, "X")));
});

// Gravity generator
registerWindow("gravgen", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "row" }, "Gravity Generator Breaker: ", h("button", { class: d.breaker ? "selected" : "", onclick: () => !d.breaker && c.act("toggle") }, "ON"), h("button", { class: d.breaker ? "" : "selected", onclick: () => d.breaker && c.act("toggle") }, "OFF")),
    h("div", { class: "section" }, d.charging ? h("div", null, h("span", { class: "bad" }, "WARNING"), ` Radiation Detected. ${d.charging}`) : h("div", null, d.on ? "Powered." : "Unpowered."), h("div", null, `Gravity Charge: ${d.charge}%`)));
});

// Teleporter console
registerWindow("teleporter", (c) => {
  const d = c.data;
  if (!d.station) return void c.body.append(h("div", { class: "bad" }, "No power station linked."));
  if (!d.hub) return void c.body.append(h("div", { class: "bad" }, "No hub linked."));
  c.body.append(h("div", { class: "section" }, h("div", null, `Current regime: ${d.regime}`), h("div", null, `Current target: ${d.target ?? "None"}`), h("div", null, "Calibration: ", h("span", { class: d.calibration === "Optimal" ? "good" : d.calibration === "In Progress" ? "average" : "bad" }, d.calibration))),
    h("div", { class: "row" }, h("button", { onclick: () => c.act("regime") }, "Change regime"), h("button", { onclick: () => c.act("calibrate") }, "Calibrate Hub")),
    h("div", { class: "section" }, h("h3", null, "Set target"), ...(d.options.length ? d.options.map((o: any) => h("div", null, h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); c.act("target", { id: o.id }); } }, o.name))) : [h("div", { class: "dim" }, "Nothing to lock onto.")])));
});

// Atmospherics monitoring / tank control
registerWindow("atmoscontrol", (c) => {
  const d = c.data;
  if (!d.sensors.length) c.body.append(h("div", { class: "dim" }, "No sensors connected."));
  for (const s of d.sensors) {
    const box = h("div", { class: "section" }, h("h3", null, s.name), h("div", null, `Pressure: ${s.info.pressure} kPa | Temperature: ${s.info.temperature} K`));
    for (const [g, pct] of Object.entries(s.info.gases)) box.append(h("div", { class: "dim" }, `${g}: ${pct}%`));
    c.body.append(box);
  }
  if (!d.tank) return;
  const num = (key: string, value: number, act: string) => {
    const i = h("input", { type: "number", value: String(value), style: "width:80px", "data-key": key }) as HTMLInputElement;
    i.addEventListener("change", () => c.act(act, { value: Number(i.value) }));
    return i;
  };
  c.body.append(h("div", { class: "section" }, h("h3", null, "Input"), d.input ? h("div", { class: "row" }, h("button", { class: d.input.on ? "selected" : "", onclick: () => c.act("input") }, d.input.on ? "Injecting" : "Off"), " Rate (L/s): ", num("rate", d.input.rate, "rate")) : h("div", { class: "bad" }, "No input injector found.")),
    h("div", { class: "section" }, h("h3", null, "Output"), d.output ? h("div", { class: "row" }, h("button", { class: d.output.on ? "selected" : "", onclick: () => c.act("output") }, d.output.on ? "Open" : "Closed"), " Max output pressure (kPa): ", num("pres", d.output.pressure, "pressure")) : h("div", { class: "bad" }, "No output vent found.")));
});

// The AI's airlock control (tgui ai_airlock.ract). A ui-button is only disabled when its state is "disabled",
// so the original's boolean states (the cut-wire ones, bolted or welded door control) leave the buttons live
registerWindow("ai_airlock", (c) => {
  const d = c.data;
  const W = d.wires;
  const stateClass = (s: number) => (s === 2 ? "good" : s === 1 ? "average" : "bad");
  const cut = () => ["[ ", h("span", { class: "bad" }, "Wires have been cut"), " ]"];
  const btn = (label: string, action: string, opts: { disabled?: boolean; selected?: boolean } = {}) =>
    h("button", { class: opts.selected ? "selected" : "", disabled: !!opts.disabled, onclick: () => c.act(action) }, label);
  const section = (label: string, left: (Node | string)[], right: (Node | string)[]) =>
    h("div", { class: "row" }, h("span", { style: "width:140px" }, label), h("span", { style: "flex:1" }, ...left), h("span", null, ...right));
  const power = (label: string, on: number, w1: boolean, w2: boolean, left: number, action: string) =>
    section(label, [h("span", { class: stateClass(on) }, on ? "Online" : "Offline"), " ", ...(!w1 || !w2 ? cut() : left > 0 ? [`[ ${left} seconds left ]`] : [])], [btn("Disrupt", action, { disabled: !on })]);
  const toggle = (label: string, wire: boolean, on: boolean, onAct: string, offAct: string, onLabel = "Enabled", offLabel = "Disabled") =>
    section(label, wire ? [] : cut(), [btn(onLabel, onAct, { selected: on }), " ", btn(offLabel, offAct, { selected: !on })]);
  const shockLeft = !W.shock ? cut()
    : [...(d.shock_timeleft > 0 ? ["[ ", h("span", { class: "bad" }, `${d.shock_timeleft} seconds left`), " ]"] : []), ...(d.shock_timeleft === -1 ? ["[ ", h("span", { class: "bad" }, "Permanent"), " ]"] : [])];
  const stuck = d.locked || d.welded;
  c.body.append(
    h("div", { class: "section" }, h("h3", null, "Power Status"),
      power("Main", d.power.main, W.main_1, W.main_2, d.power.main_timeleft, "disrupt-main"),
      power("Backup", d.power.backup, W.backup_1, W.backup_2, d.power.backup_timeleft, "disrupt-backup"),
      section("Electrify", [h("span", { class: stateClass(d.shock) }, d.shock === 2 ? "Safe" : "Electrified"), " ", ...shockLeft],
        [btn("Restore", "shock-restore", { disabled: !(W.shock && d.shock === 0) }), " ", btn("Set (Temporary)", "shock-temp"), " ", btn("Set (Permanent)", "shock-perm")])),
    h("div", { class: "section" }, h("h3", null, "Access & Door Control"),
      toggle("ID Scan", W.id_scanner, d.id_scanner, "idscan-on", "idscan-off"),
      toggle("Emergency Access", true, d.emergency, "emergency-on", "emergency-off"),
      h("br"),
      section("Door bolts", W.bolts ? [] : cut(), [btn("Raised", "bolt-raise", { selected: !d.locked }), " ", btn("Dropped", "bolt-drop", { selected: d.locked })]),
      toggle("Door bolt lights", W.lights, d.lights, "light-on", "light-off"),
      toggle("Door force sensors", W.safe, d.safe, "safe-on", "safe-off"),
      toggle("Door timing safety", W.timing, d.speed, "speed-on", "speed-off"),
      h("br"),
      section("Door control",
        stuck ? ["[ ", h("span", { class: "bad" }, `Door is ${(d.locked ? "bolted" : "") + (d.locked && d.welded ? " and " : "") + (d.welded ? "welded" : "")}`), " ]"] : [],
        [btn("Open door", "open-close", { disabled: !stuck && d.opened }), " ", btn("Close door", "open-close", { disabled: !stuck && !d.opened })])),
  );
});

// The brig cell timer (tgui brig_timer.ract)
registerWindow("brig_timer", (c) => {
  const d = c.data;
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = (label: string, adjust: number) => h("button", { onclick: () => c.act("time", { adjust }) }, label);
  const preset = (p: string, label: string) => h("button", { onclick: () => c.act("preset", { preset: p }) }, label);
  c.body.append(h("div", { class: "section" },
    h("h3", null, "Cell Timer ",
      h("button", { class: d.timing ? "selected" : "", onclick: () => c.act(d.timing ? "stop" : "start") }, d.timing ? "Stop" : "Start"), " ",
      h("button", { class: d.flash_charging ? "disabled" : "", onclick: () => c.act("flash") }, d.flash_charging ? "Recharging" : "Flash")),
    h("div", { class: "row" }, time("<<", -600), " ", time("<", -100), " ", h("span", null, `${pad(d.minutes)}:${pad(d.seconds)}`), " ", time(">", 100), " ", time(">>", 600)),
    h("div", { class: "row" }, preset("short", "Short"), " ", preset("medium", "Medium"), " ", preset("long", "Long"))));
});
