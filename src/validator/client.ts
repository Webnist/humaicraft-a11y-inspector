import type { ValidatorResponse } from '../types/validator';
import { normalizeValidatorResponse } from './normalize';
export async function validateHtml(endpoint: string, html: string): Promise<ValidatorResponse> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
    body: html,
  });
  if (!response.ok) throw new Error(`Validator HTTP ${response.status}`);
  return normalizeValidatorResponse(await response.json());
}
