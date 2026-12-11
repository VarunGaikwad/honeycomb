import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { BI_CONFIG } from './config/index.ts';
import { ensureProjectConfig, loadProjectConfig } from './config/project.ts';
import { ensureQuietStartup, registerSystemInstruction, registerTools } from './extension/index.ts';
import {
  registerBtwCommand,
  registerCouncilCommand,
  registerDiffCommand,
  registerDiscoveryCommands,
  registerDoctorCommand,
  registerGoalCommand,
  registerInitCommand,
  registerPlanCommand,
  registerOrchestratorCommand,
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
import { ensureSessionSubagentModelSettings } from './extension/subagent-settings.ts';

// Pi extension entry point.
// Loaded via the "pi.extensions" manifest in package.json.
// Test with: pi -e ./
export default function (pi: ExtensionAPI) {
  const permissionModes = createPermissionModes(pi);
  const { processManager, hasMemory } = registerTools(pi, permissionModes);
  if (hasMemory) registerMemoryCommands(pi, permissionModes);
  registerSystemInstruction(pi, permissionModes);
  registerScopedRulesCommand(pi, permissionModes);
  registerBtwCommand(pi, permissionModes);
  registerCouncilCommand(pi);
  registerOrchestratorCommand(pi);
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
    const subagentSettingsWarning = await ensureSessionSubagentModelSettings(pi, ctx);
    if (subagentSettingsWarning) ctx.ui.notify(`Honeycomb: ${subagentSettingsWarning}`, 'warning');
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
