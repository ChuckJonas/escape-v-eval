/** Small helpers for building and updating DOM without a framework. */

type Child = Node | string | null | undefined | false;

export interface Attrs {
  class?: string;
  id?: string;
  text?: string;
  title?: string;
  type?: string;
  disabled?: boolean;
  hidden?: boolean;
  onclick?: (ev: MouseEvent) => void;
  [key: string]: unknown;
}

/** Create an element. `data-*` and `aria-*` keys become attributes. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = String(value);
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'onclick') node.addEventListener('click', value as EventListener);
      else if (key === 'disabled' || key === 'hidden') (node as unknown as Record<string, boolean>)[key] = Boolean(value);
      else node.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

/** A button. Buttons in menus are created through this so they all behave alike. */
export function button(label: string, onclick: () => void, attrs: Attrs = {}): HTMLButtonElement {
  return el('button', { type: 'button', ...attrs, onclick: () => onclick() }, label);
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

/** Set text only when it changed: the HUD is updated every frame. */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export function setClass(node: HTMLElement, name: string, on: boolean): void {
  if (node.classList.contains(name) !== on) node.classList.toggle(name, on);
}

export function setHidden(node: HTMLElement, hidden: boolean): void {
  if (node.hidden !== hidden) node.hidden = hidden;
}

/**
 * Move the keyboard focus between the buttons inside `root` with the arrow
 * keys: to the nearest button in the direction pressed.  Returns true when
 * the key was used.
 */
export function moveFocus(root: HTMLElement, key: string): boolean {
  const dir =
    key === 'ArrowUp' ? [0, -1] : key === 'ArrowDown' ? [0, 1] : key === 'ArrowLeft' ? [-1, 0] : key === 'ArrowRight' ? [1, 0] : null;
  if (!dir) return false;
  const all = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled)')).filter((b) => b.offsetParent !== null);
  if (all.length === 0) return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active || !all.includes(active)) {
    all[0]!.focus();
    return true;
  }
  const from = active.getBoundingClientRect();
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const b of all) {
    if (b === active) continue;
    const r = b.getBoundingClientRect();
    const dx = r.left + r.width / 2 - fx;
    const dy = r.top + r.height / 2 - fy;
    const along = dx * dir[0]! + dy * dir[1]!;
    if (along <= 1) continue;
    const across = Math.abs(dx * dir[1]!) + Math.abs(dy * dir[0]!);
    const score = along + across * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = b;
    }
  }
  if (best) {
    best.focus();
    best.scrollIntoView({ block: 'nearest' });
  }
  return true;
}
