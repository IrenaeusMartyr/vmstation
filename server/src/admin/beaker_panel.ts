// beakerpanel.dm: Spawn reagent container. A container of any type with any reagents (the maximum volume raised to fit
// them), or a ready chemical grenade with two of them and its timer. The original's page builds the containers with
// select2 lists in the browser; here the same choices are asked in turn, and both end in beaker_panel_act()'s hrefs
import type { Atom } from "../engine/atom";
import { resolvedVars, subtypesOf, typeExists } from "../engine/typetree";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { prompts } from "../game/input";
import { addVerb } from "../game/verbs";
import { keyName } from "../game/investigate";
import { ChemGrenade, GRENADE_READY } from "../game/combat/chem_grenades";
import type { Item } from "../engine/item";
import type { Reagents } from "../game/reagents/holder";
import { holderTopicHandlers } from "./topic";
import { R_SPAWN } from "./rights";

/** A container as the page sends it: its type and each reagent with its volume */
interface ContainerData {
  container: string;
  reagents: { reagent: string; volume: string | number }[];
}

type ReagentContainer = Item & { reagents: Reagents | null };

/** pretty_string_from_reagent_list() */
const prettyStringFromReagentList = (R: Reagents | null) => (R?.list ?? []).map((r) => `${r.name}, ${r.volume}`).join(" | ");

/** reagentsforbeakers() */
function reagentsForBeakers(): { id: string; text: string }[] {
  return subtypesOf("/datum/reagent").map((t) => ({ id: t, text: String(resolvedVars(t).name ?? "") }));
}

/** beakersforbeakers() */
function beakersForBeakers(): { id: string; text: string; volume: number }[] {
  return subtypesOf("/obj/item/reagent_containers").map((t) => ({ id: t, text: String(resolvedVars(t).name ?? ""), volume: Number(resolvedVars(t).volume ?? 0) }));
}

/** beaker_panel_create_container() */
function beakerPanelCreateContainer(containerdata: ContainerData, location: Atom | null): ReagentContainer | null {
  const containertype = typeExists(containerdata.container) ? containerdata.container : null;
  if (!containertype) return null;
  const container = world.spawn<ReagentContainer>(containertype, location);
  const reagents = container.reagents;
  if (!reagents) return container;
  // clear the container of reagents
  for (const R of [...reagents.list]) reagents.remove(R.type, R.volume);
  for (const item of containerdata.reagents ?? []) {
    const reagenttype = item.reagent;
    const amount = Number(item.volume) || 0;
    if (reagents.total + amount > reagents.maxVolume) reagents.maxVolume = reagents.total + amount;
    reagents.add(reagenttype, amount);
  }
  return container;
}

/** beaker_panel_act() */
function beakerPanelAct(p: Player, href: Record<string, unknown>) {
  const usr = p.mob;
  const json = <T>(k: string): T | null => {
    try {
      return JSON.parse(String(href[k] ?? "")) as T;
    } catch {
      return null;
    }
  };
  switch (href.beakerpanel) {
    case "spawncontainer": {
      const containerdata = json<ContainerData>("container");
      if (!containerdata) return;
      const container = beakerPanelCreateContainer(containerdata, usr?.getTurf() ?? null);
      if (container) log(LogCategory.Game, `${keyName(usr ?? p.userkey)} spawned a ${container.name} containing ${prettyStringFromReagentList(container.reagents)}`);
      break;
    }
    case "spawngrenade": {
      const grenade = world.spawn<ChemGrenade>("/obj/item/grenade/chem_grenade", usr?.getTurf() ?? null);
      const containersdata = json<ContainerData[]>("containers") ?? [];
      let reagentString = "";
      for (let i = 0; i < 2; i++) {
        const C = containersdata[i] ? beakerPanelCreateContainer(containersdata[i], grenade) : null;
        if (!C) continue;
        grenade.beakers.push(C);
        reagentString += ` (${C.name} ${i + 1} : ${prettyStringFromReagentList(C.reagents)});`;
      }
      grenade.stageChange(GRENADE_READY);
      const grenadedata = json<Record<string, string>>("grenadedata") ?? {};
      switch (href.grenadetype) {
        // Regular cable coil-timed grenade
        case "normal": {
          const detTime = Number(grenadedata["grenade-timer"]);
          if (detTime) grenade.detTime = detTime;
          break;
        }
      }
      log(LogCategory.Game, `${keyName(usr ?? p.userkey)} spawned a ${grenade.name} containing: ${reagentString}`);
      break;
    }
  }
}

/** The page's container list: the type, then its reagents one at a time until Done */
async function askContainer(p: Player, title: string): Promise<ContainerData | null> {
  const containers = beakersForBeakers();
  const label = (c: { id: string; text: string; volume: number }) => `${c.text} (${c.volume}u) ${c.id}`;
  const pickedContainer = await prompts.choose(p, title, containers.map(label));
  const container = containers.find((c) => label(c) === pickedContainer);
  if (!container) return null;
  const data: ContainerData = { container: container.id, reagents: [] };
  const reagents = reagentsForBeakers();
  const rlabel = (r: { id: string; text: string }) => `${r.text} ${r.id}`;
  for (;;) {
    const listed = data.reagents.map((r) => `${r.reagent}=${r.volume}`).join(", ");
    const picked = await prompts.choose(p, `${title}: add a reagent${listed ? ` (${listed})` : ""}`, ["Done", ...reagents.map(rlabel)]);
    if (!picked || picked === "Done") break;
    const reagent = reagents.find((r) => rlabel(r) === picked);
    if (!reagent) continue;
    const volume = await prompts.num(p, "Volume", `${reagent.text}: how many units?`, 40);
    if (volume === null) continue;
    data.reagents.push({ reagent: reagent.id, volume });
  }
  return data;
}

/** beaker_panel() */
async function beakerPanel(p: Player) {
  // check_rights() with no flags: any admin
  if (!p.rank) return;
  const what = await prompts.choose(p, "Beaker panel", ["Spawn container", "Spawn grenade"]);
  if (what === "Spawn container") {
    const container = await askContainer(p, "Container");
    if (container) beakerPanelAct(p, { beakerpanel: "spawncontainer", container: JSON.stringify(container) });
  } else if (what === "Spawn grenade") {
    const grenadetype = await prompts.choose(p, "Grenade type", ["normal"]);
    if (!grenadetype) return;
    const grenadedata: Record<string, string> = {};
    if (grenadetype === "normal") grenadedata["grenade-timer"] = String((await prompts.num(p, "Timer", "Timer (milliseconds):", 5000)) ?? "");
    const containers: ContainerData[] = [];
    for (let i = 1; i <= 2; i++) {
      const C = await askContainer(p, `Container ${i}`);
      if (!C) return;
      containers.push(C);
    }
    beakerPanelAct(p, { beakerpanel: "spawngrenade", containers: JSON.stringify(containers), grenadetype, grenadedata: JSON.stringify(grenadedata) });
  }
}

holderTopicHandlers.push((p, href) => {
  if (href.beakerpanel === undefined || href.beakerpanel === "") return false;
  beakerPanelAct(p, href);
  return true;
});

addVerb({ name: "beaker_panel", label: "Spawn reagent container", category: "Debug", rights: R_SPAWN, run: (p) => void beakerPanel(p) });
