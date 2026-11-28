const CLASS = '__wai_inspector_highlight__',
  OVERLAY = '__wai_inspector_overlay__';
let current: Element | null = null;
export function clearHighlight() {
  current?.classList.remove(CLASS);
  current = null;
  document.getElementById(OVERLAY)?.remove();
  document.getElementById('__wai_inspector_style__')?.remove();
}
export function highlight(selector: string, title: string) {
  clearHighlight();
  let el: Element | null = null;
  try {
    el = document.querySelector(selector);
  } catch {
    return false;
  }
  if (!el) return false;
  const style = document.createElement('style');
  style.id = '__wai_inspector_style__';
  style.textContent = `.${CLASS}{outline:3px solid #e11d48!important;outline-offset:3px!important;scroll-margin-top:80px!important}#${OVERLAY}{position:fixed;z-index:2147483647;right:12px;top:12px;max-width:320px;background:#111827;color:#fff;padding:10px 12px;border-radius:6px;font:14px/1.4 system-ui;box-shadow:0 4px 18px #0008}`;
  document.documentElement.append(style);
  el.classList.add(CLASS);
  el.scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'center',
  });
  const overlay = document.createElement('div');
  overlay.id = OVERLAY;
  overlay.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = title;
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '閉じる';
  close.style.cssText = 'margin-left:10px;padding:3px 7px';
  close.addEventListener('click', clearHighlight);
  overlay.append(text, close);
  document.body.append(overlay);
  current = el;
  setTimeout(() => {
    if (current === el) el.classList.remove(CLASS);
  }, 5000);
  return true;
}
