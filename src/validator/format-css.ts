/**
 * minifyされた（改行を詰めた）CSSかどうか。
 * 長い行があり、行数が文字数に比べて極端に少ないものを対象にします。
 */
export function isMinifiedCss(text: string): boolean {
  if (text.length < 1000) return false;
  const lines = text.split('\n');
  const longest = Math.max(...lines.map((line) => line.length));
  return longest > 500 && lines.length < text.length / 200;
}

/**
 * CSSを1宣言1行に整形します（minifyされたCSSの行番号を読みやすくするため）。
 * 文字列・コメント・括弧の中（url()のデータなど）は変更しません。
 * 構文として意味のない位置（{ } ; の前後）にだけ改行と字下げを入れるため、検査結果は変わりません。
 */
export function formatCss(text: string, indentUnit = '  '): string {
  let out = '';
  let line = '';
  let depth = 0;
  let parens = 0;
  const flush = () => {
    const trimmed = line.trim();
    if (trimmed) out += `${indentUnit.repeat(depth)}${trimmed}\n`;
    line = '';
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    // コメントはそのまま残します。
    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2);
      const stop = end === -1 ? text.length : end + 2;
      line += text.slice(index, stop);
      index = stop - 1;
      continue;
    }
    if (char === '"' || char === "'") {
      let stop = index + 1;
      while (stop < text.length && text[stop] !== char && text[stop] !== '\n') {
        stop += text[stop] === '\\' ? 2 : 1;
      }
      line += text.slice(index, stop + 1);
      index = stop;
      continue;
    }
    if (char === '\\') {
      line += text.slice(index, index + 2);
      index += 1;
      continue;
    }
    if (char === '(') parens += 1;
    else if (char === ')') parens = Math.max(0, parens - 1);
    if (parens > 0) {
      line += char;
      continue;
    }
    if (char === '{') {
      line = `${line.trim()} {`;
      flush();
      depth += 1;
    } else if (char === '}') {
      flush();
      depth = Math.max(0, depth - 1);
      line = '}';
      flush();
    } else if (char === ';') {
      line += ';';
      flush();
    } else if (char === '\n' || char === '\r') {
      // 元の改行は空白として扱い、整形した改行だけにします。
      line += ' ';
    } else {
      line += char;
    }
  }
  flush();
  return out;
}

/** 指定した行の前後を、行番号つきで取り出します。 */
export function cssContext(text: string, line: number, around = 3): string {
  const lines = text.split('\n');
  const start = Math.max(1, line - around);
  const end = Math.min(lines.length, line + around);
  const width = String(end).length;
  const out: string[] = [];
  for (let number = start; number <= end; number += 1) {
    const mark = number === line ? '>' : ' ';
    out.push(`${mark} ${String(number).padStart(width)} | ${lines[number - 1].slice(0, 300)}`);
  }
  return out.join('\n');
}
