// Sandbox mode, from gamemodes/sandbox (sandbox.dm, h_sandbox.dm, airlock_maker.dm): "Build your own station... or
// just shoot each other!" Everyone gets a Sandbox Panel verb that spawns building supplies, tools, bots,
// canisters and any item at all, plus an airlock maker. The emergency shuttle can't be called. Admins can turn
// object spawning off and make the item windows close after each spawn. Not in the secret rotation.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { subtypesOf, typeExists } from "../../engine/typetree";
import { GameMode, registerGameMode } from "./game_mode";
import { addVerb } from "../verbs";
import { registerUI } from "../ui";
import { Human } from "../mobs/human";
import { SSshuttle } from "../shuttle/emergency";
import { ACCESS_NAMES } from "../access";
import type { Player } from "../../net/player";
import { log, LogCategory } from "../../log";

/** GLOB.hsboxspawn */
let hsboxspawn = true;
/** CONFIG sandbox_autoclose */
let autoclose = false;
let sandboxActive = false;

// items that shouldn't spawn on the floor because they would bug or act weird
const SPAWN_FORBIDDEN = ["/obj/item/tk_grab", "/obj/item/grab", "/obj/item/implant", "/obj/item/assembly", "/obj/item/onetankbomb", "/obj/item/pda/ai", "/obj/item/smallDelivery", "/obj/item/projectile", "/obj/item/borg/sight", "/obj/item/borg/stun", "/obj/item/robot_module"];

const HREFS: [string, string | null][] = [
  ["Space Gear", null], ["Suit Up (Space Travel Gear)", "hsbsuit"], ["Spawn Gas Mask", "spawn:/obj/item/clothing/mask/gas"], ["Spawn Emergency Air Tank", "spawn:/obj/item/tank/internals/emergency_oxygen/double"],
  ["Standard Tools", null], ["Spawn Flashlight", "spawn:/obj/item/flashlight"], ["Spawn Toolbox", "spawn:/obj/item/storage/toolbox/mechanical"], ["Spawn Light Replacer", "spawn:/obj/item/lightreplacer"], ["Spawn Medical Kit", "spawn:/obj/item/storage/firstaid/regular"], ["Spawn All-Access ID", "hsbaaid"],
  ["Building Supplies", null], ["Spawn 50 Wood", "stack:/obj/item/stack/sheet/mineral/wood"], ["Spawn 50 Metal", "stack:/obj/item/stack/sheet/metal"], ["Spawn 50 Plasteel", "stack:/obj/item/stack/sheet/plasteel"], ["Spawn 50 Reinforced Glass", "stack:/obj/item/stack/sheet/rglass"], ["Spawn 50 Glass", "stack:/obj/item/stack/sheet/glass"],
  ["Spawn Full Cable Coil", "spawn:/obj/item/stack/cable_coil"], ["Spawn Hyper Capacity Power Cell", "spawn:/obj/item/stock_parts/cell/hyper"], ["Spawn Inf. Capacity Power Cell", "spawn:/obj/item/stock_parts/cell/infinite"], ["Spawn Rapid Construction Device", "hsbrcd"], ["Spawn RCD Ammo", "safespawn:/obj/item/rcd_ammo"], ["Spawn Airlock", "hsbairlock"],
  ["Miscellaneous", null], ["Spawn Air Scrubber", "hsbscrubber"], ["Spawn Welding Fuel Tank", "spawn:/obj/structure/reagent_dispensers/fueltank"], ["Spawn Water Tank", "spawn:/obj/structure/reagent_dispensers/watertank"],
  ["Bots", null], ["Spawn Cleanbot", "spawn:/mob/living/simple_animal/bot/cleanbot"], ["Spawn Floorbot", "spawn:/mob/living/simple_animal/bot/floorbot"], ["Spawn Medbot", "spawn:/mob/living/simple_animal/bot/medbot"],
  ["Canisters", null], ["Spawn O2 Canister", "spawn:/obj/machinery/portable_atmospherics/canister/oxygen"], ["Spawn Air Canister", "spawn:/obj/machinery/portable_atmospherics/canister/air"],
];
const ADMIN_CANISTERS: [string, string][] = [["Spawn Plasma Canister", "/obj/machinery/portable_atmospherics/canister/toxins"], ["Spawn CO2 Canister", "/obj/machinery/portable_atmospherics/canister/carbon_dioxide"], ["Spawn Nitrogen Canister", "/obj/machinery/portable_atmospherics/canister/nitrogen"], ["Spawn N2O Canister", "/obj/machinery/portable_atmospherics/canister/nitrous_oxide"]];

const link = (act: string, label: string) => `<a href='#' data-act='hsb' data-p='${e(JSON.stringify({ hsb: act }))}'>${label}</a>`;

function panelHtml(admin: boolean) {
  let s = "<center><b>Sandbox Panel</b></center><hr>";
  if (admin) {
    s += `<b>Administration</b><br>- ${link("hsbtobj", "Toggle Object Spawning")}<br>- ${link("hsbtac", "Toggle Item Spawn Panel Auto-close")}<br><b>Canister Spawning</b><br>`;
    for (const [label, path] of ADMIN_CANISTERS) s += `- ${link(`spawn:${path}`, label)}<br>`;
    s += "<hr>";
  } else s += "<i>Some item spawning may be disabled by the administrators.</i><br><i>Only administrators may spawn dangerous canisters.</i><br>";
  for (const [label, href] of HREFS) s += href ? `- ${link(href, label)}<br>` : `<br><b>${label}</b><br>`;
  s += `<hr>- ${link("hsbcloth", "Spawn Clothing...")}<br>- ${link("hsbreag", "Spawn Reagent Container...")}<br>- ${link("hsbobj", "Spawn Other Item...")}<br><br>`;
  return s;
}

/** The clothing, reagent container and other item lists */
const lists = new Map<string, string[]>();
function itemList(kind: string) {
  let l = lists.get(kind);
  if (l) return l;
  const forbidden = (p: string) => SPAWN_FORBIDDEN.some((f) => p === f || p.startsWith(`${f}/`));
  const all = kind === "hsbcloth" ? subtypesOf("/obj/item/clothing") : kind === "hsbreag" ? subtypesOf("/obj/item/reagent_containers") : subtypesOf("/obj/item").filter((p) => !p.startsWith("/obj/item/clothing") && !p.startsWith("/obj/item/reagent_containers"));
  l = all.filter((p) => !forbidden(p) && p !== "/obj/item/clothing" && p !== "/obj/item/reagent_containers").reverse();
  lists.set(kind, l);
  return l;
}
function listHtml(kind: string) {
  const titles: Record<string, string> = { hsbcloth: "Clothing", hsbreag: "Reagent Containers", hsbobj: "Other Items" };
  let s = `<b>${titles[kind]}</b> ${Object.keys(titles).filter((k) => k !== kind).map((k) => link(k, `(${titles[k]})`)).join(" ")}<hr><br>`;
  for (const p of itemList(kind)) s += `${link(`safespawn:${p}`, p)}<br>`;
  return s;
}

export function openSandboxPanel(p: Player) {
  p.openWindow({ id: "hsb:panel", kind: "browse", title: "Sandbox Panel", width: 360, height: 620, data: { html: panelHtml(p.isAdmin()) } });
}

function spawnAt(m: Mob, path: string, vars?: Record<string, unknown>) {
  const t = m.getTurf();
  if (!t || !typeExists(path)) return null;
  return world.spawn(path, t, vars);
}

registerUI("hsb", (p, _action, params) => {
  const m = p.mob;
  if (!sandboxActive || !m) return;
  const act = String(params.hsb ?? "");
  const admin = p.isAdmin();
  if (act === "hsbtobj") {
    if (!admin) return;
    hsboxspawn = !hsboxspawn;
    world.broadcast(hsboxspawn ? `<span class='boldnotice'>Sandbox:</span> <b>${e(p.userkey)} has enabled object spawning!</b>` : `<span class='boldannounce'>Sandbox:</span> <b>${e(p.userkey)} has disabled object spawning!</b>`);
    return;
  }
  if (act === "hsbtac") {
    if (!admin) return;
    world.broadcast(autoclose ? `<span class='boldnotice'>Sandbox:</span> <b>${e(p.userkey)} has removed the object spawn limiter.</b>` : `<span class='danger'>Sandbox:</span> <b>${e(p.userkey)} has added a limiter to object spawning.  The window will now auto-close after use.</b>`);
    autoclose = !autoclose;
    return;
  }
  if (act === "hsbsuit") {
    if (!(m instanceof Human)) return;
    for (const [slot, path] of [["wear_suit", "/obj/item/clothing/suit/space"], ["head", "/obj/item/clothing/head/helmet/space"], ["wear_mask", "/obj/item/clothing/mask/gas"], ["back", "/obj/item/tank/jetpack/oxygen"]] as const) {
      const old = m.slots[slot];
      if (old) m.dropItem(old);
      m.equipToSlot(world.spawn<Item>(path, null), slot, true);
    }
    // internal = back
    const tank = m.slots.back;
    if (tank) (m as Human & { internal?: Item | null }).internal = tank;
    m.updateHud();
    return;
  }
  if (act === "hsbscrubber") {
    // beyond its normal capability, but this is sandbox and you spawned one
    const s = spawnAt(m, "/obj/machinery/portable_atmospherics/scrubber") as (Item & { volumeRate?: number; on?: boolean; updateIcon(): void }) | null;
    if (s) {
      s.volumeRate = 50 * 101.325;
      s.on = true;
      s.updateIcon();
    }
    return;
  }
  if (act === "hsbaaid") {
    const id = spawnAt(m, "/obj/item/card/id/gold") as (Item & { registeredName: string | null; assignment: string | null; access: number[]; updateLabel?(): void }) | null;
    if (id) {
      id.registeredName = (m as Human).realName || m.name;
      id.assignment = "Sandbox";
      id.access = Object.keys(ACCESS_NAMES).map(Number);
      id.updateLabel?.();
    }
    return;
  }
  // RCD: spawn check due to grief potential
  if (act === "hsbrcd") {
    if (hsboxspawn) spawnAt(m, "/obj/item/construction/rcd/combat");
    return;
  }
  if (act === "hsbairlock") return void startAirlockMaker(m);
  if (act === "hsbcloth" || act === "hsbreag" || act === "hsbobj") {
    if (!hsboxspawn) return;
    p.openWindow({ id: "hsb:sandbox", kind: "browse", title: "Sandbox", width: 500, height: 600, data: { html: listHtml(act) } });
    return;
  }
  const [kind, path] = act.split(":");
  if (!path) return;
  if (kind === "safespawn" && !hsboxspawn) return;
  if (kind === "stack") spawnAt(m, path, { amount: 50 });
  else if (kind === "spawn" || kind === "safespawn") {
    // only admins get the dangerous canisters
    if (ADMIN_CANISTERS.some(([, c]) => c === path) && !admin) return;
    if (!spawnAt(m, path)) p.toChat(`Bad path: "${e(path)}"`);
  }
  log(LogCategory.Game, `${p.userkey} sandbox-spawned ${path}`);
  if (autoclose) p.closeWindow("hsb:sandbox");
});

// ---- the airlock maker ----
interface AirlockMaker {
  linked: Item;
  access: Set<number>;
  requireAll: boolean;
  paintjob: string;
  glass: boolean;
  name: string;
}
const makers = new WeakMap<object, AirlockMaker>();
const PAINTJOBS = ["none", "engineering", "atmos", "security", "command", "medical", "research", "mining", "maintenance", "external", "highsecurity"];
function startAirlockMaker(m: Mob) {
  const t = m.getTurf();
  if (!t) return;
  const a = world.spawn<Item>("/obj/structure/door_assembly", t);
  a.anchored = false;
  const mk: AirlockMaker = { linked: a, access: new Set(), requireAll: true, paintjob: "none", glass: false, name: "airlock" };
  makers.set(a, mk);
  makerWindow(m, mk);
}
function makerWindow(m: Mob, mk: AirlockMaker) {
  const lk = (p: Record<string, unknown>, label: string, active: boolean) => `<a href='#' data-act='maker' data-p='${e(JSON.stringify({ a: mk.linked.id, ...p }))}'>${active ? `<b>${label}</b>` : `<i>${label}</i>`}</a>`;
  const left = ["<u><b>Required Access</b></u>", ...Object.entries(ACCESS_NAMES).map(([id, n]) => lk({ access: Number(id) }, e(n), mk.access.has(Number(id)))), `Require all listed accesses: ${lk({ reqall: 1 }, mk.requireAll ? "Yes" : "No", mk.requireAll)}`];
  const right = ["<u><b>Paintjob</b></u>", ...PAINTJOBS.map((o) => lk({ paint: o }, o, o === mk.paintjob)), `Glass door: ${lk({ glass: 1 }, mk.glass ? "Yes" : "No", mk.glass)}<br><br>`];
  let html = "You may move the model airlock around.  A new airlock will be built in its space when you click done, below.<hr><br>";
  html += `<a href='#' data-act='maker' data-p='${e(JSON.stringify({ a: mk.linked.id, rename: 1 }))}' data-prompt='New airlock name:'>Door name</a>: "${e(mk.name)}"<table>`;
  for (let i = 0; i < Math.max(left.length, right.length); i++) html += `<tr><td>${left[i] ?? ""}</td><td>${right[i] ?? ""}</td></tr>`;
  html += `</table><hr>${lk({ done: 1 }, "Finalize Airlock Construction", true)} | ${lk({ cancel: 1 }, "Cancel and Destroy Airlock", true)}`;
  m.client?.openWindow({ id: "maker:airlock", kind: "browse", title: "Airlock Maker", width: 520, height: 640, data: { html } });
}
world.events.on("preAttackHand", (target: import("../../engine/atom").Atom, user: Mob, out: { handled: boolean }) => {
  const mk = makers.get(target);
  if (!mk) return;
  out.handled = true;
  makerWindow(user, mk);
});
registerUI("maker", (p, _action, params) => {
  const m = p.mob;
  const a = world.get(Number(params.a));
  const mk = a ? makers.get(a) : undefined;
  if (!m || !mk || !mk.linked.loc) return p.closeWindow("maker:airlock");
  if (params.rename && typeof params.value === "string" && params.value.trim()) mk.name = params.value.trim().slice(0, 64);
  if (params.access !== undefined) {
    const v = Number(params.access);
    if (mk.access.has(v)) mk.access.delete(v);
    else mk.access.add(v);
  }
  if (params.reqall) mk.requireAll = !mk.requireAll;
  if (params.paint && PAINTJOBS.includes(String(params.paint))) mk.paintjob = String(params.paint);
  if (params.glass) mk.glass = !mk.glass;
  if (params.cancel) {
    p.closeWindow("maker:airlock");
    mk.linked.qdel();
    return;
  }
  if (params.done) {
    p.closeWindow("maker:airlock");
    const t = mk.linked.loc;
    mk.linked.qdel();
    if (!t?.isTurf()) return;
    // The original built "glass_<paint>" paths, which this codebase replaced with "<paint>/glass"
    let type = "/obj/machinery/door/airlock";
    if (mk.paintjob !== "none") type += `/${mk.paintjob}`;
    if (mk.glass && typeExists(`${type}/glass`)) type += "/glass";
    if (!typeExists(type)) return p.toChat(`Didn't work: ${e(type)}`);
    const d = world.spawn<Item & { reqAccess: number[] | null; reqOneAccess: number[] | null }>(type, t);
    d.name = mk.name;
    const acc = [...mk.access];
    d.reqAccess = acc.length && mk.requireAll ? acc : null;
    d.reqOneAccess = acc.length && !mk.requireAll ? acc : null;
    return;
  }
  makerWindow(m, mk);
});

// ---- the mode ----
addVerb({ name: "sandbox_panel", label: "Sandbox Panel", category: "IC", available: () => sandboxActive, run: (p) => openSandboxPanel(p) });

/** /datum/game_mode/sandbox */
export class SandboxMode extends GameMode {
  readonly name = "sandbox";
  override type = "/datum/game_mode/sandbox";
  readonly configTag = "sandbox";
  override reportType = "sandbox";
  override requiredPlayers = 0;
  override announceSpan = "info";
  override announceText = "Build your own station... or just shoot each other!";
  override allowPersistenceSave = false;

  /** pre_setup(): CanBuild() for everyone */
  override preSetup(): boolean {
    sandboxActive = true;
    hsboxspawn = true;
    return true;
  }

  override postSetup(): boolean {
    super.postSetup();
    SSshuttle.registerHostileEnvironment(this);
    return true;
  }

  override generateReport(): string {
    return "Sensors indicate that crewmembers have been all given psychic powers from which they can manifest various objects.<br><br>This can only end poorly.";
  }
}
registerGameMode(SandboxMode);
