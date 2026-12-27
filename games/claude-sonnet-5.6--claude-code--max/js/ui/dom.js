// A very small helper for building interface elements.

/**
 * h('button', { class: 'btn', onclick }, 'Buy', h('small', {}, '$5'))
 * Text children are set as text, never parsed as HTML.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'style') el.style.cssText = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  // Buttons are for pointers: keep Tab, Space and Enter away from them.
  if (tag === 'button') {
    el.type = 'button';
    el.tabIndex = -1;
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

/** Writes text only when it changed, to keep layout work down. */
export function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

export function show(el, visible) {
  if (el.hidden === visible) el.hidden = !visible;
}
