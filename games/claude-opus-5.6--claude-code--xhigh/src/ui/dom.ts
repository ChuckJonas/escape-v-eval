/** A few helpers for building and updating the interface. */

type Child = Node | string | null | false | undefined;
type Attributes = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;

/** Creates an element. `onclick` and other `on…` attributes take functions. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === false) continue;
    if (typeof value === 'function') el.addEventListener(name.slice(2), value);
    else el.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) if (child || child === '') el.append(child);
  return el;
}

/** Remembers what it wrote, so the page only changes when a value changes. */
export class Cell {
  readonly el: HTMLElement;
  private text = '\u0000';
  private classes = new Map<string, boolean>();
  private styles = new Map<string, string>();

  constructor(el: HTMLElement) {
    this.el = el;
  }

  set(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.el.textContent = text;
  }

  toggle(name: string, on: boolean): void {
    if (this.classes.get(name) === on) return;
    this.classes.set(name, on);
    this.el.classList.toggle(name, on);
  }

  style(name: string, value: string): void {
    if (this.styles.get(name) === value) return;
    this.styles.set(name, value);
    this.el.style.setProperty(name, value);
  }
}

export const cell = (className: string, tag: 'div' | 'span' | 'b' | 'i' = 'div'): Cell => new Cell(h(tag, { class: className }));

// --- Names of the controls -------------------------------------------------------

interface ControlName {
  key: string;
  touch: string;
}

const CONTROL_NAMES: Record<string, ControlName> = {
  engine: { key: 'Space', touch: 'ENGINE' },
  turn: { key: '← →', touch: '◀ ▶' },
  pro: { key: '↑', touch: 'PRO' },
  retro: { key: '↓', touch: 'RETRO' },
  warp: { key: 'W', touch: 'WARP' },
  map: { key: 'T', touch: 'MAP' },
  station: { key: 'Enter', touch: 'STATION' },
  drone: { key: 'F', touch: 'TANKER' },
};

/** Fills `target` with a text in which `{engine}` and the like become key caps. */
export function writeWithKeys(target: HTMLElement, text: string, touch: boolean): void {
  target.replaceChildren(...text.split(/(\{\w+\})/).map((part) => {
    const name = CONTROL_NAMES[part.slice(1, -1)];
    return part.startsWith('{') && name ? h('kbd', {}, touch ? name.touch : name.key) : part;
  }));
}
