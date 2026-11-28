import type { ValidatorMessage, ValidatorResponse } from '../types/validator';
import { translateValidatorMessage } from './translations';
export function normalizeValidatorResponse(value: unknown): ValidatorResponse {
  if (
    !value ||
    typeof value !== 'object' ||
    !Array.isArray((value as { messages?: unknown }).messages)
  )
    return { messages: [] };
  const messages = (value as { messages: unknown[] }).messages
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item): ValidatorMessage => {
      const raw = String(item.type ?? 'info');
      const type =
        raw === 'error'
          ? 'error'
          : raw === 'info' && String(item.subType) === 'warning'
            ? 'warning'
            : 'info';
      const message = String(item.message ?? '');
      const number = (key: string) =>
        typeof item[key] === 'number' ? (item[key] as number) : undefined;
      return {
        type,
        message,
        explanation: translateValidatorMessage(message),
        firstLine: number('firstLine'),
        lastLine: number('lastLine'),
        firstColumn: number('firstColumn'),
        lastColumn: number('lastColumn'),
        extract: typeof item.extract === 'string' ? item.extract : undefined,
        hiliteStart: number('hiliteStart'),
        hiliteLength: number('hiliteLength'),
      };
    });
  return { messages };
}
