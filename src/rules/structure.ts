import type { AuditResult } from '../types/audit';
import { isHiddenFromAT, result } from './helpers';

/**
 * 1.3.1 情報及び関係性: 見た目で表している構造が、マークアップでも伝わるかを検査します。
 * いずれも推測を含むため、確定的なもの以外は「要確認」として出します。
 */

const normalize = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();
const MAX_PER_RULE = 10;

const STRUCTURAL_ANCESTORS =
  'h1,h2,h3,h4,h5,h6,[role="heading"],label,button,a,li,dt,dd,th,td,legend,summary,caption,figcaption,nav,header,footer,form,[role="button"],[role="link"]';
const BLOCK_CHILDREN =
  'p,div,ul,ol,dl,table,section,article,aside,nav,header,footer,form,h1,h2,h3,h4,h5,h6,blockquote,figure,pre';

const fontSize = (el: Element) => parseFloat(getComputedStyle(el).fontSize) || 0;
const fontWeight = (el: Element) => {
  const value = getComputedStyle(el).fontWeight;
  return value === 'bold' || value === 'bolder' ? 700 : Number(value) || 400;
};

/** 内容がすべてstrong/bで囲まれているか（例: <p><strong>お知らせ</strong></p>）。 */
function wrappedInBold(el: Element) {
  const meaningful = Array.from(el.childNodes).filter(
    (node) => node.nodeType !== Node.TEXT_NODE || normalize(node.textContent),
  );
  return (
    meaningful.length === 1 &&
    meaningful[0] instanceof Element &&
    ['strong', 'b'].includes(meaningful[0].localName)
  );
}

/** 見出しタグを使わず、太字や大きな文字で見出しのように見せているテキスト。 */
function fakeHeadings(root: ParentNode): AuditResult[] {
  const out: AuditResult[] = [];
  const baseSize = document.body ? fontSize(document.body) : 0;
  for (const el of Array.from(root.querySelectorAll('p,div'))) {
    if (out.length >= MAX_PER_RULE) break;
    if (el.querySelector(BLOCK_CHILDREN) || el.closest(STRUCTURAL_ANCESTORS)) continue;
    if (isHiddenFromAT(el)) continue;
    const text = normalize(el.textContent);
    // 短く、文として終わっていないテキストだけを対象にします。
    if (text.length < 2 || text.length > 40 || /[。．.!?！？、,]$/.test(text)) continue;
    const next = el.nextElementSibling;
    if (!next || !normalize(next.textContent) || /^h[1-6]$/.test(next.localName)) continue;
    const size = fontSize(el);
    const looksLarge = baseSize > 0 && size >= baseSize * 1.25 && size > fontSize(next) * 1.15;
    const looksBold =
      wrappedInBold(el) || (fontWeight(el) >= 600 && fontWeight(el) > fontWeight(next));
    if (!looksLarge && !looksBold) continue;
    out.push(
      result(
        el,
        'structure-fake-heading',
        'html',
        'review',
        '見出しのように見えるテキストが見出しになっていない可能性があります',
        `「${text}」は${looksLarge ? '大きな文字' : '太字'}で後に続く内容の見出しのように表示されていますが、見出し要素ではありません。` +
          '見出しであればh2〜h6などで示してください。読み上げソフトの見出し移動で見つけられるようになります。',
        { wcag: ['1.3.1', '2.4.6'], fixExample: `<h2>${text}</h2>` },
      ),
    );
  }
  return out;
}

const BULLET = /^\s*(?:[・●○■□◆◇▪▫►▶✓✔◎-]|\d{1,2}[.)．）]|[①-⑳]|[（(]\d{1,2}[)）])\s*\S/;

/** brで区切られた各行のテキスト。 */
function linesOf(el: Element) {
  const lines: string[] = [''];
  for (const node of Array.from(el.childNodes)) {
    if (node instanceof Element && node.localName === 'br') lines.push('');
    else lines[lines.length - 1] += node.textContent ?? '';
  }
  return lines.map(normalize).filter(Boolean);
}

/** 「・」や番号を手で書いた、リスト要素でない箇条書き。 */
function fakeLists(root: ParentNode): AuditResult[] {
  const out: AuditResult[] = [];
  const reported = new Set<Element>();
  const report = (el: Element, count: number, sample: string) => {
    out.push(
      result(
        el,
        'structure-fake-list',
        'html',
        'review',
        '箇条書きがリスト要素になっていない可能性があります',
        `記号や番号で始まる行が${count}行並んでいます（例: 「${sample.slice(0, 30)}」）。` +
          '箇条書きであればul/ol要素とli要素で示してください。読み上げソフトが項目数と現在位置を伝えられるようになります。',
        { wcag: ['1.3.1'], fixExample: '<ul>\n  <li>項目1</li>\n  <li>項目2</li>\n</ul>' },
      ),
    );
  };
  // 1つの要素の中でbr区切りで並んでいる場合
  for (const el of Array.from(root.querySelectorAll('p,div,td,dd'))) {
    if (out.length >= MAX_PER_RULE) return out;
    if (el.closest('li,pre,code') || !el.querySelector(':scope > br')) continue;
    const bullets = linesOf(el).filter((line) => BULLET.test(line));
    if (bullets.length >= 2) {
      reported.add(el);
      report(el, bullets.length, bullets[0]);
    }
  }
  // 段落が連続して並んでいる場合（最初の段落に1件だけ出します）
  for (const el of Array.from(root.querySelectorAll('p'))) {
    if (out.length >= MAX_PER_RULE) break;
    if (reported.has(el) || el.closest('li')) continue;
    const previous = el.previousElementSibling;
    if (previous?.localName === 'p' && BULLET.test(previous.textContent ?? '')) continue;
    let count = 0;
    for (let current: Element | null = el; current?.localName === 'p';) {
      if (!BULLET.test(current.textContent ?? '')) break;
      count++;
      current = current.nextElementSibling;
    }
    if (count >= 2) report(el, count, normalize(el.textContent));
  }
  return out;
}

/** 見出しセルのない表。データ表かレイアウト用かを区別できないため要確認とします。 */
function tablesWithoutHeaders(root: ParentNode): AuditResult[] {
  const out: AuditResult[] = [];
  for (const table of Array.from(root.querySelectorAll('table'))) {
    if (out.length >= MAX_PER_RULE) break;
    const role = table.getAttribute('role');
    if (role === 'presentation' || role === 'none' || isHiddenFromAT(table)) continue;
    const rows = Array.from((table as HTMLTableElement).rows);
    const columns = Math.max(0, ...rows.map((row) => row.cells.length));
    if (rows.length < 2 || columns < 2) continue;
    if (table.querySelector('th,[role="columnheader"],[role="rowheader"]')) continue;
    out.push(
      result(
        table,
        'table-headers-missing',
        'html',
        'review',
        '表に見出しセルがありません',
        `${rows.length}行×${columns}列の表に見出しセル（th）がありません。データの表であれば、行や列の見出しをth要素で示してください（必要に応じてscope属性も）。` +
          '見た目の配置のためだけに使っている表であれば、role="presentation"を指定してください。',
        { wcag: ['1.3.1'], fixExample: '<th scope="col">項目名</th>' },
      ),
    );
  }
  return out;
}

const GROUP = 'fieldset,[role="group"],[role="radiogroup"]';

/** 同じname属性のラジオボタン・チェックボックスが、グループとしてまとめられているか。 */
function ungroupedChoices(root: ParentNode): AuditResult[] {
  const groups = new Map<string, HTMLInputElement[]>();
  root
    .querySelectorAll<HTMLInputElement>('input[type="radio"][name],input[type="checkbox"][name]')
    .forEach((input) => {
      if (isHiddenFromAT(input)) return;
      const formKey = input.form ? Array.from(document.forms).indexOf(input.form) : -1;
      const key = `${formKey}|${input.type}|${input.name}`;
      groups.set(key, [...(groups.get(key) ?? []), input]);
    });
  const out: AuditResult[] = [];
  for (const inputs of groups.values()) {
    if (out.length >= MAX_PER_RULE) break;
    if (inputs.length < 2) continue;
    const containers = new Set(inputs.map((input) => input.closest(GROUP)));
    if (containers.size === 1 && !containers.has(null)) continue;
    const kind = inputs[0].type === 'radio' ? 'ラジオボタン' : 'チェックボックス';
    out.push(
      result(
        inputs[0],
        'form-group-missing',
        'form',
        'moderate',
        `${kind}のグループに名前がありません`,
        `name="${inputs[0].name}"の${kind}${inputs.length}個が、fieldset要素やrole="group"でまとめられていません。` +
          '選択肢だけでは何を選ぶ質問なのかが読み上げで伝わりません。fieldsetとlegendで質問文をグループ名にしてください。',
        {
          wcag: ['1.3.1', '3.3.2'],
          fixExample: '<fieldset>\n  <legend>質問文</legend>\n  …選択肢…\n</fieldset>',
        },
      ),
    );
  }
  return out;
}

// 「※」は注記に使われることが多いため含めません。
const REQUIRED_MARK = /[*＊]|必須/;

function labelTextOf(control: HTMLInputElement) {
  const ids = control.getAttribute('aria-labelledby')?.split(/\s+/) ?? [];
  return normalize(
    [
      ...Array.from(control.labels ?? []).map((label) => label.textContent),
      ...ids.map((id) => document.getElementById(id)?.textContent),
    ].join(' '),
  );
}

/** ラベルに「必須」「＊」と書いてあるのに、required属性やaria-requiredがない入力欄。 */
function visualOnlyRequired(root: ParentNode): AuditResult[] {
  const out: AuditResult[] = [];
  root
    .querySelectorAll<HTMLInputElement>(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]),select,textarea',
    )
    .forEach((control) => {
      if (out.length >= MAX_PER_RULE || isHiddenFromAT(control)) return;
      if (control.required || control.getAttribute('aria-required') === 'true') return;
      const label = labelTextOf(control);
      if (!label || !REQUIRED_MARK.test(label)) return;
      out.push(
        result(
          control,
          'form-required-visual-only',
          'form',
          'moderate',
          '必須であることが見た目だけで示されています',
          `ラベル「${label.slice(0, 40)}」に必須の印がありますが、入力欄にrequired属性またはaria-required="true"がありません。` +
            '読み上げソフトで必須項目と伝わるよう属性でも示してください。「＊」だけの場合は、意味の説明も必要です。',
          { wcag: ['1.3.1', '3.3.2'], fixExample: 'required' },
        ),
      );
    });
  return out;
}

const SPACED_WORD =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}](?:[ \u3000\u00a0]+[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]){1,4}$/u;

/** 「氏＿名」（＿は全角スペース）のように、文字の間に空白を入れて幅をそろえた語。読み上げで1文字ずつ区切られます。 */
function spacedWords(root: ParentNode): AuditResult[] {
  const out: AuditResult[] = [];
  // 人名（例: 林 修）と区別できないため、項目名として使われる要素だけを対象にします。
  for (const el of Array.from(root.querySelectorAll('label,th,dt,legend,button'))) {
    if (out.length >= MAX_PER_RULE) break;
    if (el.children.length || isHiddenFromAT(el)) continue;
    const text = (el.textContent ?? '').trim();
    if (!SPACED_WORD.test(text)) continue;
    const word = text.replace(/[ \u3000\u00a0]+/g, '');
    out.push(
      result(
        el,
        'text-spaced-characters',
        'html',
        'moderate',
        '文字の間に空白を入れて幅をそろえています',
        `「${text}」は文字の間に空白があるため、読み上げソフトが1文字ずつ区切って読んだり、検索で見つからなかったりします。` +
          '幅をそろえる場合は空白ではなくCSS（letter-spacingやtext-align-last: justify）を使ってください。',
        { wcag: ['1.3.1', '1.3.2'], fixExample: word },
      ),
    );
  }
  return out;
}

export function inspectStructure(root: ParentNode = document): AuditResult[] {
  return [
    ...fakeHeadings(root),
    ...fakeLists(root),
    ...tablesWithoutHeaders(root),
    ...ungroupedChoices(root),
    ...visualOnlyRequired(root),
    ...spacedWords(root),
  ];
}
