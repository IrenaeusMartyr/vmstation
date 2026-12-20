// The original's Icons menu (interface/menu.dm): the map's icon size and its scaling mode. BYOND keeps them in the
// skin; here they are kept in local storage, set from the chat's options menu and read by the map
const SIZE_KEY = "icons:size";
const MODE_KEY = "icons:scaling";

/** mapwindow.map.icon-size: 0 stretches the view to fit its pane */
export const ICON_SIZES = [
  { size: 0, name: "Auto (stretch-to-fit)", short: "Stretch to fit" },
  { size: 32, name: "32x32 (1x)" },
  { size: 48, name: "48x48 (1.5x)" },
  { size: 64, name: "64x64 (2x)" },
  { size: 96, name: "96x96 (3x)" },
] as const;

/** mapwindow.map.zoom-mode, under the names the menu gives them */
export const SCALING_MODES = [
  { mode: "distort", name: "Nearest Neighbor" },
  { mode: "normal", name: "Point Sampling" },
  { mode: "blur", name: "Bilinear" },
] as const;
export type ScalingMode = (typeof SCALING_MODES)[number]["mode"];

const savedSize = Number(localStorage.getItem(SIZE_KEY) ?? 0);
const savedMode = localStorage.getItem(MODE_KEY);

export const iconOptions = {
  size: ICON_SIZES.some((s) => s.size === savedSize) ? savedSize : 0,
  mode: (SCALING_MODES.find((m) => m.mode === savedMode)?.mode ?? "distort") as ScalingMode,
};

const listeners = new Set<() => void>();
export function onIconOptions(fn: () => void) {
  listeners.add(fn);
}
function changed() {
  localStorage.setItem(SIZE_KEY, String(iconOptions.size));
  localStorage.setItem(MODE_KEY, iconOptions.mode);
  for (const fn of listeners) fn();
}

/** The next icon size in the menu's order, and its name */
export function nextIconSize(): string {
  const i = ICON_SIZES.findIndex((s) => s.size === iconOptions.size);
  const next = ICON_SIZES[(i + 1) % ICON_SIZES.length];
  iconOptions.size = next.size;
  changed();
  return next.name;
}
/** The next scaling mode in the menu's order, and its name */
export function nextScalingMode(): string {
  const i = SCALING_MODES.findIndex((m) => m.mode === iconOptions.mode);
  const next = SCALING_MODES[(i + 1) % SCALING_MODES.length];
  iconOptions.mode = next.mode;
  changed();
  return next.name;
}
/** The size's name as the options menu shows it: the menu's own, shortened where its row has no room for it */
export const iconSizeName = () => {
  const s = ICON_SIZES.find((x) => x.size === iconOptions.size) ?? ICON_SIZES[0];
  return "short" in s ? s.short : s.name;
};
export const scalingModeName = () => SCALING_MODES.find((m) => m.mode === iconOptions.mode)?.name ?? SCALING_MODES[0].name;
