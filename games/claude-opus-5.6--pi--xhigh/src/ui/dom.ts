type Child = Node | string | null | false;

interface Props {
  class?: string;
  id?: string;
  title?: string;
  text?: string;
  html?: string;
  onclick?: () => void;
  disabled?: boolean;
  data?: Record<string, string>;
  label?: string;
  style?: string;
}

/** Makes an element with children. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Props = {}, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.id) el.id = props.id;
  if (props.title) el.title = props.title;
  if (props.text !== undefined) el.textContent = props.text;
  if (props.html !== undefined) el.innerHTML = props.html;
  if (props.style) el.style.cssText = props.style;
  if (props.label) el.setAttribute('aria-label', props.label);
  if (props.onclick) el.addEventListener('click', props.onclick);
  if (props.disabled) (el as unknown as HTMLButtonElement).disabled = true;
  for (const [key, value] of Object.entries(props.data ?? {})) el.dataset[key] = value;
  el.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return el;
}

/** Writes text only when it changed, so that a panel can be refreshed in every frame. */
export function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export function setClass(el: HTMLElement, name: string, on: boolean): void {
  if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
}

/** Sets the filled share of a bar, 0 to 1. */
export function setFill(el: HTMLElement, share: number): void {
  const value = `scaleX(${Math.max(0, Math.min(1, share)).toFixed(3)})`;
  if (el.style.transform !== value) el.style.transform = value;
}
