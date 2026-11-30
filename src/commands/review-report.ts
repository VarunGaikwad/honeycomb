import { Type } from 'typebox';
import { Value } from 'typebox/value';

const report = Type.Object({
  summary: Type.String({ minLength: 1, maxLength: 500 }),
  findings: Type.Array(Type.Object({
    severity: Type.Union([Type.Literal('high'), Type.Literal('medium'), Type.Literal('low')]),
    file: Type.String({ minLength: 1, maxLength: 512 }),
    line: Type.Union([Type.Integer({ minimum: 1, maximum: 10_000_000 }), Type.Null()]),
    message: Type.String({ minLength: 1, maxLength: 750 }),
  }, { additionalProperties: false }), { maxItems: 12 }),
  limitations: Type.String({ minLength: 1, maxLength: 500 }),
}, { additionalProperties: false });

export const reviewReportFormat = `Return a single JSON object that matches this schema (no Markdown or extra text):\n${JSON.stringify(report)}`;

export function validatedReviewReport(text: string): string | undefined {
  if (!text || text.length > 16_000) return;
  try {
    const parsed: unknown = JSON.parse(text);
    if (Value.Check(report, parsed)) return JSON.stringify(parsed, null, 2);
  } catch { /* Do not show malformed provider responses as valid data. */ }
}
