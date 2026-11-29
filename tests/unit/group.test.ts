import { describe, expect, it } from 'vitest';
import { groupMessages, groupResults } from '../../src/report/group';
import type { AuditResult } from '../../src/types/audit';

const result = (
  ruleId: string,
  severity: AuditResult['severity'],
  description = '説明',
): AuditResult => ({
  id: `${ruleId}-${Math.random()}`,
  ruleId,
  category: 'accessibility',
  severity,
  title: ruleId,
  description,
});

describe('指摘のグループ化', () => {
  it('ルールIDごとにまとめ、重大度の重い順・件数の多い順に並べる', () => {
    const groups = groupResults([
      result('label', 'serious'),
      result('region', 'moderate'),
      result('image-alt', 'critical'),
      result('region', 'moderate'),
      result('link-name', 'serious'),
      result('link-name', 'serious'),
    ]);
    expect(groups.map((group) => [group.key, group.items.length])).toEqual([
      ['image-alt', 1],
      ['link-name', 2],
      ['label', 1],
      ['region', 2],
    ]);
  });
  it('グループの重大度は最も重いものにする', () => {
    const [group] = groupResults([result('x', 'review'), result('x', 'serious')]);
    expect(group.severity).toBe('serious');
  });
  it('説明文が全件で同じときだけ共通の説明文にする', () => {
    const [same] = groupResults([result('a', 'minor', '同じ'), result('a', 'minor', '同じ')]);
    const [different] = groupResults([result('b', 'minor', '1'), result('b', 'minor', '2')]);
    expect(same.sharedDescription).toBe('同じ');
    expect(different.sharedDescription).toBeUndefined();
  });
});

describe('W3C検査結果のグループ化', () => {
  it('種別とメッセージが同じものをまとめ、エラー・警告・情報の順に並べる', () => {
    const entry = (type: string, message: string) => ({ message: { type, message } });
    const groups = groupMessages([
      entry('info', 'i'),
      entry('warning', 'w'),
      entry('error', 'e1'),
      entry('error', 'e2'),
      entry('error', 'e2'),
      entry('warning', 'e2'),
    ]);
    expect(groups.map((group) => [group.type, group.message, group.items.length])).toEqual([
      ['error', 'e2', 2],
      ['error', 'e1', 1],
      ['warning', 'w', 1],
      ['warning', 'e2', 1],
      ['info', 'i', 1],
    ]);
  });
});
