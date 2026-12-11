import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { join } from 'node:path';
import { ensureSubagentModelSettings, type SubagentModelReference } from '../tools/subagent.ts';

/** Create the global subagent model mapping on startup, using Pi's active model as the default. */
export async function ensureSessionSubagentModelSettings(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
): Promise<string | undefined> {
  const defaultModel = ctx.model
    ? { provider: ctx.model.provider, id: ctx.model.id }
    : defaultModelFromSettings(pi);
  if (!defaultModel) return undefined;
  const result = await ensureSubagentModelSettings(join(getAgentDir(), 'settings.json'), defaultModel);
  return result.warning;
}

function defaultModelFromSettings(pi: ExtensionAPI): SubagentModelReference | undefined {
  if (typeof pi.getSettings !== 'function') return undefined;
  const settings = pi.getSettings();
  return settings.defaultProvider && settings.defaultModel
    ? { provider: settings.defaultProvider, id: settings.defaultModel }
    : undefined;
}
