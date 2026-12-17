// Windows for machines: apc, smes, canister, air alarm, radio
import { h } from "../ui/dom";
import { registerWindow, type WinCtx } from "./windows";
import { paintPicture } from "./picture";
import { iconImg } from "./icons";
import { askText } from "./dialogs";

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
      h("div", { class: "reagents" }, ...Object.keys(d.recipes ?? {}).map((k) => h("button", { onclick: () => c.act("dispense_recipe", { recipe: k }) }, k)))),
    h("div", { class: "section" }, h("h3", null, "Dispense ", ...amounts.map((a) => h("button", { class: d.amount == a ? "selected" : "", onclick: () => c.act("amount", { target: a }) }, `+${a}`))),
      h("div", { class: "reagents" }, ...(d.chemicals ?? []).map((r: any) => h("button", { onclick: () => c.act("dispense", { reagent: r.id }) }, r.title)))),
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
    h("div", { class: "reagents" }, ...(d.chemicals ?? []).map((r: any) => h("button", { class: d.current_reagent == r.id ? "selected" : "", onclick: () => c.act("select", { reagent: r.id }) }, r.title)))));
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
      return h("button", { class: p.id == d.chosenPillStyle ? "selected" : "", onclick: () => c.act("pillStyle", { id: p.id }) }, h("img", { src: `/assets/pill_icons/${state}.png` }));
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

// security.dm: citations (fines, paid with a holochip in hand), minor crimes and major crimes
function recordCrimes(c: any, sel: any) {
  const del = (kind: string, cid: number) => h("button", { onclick: () => c.act("crime_delete", { id: sel.id, kind, cid }) }, "X");
  const cites = h("div", { class: "section" },
    h("h3", null, "Citations ", h("button", { onclick: async () => { const cr = await askText("Please input citation crime:"); if (!cr) return; const fine = await askText("Please input citation fine:", "50"); if (fine !== null) c.act("citation", { id: sel.id, crime: cr, fine: Number(fine) }); } }, "Add New")),
    ...sel.citations.map((x: any) => {
      const owed = x.fine - x.paid;
      return h("div", null, `${x.time} ${x.crime}: $${x.fine} (${x.author}) `, owed > 0 ? h("button", { onclick: () => c.act("pay", { id: sel.id, cid: x.dataId }) }, `Pay $${owed}`) : h("span", { class: "good" }, "All Paid Off "), del("citation", x.dataId));
    }));
  const crimes = (title: string, kind: string, list: any[]) => h("div", { class: "section" },
    h("h3", null, `${title} `, h("button", { onclick: async () => { const cr = await askText(`Please input ${kind} crime names:`); if (cr) c.act("crime", { id: sel.id, kind, crime: cr, details: (await askText(`Please input ${kind} crime details:`)) ?? "" }); } }, "Add New")),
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

// The crew monitor (tgui crew.ract)
const DEPARTMENT_COLOURS: [number, number, string][] = [[0, 0, "#C06616"], [10, 19, "#E74C3C"], [20, 29, "#3498DB"], [30, 39, "#9B59B6"], [40, 49, "#F1C40F"], [50, 59, "#F39C12"], [200, 229, "#00C100"]];
registerWindow("crewmonitor", (c) => {
  const health = (colour: string) => h("span", { class: "crew-health", style: `background:${colour}` });
  const colourOf = (ijob: number | null) => DEPARTMENT_COLOURS.find(([from, to]) => ijob !== null && ijob >= from && ijob <= to)?.[2] ?? "#C38312";
  const damageColour = (total: number) => (total <= 0 ? "#17d568" : total <= 25 ? "#2ecc71" : total <= 50 ? "#e67e22" : total <= 75 ? "#ed5100" : "#ed2814");
  const table = h("table", { class: "crew" }, h("tr", null, ...["Name", "Status", "Vitals", "Position", ...(c.data.linkAllowed ? ["Tracking"] : [])].map((t) => h("th", null, t))));
  for (const m of c.data.sensors) {
    const vitals: [number, string][] = m.vitals ? m.vitals.map((n: number, i: number) => [n, ["#3498db", "#2ecc71", "#e67e22", "#e74c3c"][i]]) : [];
    const damage = vitals.reduce((sum, [n]) => sum + n, 0);
    table.append(h("tr", null,
      h("td", { style: `color:${colourOf(m.ijob)}${m.ijob !== null && m.ijob % 10 === 0 ? ";font-weight:bold" : ""}` }, `${m.name} (${m.assignment})`),
      h("td", null, health(m.vitals ? damageColour(damage) : m.lifeStatus ? "#17d568" : "#ed2814")),
      h("td", null, ...(m.vitals ? ["( ", ...vitals.flatMap(([n, colour], i) => [...(i ? [" / "] : []), h("span", { style: `color:${colour}` }, String(n))]), " )"] : [m.lifeStatus ? "Alive" : "Dead"])),
      h("td", null, m.area ?? "N/A"),
      ...(c.data.linkAllowed ? [h("td", null, h("button", { disabled: !m.canTrack, onclick: () => c.act("select_person", { name: m.name }) }, "Track"))] : []),
    ));
  }
  c.body.append(table);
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

// The slot machine (slotmachine.dm ui_interact())
const SLOT_COLORS: Record<string, string> = { "7": "red", "&": "orange", "@": "yellow", $: "green", "?": "blue", "#": "grey", "!": "white", "%": "fuchsia" };
registerWindow("slots", (c) => {
  const d = c.data;
  const line = (i: number) => h("div", null, "| ", ...d.reels.flatMap((reel: string[]) => ["[", h("span", { style: `color:${SLOT_COLORS[reel[i]]}` }, reel[i]), "] | "]));
  const reels = h("div", { style: "font-family:'Courier New',monospace; text-align:center; white-space:pre" },
    h("div", null, "/*****^*****^*****^*****^*****\\"), line(0), line(1), line(2), h("div", null, "\\*****v*****v*****v*****v*****/"));
  if (d.working) return void c.body.append(reels);
  c.body.append(
    h("div", null, "Five credits to play!"),
    h("div", null, h("b", null, "Prize Money Available: "), `${d.money} (jackpot payout is ALWAYS 100%!)`),
    h("div", null, h("b", null, "Credit Remaining: "), String(d.balance)),
    h("div", null, `${d.plays} players have tried their luck today, and ${d.jackpots} have won a jackpot!`),
    h("hr"),
    h("div", { class: "row" }, h("button", { onclick: () => c.act("spin") }, "Play!")),
    reels,
    d.balance > 0 ? h("div", { class: "row" }, h("button", { onclick: () => c.act("refund") }, "Refund balance")) : "",
  );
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
  // The mech bay power console (tgui mech_bay_power_console.ract)
  const d = c.data;
  const port = d.recharge_port;
  const STATE = { good: "", average: "#c90", bad: "#d33" } as const;
  const section = (label: string, ...content: any[]) => h("div", { class: "row" }, label ? h("span", { class: "label", style: "min-width:80px" }, label) : "", ...content);
  const labelled = (value: number, max: number, state: keyof typeof STATE, text: string) => h("div", { style: "flex:1" }, bar((value / Math.max(1, max)) * 100, STATE[state]), h("div", { class: "dim", style: "text-align:center" }, text));
  const box = h("div", { class: "section" }, h("h3", null, "Mech Status"));
  if (port) {
    const mech = port.mech;
    if (mech) {
      const healthState = mech.health > mech.maxhealth / 1.5 ? "good" : mech.health > mech.maxhealth / 3 ? "average" : "bad";
      box.append(section("Integrity", labelled(mech.health, mech.maxhealth, healthState, `${Math.round(mech.health)}/${mech.maxhealth}`)));
      if (mech.cell) {
        const { charge, maxcharge } = mech.cell;
        const chargeState = charge >= maxcharge / 1.5 ? "good" : charge >= maxcharge / 3 ? "average" : "bad";
        box.append(section("Power", labelled(charge, maxcharge, chargeState, `${Math.round(charge)}/${Math.round(maxcharge)}`)));
      } else box.append(section("Power", h("span", { class: "bad" }, "Cell Missing")));
    } else box.append(section("", "Mech Not Found"));
  } else box.append(section("", "Recharging Port Not Found"), h("button", { onclick: () => c.act("reconnect") }, "Reconnect"));
  c.body.append(box);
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
const naniteNotice = (text: string) => h("div", { class: "section average" }, text);
const naniteRow = (label: string, ...value: (string | Node)[]) => h("div", { class: "row" }, h("span", { class: "dim" }, `${label}: `), ...value);
const naniteBox = (title: string, ...children: (string | Node)[]) => h("div", { class: "section" }, h("h3", null, title), ...children);
/** A program's rows: those the console's scanning level doesn't reach aren't sent, and codes and timers only show when they're set */
function naniteProgramRows(p: any): HTMLElement[] {
  const rows = [naniteRow("Description", p.desc)];
  const set = (label: string, value: unknown) => void (value && rows.push(naniteRow(label, String(value))));
  if (p.activated !== undefined) {
    rows.push(naniteRow("Activation Status", p.activated ? "Active" : "Inactive"), naniteRow("Nanites Consumed", `${p.useRate}/s`));
    if (p.canTrigger) rows.push(naniteRow("Trigger Cost", String(p.triggerCost)), naniteRow("Trigger Cooldown", `${p.triggerCooldown} seconds`));
  }
  set("Activation Delay", p.activationDelay);
  if (p.timer) rows.push(naniteRow("Timer", String(p.timer)), naniteRow("Timer Type", p.timerType));
  set("Activation Code", p.activationCode);
  set("Deactivation Code", p.deactivationCode);
  set("Kill Code", p.killCode);
  set("Trigger Code", p.triggerCode);
  for (const s of p.extraSettings ?? []) rows.push(naniteRow(s.name, String(s.value)));
  return rows;
}
/** The "Program Disk" at the top of a console's window */
function naniteDisk(c: WinCtx) {
  const { disk } = c.data;
  if (!disk) return naniteBox("Program Disk", naniteNotice("Insert disk."));
  const eject = h("button", { onclick: () => c.act("eject") }, "Eject Disk");
  if (!disk.program) return naniteBox("Program Disk", eject, naniteNotice("No program detected."));
  return naniteBox("Program Disk", eject, naniteRow("Program Name", disk.program.name), ...naniteProgramRows(disk.program));
}

registerWindow("nanitehub", (c) => {
  const d = c.data;
  if (!d.disk) c.body.append(naniteNotice("Insert disk."));
  else {
    const program = d.disk.program;
    c.body.append(naniteBox("Program Disk",
      h("div", { class: "row" }, h("button", { onclick: () => c.act("eject") }, "Eject Disk"), h("button", { onclick: () => c.act("clear") }, "Delete Program")),
      ...(program ? [naniteRow("Program Name", program.name), naniteRow("Description", program.desc)] : [naniteNotice("No program installed.")])));
  }
  const download = (id: string, label: string) => h("button", { disabled: !d.disk, onclick: () => c.act("download", { program_id: id }) }, label);
  c.body.append(naniteBox("Programs",
    h("div", { class: "row" }, h("button", { onclick: () => c.act("set_category", { category: "Main" }) }, "Return"), h("button", { onclick: () => c.act("toggle_details") }, d.detailView ? "Compact View" : "Detailed View")),
    ...(d.category === "Main"
      ? d.categories.map((name: string) => h("div", { class: "row" }, h("button", { onclick: () => c.act("set_category", { category: name }) }, name)))
      : [naniteBox(d.category, ...d.programs.map((p: any) => (d.detailView
        ? h("div", { class: "section" }, h("b", null, p.name), h("div", null, p.desc), download(p.id, "Download"))
        : h("div", { class: "row" }, download(p.id, p.name)))))])));
});

registerWindow("naniteprogrammer", (c) => {
  const { disk } = c.data;
  if (!disk) return void c.body.append(naniteNotice("Insert a nanite program disk."));
  c.body.append(h("button", { onclick: () => c.act("eject") }, "Eject Disk"));
  const p = disk.program;
  if (!p) return void c.body.append(naniteNotice("No program detected."));
  const edit = (label: string, value: unknown, action: string, params: Record<string, unknown> = {}) =>
    h("div", { class: "row" }, h("button", { title: `Set ${label.toLowerCase()}`, onclick: () => c.act(action, params) }, "Set"), ` ${label}: ${value}`);
  c.body.append(
    naniteBox(p.name, p.desc),
    naniteBox("Program Info", h("div", null, `Nanites Consumed: ${p.useRate}`), p.canTrigger ? h("div", null, `Trigger Cost: ${p.triggerCost}u`) : ""),
    naniteBox("Status", h("button", { class: p.activated ? "selected" : "", onclick: () => c.act("toggle_active") }, p.activated ? "Active" : "Inactive")),
    naniteBox("Settings", edit("Activation Delay", p.activationDelay, "set_activation_delay"), edit("Timer", p.timer, "set_timer"), edit("Timer Type", p.timerType, "set_timer_type")),
    naniteBox("Codes",
      edit("Activation Code", p.activationCode, "set_code", { target_code: "activation" }),
      edit("Deactivation Code", p.deactivationCode, "set_code", { target_code: "deactivation" }),
      edit("Kill Code", p.killCode, "set_code", { target_code: "kill" }),
      p.canTrigger ? edit("Trigger Code", p.triggerCode, "set_code", { target_code: "trigger" }) : ""),
  );
  if (p.extraSettings.length) c.body.append(naniteBox("Special", ...p.extraSettings.map((s: any) => edit(s.name, s.value, "set_extra_setting", { target_setting: s.name }))));
});

registerWindow("nanitecloud", (c) => {
  const d = c.data;
  c.body.append(naniteDisk(c));
  if (!d.currentView) {
    c.body.append(naniteBox("Cloud Storage", h("button", { onclick: () => c.act("create_backup") }, "Create New Backup"),
      naniteBox("Active Backups", ...d.cloudBackups.map((id: number) => h("button", { onclick: () => c.act("set_view", { view: id }) }, `Backup #${id}`)))));
    return;
  }
  const back = h("button", { onclick: () => c.act("set_view", { view: 0 }) }, "Return");
  if (!d.cloudPrograms) return void c.body.append(naniteBox("Cloud Storage", back, naniteNotice("ERROR: Backup not found.")));
  c.body.append(naniteBox("Cloud Storage", back, h("button", { onclick: () => c.act("delete_backup") }, "Delete Backup"),
    naniteBox(`Backup #${d.currentView}`,
      d.disk?.program ? h("button", { class: "selected", onclick: () => c.act("upload_program") }, "Upload Program From Disk") : "",
      ...d.cloudPrograms.map((p: any) => naniteBox(p.name, h("button", { class: "danger", onclick: () => c.act("remove_program", { program_id: p.id }) }, "Uninstall"), ...naniteProgramRows(p))))));
});

registerWindow("nanitechamber", (c) => {
  const d = c.data;
  c.body.append(naniteDisk(c));
  if (d.status) return void c.body.append(naniteNotice(d.status));
  const n = d.nanites;
  c.body.append(naniteBox("Chamber",
    h("button", { onclick: () => c.act("toggle_lock") }, `${d.locked ? "Unlock" : "Lock"} Chamber`),
    h("div", null, h("b", null, "Occupant: "), d.occupantName),
    ...(n ? [] : [naniteNotice("No nanites detected."), h("button", { onclick: () => c.act("nanite_injection") }, "Implant Nanites")])));
  if (!n) return;
  c.body.append(naniteBox("Nanites",
    d.disk?.program ? h("button", { onclick: () => c.act("add_program") }, "Install Program From Disk") : "",
    naniteRow("Nanite Volume", String(n.naniteVolume)),
    naniteRow("Growth Rate", String(n.regenRate)),
    naniteRow("Safety Threshold", `${n.safetyThreshold} `, h("button", { onclick: () => c.act("set_safety") }, "Set")),
    naniteRow("Cloud ID", `${n.cloudId || "No Cloud"} `, h("button", { onclick: () => c.act("set_cloud") }, "Set")),
    naniteBox("Programs", ...n.programs.map((p: any) => naniteBox(p.name, h("button", { onclick: () => c.act("remove_program", { program_id: p.id }) }, "Uninstall"), ...naniteProgramRows(p))))));
});

registerWindow("naniteremote", (c) => {
  const d = c.data;
  if (d.locked) c.body.append(naniteNotice("The interface is locked."));
  else {
    const set = (action: string) => h("button", { onclick: () => c.act(action) }, "Set");
    c.body.append(
      h("div", { class: "row" }, h("button", { onclick: () => c.act("lock") }, "Lock Interface"), h("button", { onclick: () => c.act("save") }, "Save Current Setting")),
      d.comm ? naniteRow("Comm Code", `${d.commCode} `, set("set_comm_code")) : naniteRow("Signal Code", `${d.code} `, set("set_code")),
      d.comm ? naniteRow("Message", `${d.commMessage} `, set("set_message")) : "",
      d.mode === "Relay" ? naniteRow("Relay Code", `${d.relayCode} `, set("set_relay_code")) : "",
      naniteRow("Signal Mode", ...["Off", "Local", "Targeted", "Area", "Relay"].map((mode) => h("button", { class: d.mode === mode ? "selected" : "", onclick: () => c.act("select_mode", { mode }) }, mode))),
    );
  }
  c.body.append(naniteBox("Saved Settings", ...d.savedSettings.map((s: any) => h("div", { class: "row" },
    h("button", { onclick: () => c.act("load", { save_id: s.id }) }, s.name),
    d.locked ? "" : h("button", { onclick: () => c.act("remove_save", { save_id: s.id }) }, "Remove")))));
});

// Gravity generator
registerWindow("gravgen", (c) => {
  const d = c.data;
  c.body.append(h("div", { class: "row" }, "Gravity Generator Breaker: ", h("button", { class: d.breaker ? "selected" : "", onclick: () => !d.breaker && c.act("toggle") }, "ON"), h("button", { class: d.breaker ? "" : "selected", onclick: () => d.breaker && c.act("toggle") }, "OFF")),
    h("div", { class: "section" }, d.charging ? h("div", null, h("span", { class: "bad" }, "WARNING"), ` Radiation Detected. ${d.charging}`) : h("div", null, d.on ? "Powered." : "Unpowered."), h("div", null, `Gravity Charge: ${d.charge}%`)));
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
