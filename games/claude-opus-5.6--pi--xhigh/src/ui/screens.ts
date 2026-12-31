import { h } from './dom.ts';

/** A dialog over the paused game. */
export interface Screen {
  name: string;
  element: HTMLElement;
  /** The run-end screen can only be left through its button. */
  closable: boolean;
  /** Keys that only this screen understands. Returns true when it used the key. */
  onKey?: (key: string) => boolean;
  /** Called in every frame while the screen is open. */
  frame?: (dt: number) => void;
}

/** Shows one screen at a time, and lets the arrow keys and Enter work in it. */
export class Screens {
  current: Screen | null = null;
  onClose: () => void = () => {};
  private readonly root: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  open(screen: Screen): void {
    this.current = screen;
    this.root.replaceChildren(screen.element);
    this.root.classList.add('open');
    if (screen.closable) this.focusFirst();
  }

  close(): void {
    if (!this.current) return;
    this.current = null;
    this.root.replaceChildren();
    this.root.classList.remove('open');
    this.onClose();
  }

  handleKey(key: string): void {
    const screen = this.current;
    if (!screen || screen.onKey?.(key) || !screen.closable) return;
    switch (key) {
      case 'Escape':
        this.close();
        break;
      case 'ArrowDown':
        this.moveFocus(1);
        break;
      case 'ArrowUp':
        this.moveFocus(-1);
        break;
      case 'Enter':
      case 'NumpadEnter':
        if (document.activeElement instanceof HTMLButtonElement) document.activeElement.click();
        break;
    }
  }

  private focusable(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('button:not(:disabled):not(.tab):not(.close)')]
      .filter((el) => el.offsetParent !== null);
  }

  /** Enter must do something welcome at first. Without such a button, nothing has the focus. */
  private focusFirst(): void {
    this.focusable().find((el) => el.classList.contains('selected') || el.classList.contains('primary'))?.focus();
  }

  private moveFocus(by: number): void {
    const list = this.focusable();
    if (list.length === 0) {
      // A page of text scrolls instead.
      this.root.querySelector('.dialog-body')?.scrollBy({ top: by * 90, behavior: 'smooth' });
      return;
    }
    const at = list.indexOf(document.activeElement as HTMLElement);
    const next = list[at < 0 ? 0 : (at + by + list.length) % list.length]!;
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
  }
}

/** The frame that all dialogs share: a title, a close button, and maybe something between them. */
export function dialog(
  title: string, subtitle: string, className: string, body: HTMLElement[], onClose: () => void,
  aside: HTMLElement | null = null,
): HTMLElement {
  const head = h('header', {},
    h('div', { class: 'heading' }, h('h2', { text: title }), h('p', { class: 'subtitle', text: subtitle })),
    aside,
    h('button', { class: 'close', text: 'Close', onclick: onClose }));
  return h('div', { class: `dialog ${className}` }, head, ...body);
}

/** A list beside a map and the details of the selected row. On a narrow screen the details open below the row. */
export function listWithDetails(rows: HTMLElement[], selected: number, map: HTMLElement, details: HTMLElement[]): HTMLElement {
  if (!window.matchMedia('(max-width: 720px)').matches) {
    return h('div', { class: 'split' }, h('div', { class: 'list' }, ...rows), h('div', { class: 'pane' }, map, ...details));
  }
  const list = [...rows];
  list.splice(selected + 1, 0, h('div', { class: 'pane inline' }, ...details));
  return h('div', { class: 'stack' }, map, h('div', { class: 'list' }, ...list));
}

export interface Tab<T extends string> {
  id: T;
  name: string;
}

export function tabBar<T extends string>(tabs: ReadonlyArray<Tab<T>>, active: T, onPick: (id: T) => void): HTMLElement {
  return h('nav', { class: 'tabs' }, ...tabs.map((t) => h('button', {
    class: `tab ${t.id === active ? 'active' : ''}`, text: t.name, onclick: () => onPick(t.id),
  })));
}

/** Left and right arrows step through tabs. */
export function stepTab<T extends string>(tabs: ReadonlyArray<Tab<T>>, active: T, code: string): T | null {
  const by = code === 'ArrowRight' ? 1 : code === 'ArrowLeft' ? -1 : 0;
  if (by === 0) return null;
  const at = tabs.findIndex((t) => t.id === active);
  return tabs[(at + by + tabs.length) % tabs.length]!.id;
}
