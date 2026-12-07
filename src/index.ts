import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { BI_CONFIG } from './config/index.ts';
import { ensureProjectConfig, loadProjectConfig } from './config/project.ts';
import { ensureQuietStartup, registerSystemInstruction, registerTools } from './extension/index.ts';
import {
  registerBtwCommand,
  registerDiffCommand,
  registerDiscoveryCommands,
  registerDoctorCommand,
  registerGoalCommand,
  registerInitCommand,
  registerPlanCommand,
  registerReviewCommand,
  registerSecurityReviewCommand,
  registerSimplifyCommand,
  registerTasksCommand,
  registerVerifyCommand,
  registerWorktreeCommand,
} from './commands/index.ts';
import { installTui } from './tui/index.ts';
import { registerWorkingFeedback } from './tui/working-feedback.ts';
import { createPermissionModes } from './extension/permission-modes/index.ts';
import { registerScopedRulesCommand } from './extension/scoped-rules.ts';
import { registerMemoryCommands } from './commands/memory.ts';
import { registerHooksCommand } from './commands/hooks.ts';
import { registerStatsCommand } from './commands/stats.ts';
import { createDelegationRequests, type DelegationRequests } from './extension/subagents/request.ts';

// Pi extension entry point.
// Loaded via the "pi.extensions" manifest in package.json.
// Test with: pi -e ./
export default function (pi: ExtensionAPI) {
  let delegation: DelegationRequests | undefined;
  const permissionModes = createPermissionModes(pi, { authorizeSubagent: ctx => !!delegation?.current(ctx) });
  delegation = createDelegationRequests(pi, permissionModes);
  const { processManager, hasMemory, hasSubagent } = registerTools(pi, permissionModes, delegation);
  if (hasMemory) registerMemoryCommands(pi, permissionModes);
  registerSystemInstruction(pi, permissionModes, hasSubagent ? delegation : undefined);
  registerScopedRulesCommand(pi, permissionModes);
  registerBtwCommand(pi, permissionModes);
  registerDiffCommand(pi, permissionModes);
  registerDiscoveryCommands(pi, permissionModes);
  registerHooksCommand(pi, permissionModes, processManager);
  registerStatsCommand(pi, permissionModes);
  registerDoctorCommand(pi, permissionModes);
  registerInitCommand(pi);
  registerPlanCommand(pi, permissionModes);
  registerGoalCommand(pi);
  registerReviewCommand(pi);
  registerSecurityReviewCommand(pi, permissionModes, { specialists: true });
  registerSimplifyCommand(pi);
  registerTasksCommand(pi, processManager && { processManager, permissions: permissionModes });
  registerVerifyCommand(pi, permissionModes);
  registerWorktreeCommand(pi, permissionModes);
  registerWorkingFeedback(pi);

  pi.on('session_start', async (event, ctx) => {
    if (ctx.mode === 'tui') {
      const config = await loadProjectConfig(ctx.cwd);
      installTui(ctx, permissionModes, config.ui?.footerStyle ?? BI_CONFIG.ui.footerStyle, event.reason === 'startup');
    }
    if (permissionModes.mode !== 'plan') {
      await ensureProjectConfig(ctx.cwd);
      const projectConfig = await loadProjectConfig(ctx.cwd);
      await ensureQuietStartup(
        ctx.cwd,
        projectConfig.startup?.autoEnableQuietStartup ?? BI_CONFIG.startup.autoEnableQuietStartup,
      );
    }
    if (ctx.mode !== 'tui') ctx.ui.notify(BI_CONFIG.ui.startupMessage, 'info');
  });
}
