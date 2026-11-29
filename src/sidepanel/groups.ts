export interface GroupView {
  /** 再描画しても開閉状態を保つための識別子 */
  key: string;
  /** カードの色分けに使う重大度（critical・serious・moderate・minor・review・info） */
  severity: string;
  /** 折りたたみの見出しに表示する内容 */
  summary: Node[];
  /** 開いたときに表示する内容（初めて開いたときに作ります） */
  body: () => Node[];
}

export interface GroupListOptions {
  /** 一覧の上に表示する件数などの説明 */
  caption: string;
  /** グループが1件もないときの表示（省略時は何も表示しません） */
  empty?: string;
}

function fill(details: HTMLDetailsElement, view: GroupView) {
  if (details.dataset.filled) return;
  details.dataset.filled = 'true';
  const body = document.createElement('div');
  body.className = 'group-body';
  body.append(...view.body());
  details.append(body);
}

/**
 * 指摘を折りたたみ可能なグループの一覧として描画します。
 * 絞り込みなどで描画し直しても、開いていたグループは開いたままにします。
 */
export function renderGroupList(
  container: HTMLElement,
  groups: GroupView[],
  options: GroupListOptions,
) {
  const opened = new Set(
    Array.from(container.querySelectorAll<HTMLDetailsElement>(':scope > details.group[open]')).map(
      (details) => details.dataset.key,
    ),
  );
  if (!groups.length) {
    if (!options.empty) return container.replaceChildren();
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = options.empty;
    return container.replaceChildren(empty);
  }
  const items = groups.map((view) => {
    const details = document.createElement('details');
    details.className = 'card group';
    details.dataset.key = view.key;
    details.dataset.severity = view.severity;
    const summary = document.createElement('summary');
    summary.append(...view.summary);
    details.append(summary);
    details.addEventListener('toggle', () => {
      if (details.open) fill(details, view);
    });
    if (opened.has(view.key)) {
      fill(details, view);
      details.open = true;
    }
    return details;
  });
  const toolbar = document.createElement('div');
  toolbar.className = 'group-toolbar';
  const caption = document.createElement('span');
  caption.textContent = options.caption;
  toolbar.append(caption);
  if (groups.length > 1) {
    for (const [label, open] of [
      ['すべて開く', true],
      ['すべて閉じる', false],
    ] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'link-button';
      button.textContent = label;
      button.addEventListener('click', () =>
        items.forEach((details) => {
          if (open) fill(details, groups[items.indexOf(details)]);
          details.open = open;
        }),
      );
      toolbar.append(button);
    }
  }
  container.replaceChildren(toolbar, ...items);
}
