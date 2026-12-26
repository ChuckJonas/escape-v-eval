/** What every full-screen menu has in common. The game stands still while one is open. */
import type { TapAction } from '../input/controls.ts';

export interface Menu {
  readonly el: HTMLElement;
  /** Gets every tap first. Returns true when the menu has dealt with it. */
  tap?(action: TapAction): boolean;
  frame?(): void;
}

/** Moves the keyboard focus to the next or previous button. */
export function moveFocus(root: HTMLElement, step: number): void {
  const items = [...root.querySelectorAll<HTMLElement>('button:not([disabled]):not([data-skip])')].filter((el) => el.offsetParent !== null);
  if (items.length === 0) return;
  const k = items.indexOf(document.activeElement as HTMLElement);
  const next = items[k < 0 ? (step > 0 ? 0 : items.length - 1) : (k + step + items.length) % items.length]!;
  next.focus();
  next.scrollIntoView({ block: 'nearest' });
}

/** Rebuilding a menu keeps the focus on the button with the same `data-key`. */
export function keepFocus(root: HTMLElement, rebuild: () => void): void {
  const key = (document.activeElement as HTMLElement | null)?.dataset?.['key'];
  rebuild();
  if (key) root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
}
