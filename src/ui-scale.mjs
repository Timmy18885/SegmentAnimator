/** Workspace presentation only. Never changes scene zoom or document data. */
export const UI_SCALE = Object.freeze({min: 75, max: 250, step: 5, default: 100});
/** The page zoom 100% stands for on the reference screen. The classic interface packs its controls, so its 100% is what StykAnimate shows at 80%. */
export const UI_SCALE_BASE = .8;
/** The screen UI_SCALE_BASE is drawn for, in the system's own points (its scaling already applied). */
export const UI_SCALE_SCREEN = Object.freeze({width: 1920, height: 1080});
/** The smallest zoom in the display's own pixels: below it the texts of a small screen stop being readable. */
export const UI_SCALE_LEGIBLE = .72;

export function normalizeUIScale(value) {
  if (!Number.isFinite(value)) return UI_SCALE.default;
  return Math.max(UI_SCALE.min, Math.min(UI_SCALE.max, Math.round(value / UI_SCALE.step) * UI_SCALE.step));
}

/**
 * The page zoom 100% stands for on a screen. The interface keeps its share of the screen, so a percentage looks
 * the same on every device: twice the screen, twice the size. `density` is the system's own scaling (1.25 at
 * 125%); a small screen without it stops shrinking at UI_SCALE_LEGIBLE.
 */
export function uiScaleBase(screen = globalThis.screen, density = 1) {
  const width = Number(screen?.width) || 0, height = Number(screen?.height) || 0;
  if (!width || !height) return UI_SCALE_BASE;
  const share = UI_SCALE_BASE * Math.min(width / UI_SCALE_SCREEN.width, height / UI_SCALE_SCREEN.height);
  const least = Math.min(UI_SCALE_BASE, UI_SCALE_LEGIBLE / (density > 0 ? density : 1));
  return Math.round(Math.max(least, Math.min(4, share)) * 1000) / 1000;
}

/** A percentage of the old 100% as one of this one, the same size on screen. */
export function rebasedUIScale(value) { return normalizeUIScale(value / UI_SCALE_BASE); }

/** Touch keeps the full size: its targets are made for a finger. */
const touchInterface = () => globalThis.document?.documentElement?.dataset?.input === 'touch';
/** The system's scaling of the window's screen: the device pixel ratio without the page's own zoom. */
const systemDensity = desktop => (Number(globalThis.devicePixelRatio) || 1) / (desktop?.getUIZoom?.() || 1);

/** The zoom 100% stands for in this window now. */
export const currentUIScaleBase = (desktop = globalThis.window?.stykDesktop) => touchInterface() ? 1 : uiScaleBase(globalThis.screen, systemDensity(desktop));

export function applyUIScale(value, desktop = globalThis.window?.stykDesktop, base = currentUIScaleBase(desktop)) {
  const percent = normalizeUIScale(value);
  desktop?.setUIScale?.(percent, base);
  return percent;
}
