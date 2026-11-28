export interface SanitizeOptions {
  inputValues: boolean;
  textareaValues: boolean;
  selectState: boolean;
  hiddenFields: boolean;
  comments: boolean;
  dataAttributes: boolean;
  nonce: boolean;
  csrf: boolean;
  passwords: boolean;
}
export interface SanitizeResult {
  html: string;
  removed: number;
}
const token =
  /(^|[-_])(nonce|token|csrf|csrf-token|csrf_token|wpnonce|magic_token|authenticity_token)($|[-_])/i;
export function sanitizeHtml(source: string, options: SanitizeOptions): SanitizeResult {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  let removed = 0;
  const remove = (el: Element) => {
    el.remove();
    removed++;
  };
  if (options.comments) {
    const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT);
    const nodes: Node[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((n) => {
      n.parentNode?.removeChild(n);
      removed++;
    });
  }
  doc.querySelectorAll('input').forEach((input) => {
    if (options.passwords && input.type === 'password') return remove(input);
    if (options.hiddenFields && input.type === 'hidden') return remove(input);
    if (options.inputValues && input.hasAttribute('value')) {
      input.removeAttribute('value');
      removed++;
    }
    if (options.csrf && (token.test(input.name) || token.test(input.id))) {
      input.removeAttribute('value');
      removed++;
    }
  });
  if (options.csrf)
    // Rails・Laravel等は<meta name="csrf-token" content="...">でトークンを埋め込みます。
    doc.querySelectorAll('meta[name]').forEach((meta) => {
      if (token.test(meta.getAttribute('name') ?? '') && meta.hasAttribute('content')) {
        meta.removeAttribute('content');
        removed++;
      }
    });
  if (options.textareaValues)
    doc.querySelectorAll('textarea').forEach((el) => {
      if (el.textContent) {
        el.textContent = '';
        removed++;
      }
    });
  if (options.selectState)
    doc.querySelectorAll('option[selected]').forEach((el) => {
      el.removeAttribute('selected');
      removed++;
    });
  doc.querySelectorAll('*').forEach((el) =>
    Array.from(el.attributes).forEach((attr) => {
      if (
        (options.dataAttributes && attr.name.startsWith('data-')) ||
        (options.nonce && attr.name === 'nonce') ||
        (options.csrf && token.test(attr.name))
      ) {
        el.removeAttribute(attr.name);
        removed++;
      }
    }),
  );
  return { html: `<!doctype html>\n${doc.documentElement.outerHTML}`, removed };
}
