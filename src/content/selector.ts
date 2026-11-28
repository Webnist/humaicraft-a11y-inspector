const unstable = new Set([
  'active',
  'is-active',
  'selected',
  'open',
  'show',
  'hidden',
  'hover',
  'focus',
  'current',
]);
const esc = (value: string) =>
  typeof globalThis.CSS?.escape === 'function'
    ? globalThis.CSS.escape(value)
    : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
export function uniqueSelector(element: Element): string {
  if (element.id) {
    const value = `#${esc(element.id)}`;
    if (document.querySelectorAll(value).length === 1) return value;
  }
  for (const attribute of Array.from(element.attributes)) {
    if (
      attribute.name.startsWith('data-') &&
      attribute.value &&
      document.querySelectorAll(`[${attribute.name}="${esc(attribute.value)}"]`).length === 1
    )
      return `[${attribute.name}="${esc(attribute.value)}"]`;
  }
  const parts: string[] = [];
  let current: Element | null = element;
  while (current && current !== document.documentElement) {
    let part = current.localName;
    const classes = Array.from(current.classList)
      .filter((c) => !unstable.has(c))
      .slice(0, 2);
    if (classes.length) part += classes.map((c) => `.${esc(c)}`).join('');
    const parent: Element | null = current.parentElement;
    if (parent) {
      const peers = Array.from(parent.children).filter(
        (child) => child.localName === current?.localName,
      );
      if (peers.length > 1) part += `:nth-of-type(${peers.indexOf(current) + 1})`;
    }
    parts.unshift(part);
    const selector = parts.join(' > ');
    try {
      if (document.querySelectorAll(selector).length === 1) return selector;
    } catch {
      // A partially constructed selector can be invalid; continue with its parent path.
    }
    current = parent;
  }
  return parts.join(' > ');
}
