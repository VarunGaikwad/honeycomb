import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export function registerOrchestratorCommand(pi: ExtensionAPI) {
  pi.registerCommand('orchestrator', {
    description: 'Orchestrate planner, implementer, and tester subagents in sequence',
    handler: async (args, ctx) => {
      if (!ctx.isIdle()) {
        ctx.ui.notify('Agent is busy — wait for the current run to finish, then try /orchestrator again.', 'warning');
        return;
      }
      const task = args.trim();
      pi.sendUserMessage([
        'Run an orchestration using the subagent tool in three sequential calls.',
        'First call: agent "planner", task as given.',
        'Second call: agent "implementer", task as given plus the planner output as context.',
        'Third call: agent "tester", task as given plus the implementer output as context.',
        'Each agent works from its bundled profile.',
        'Combine the final outputs into one summary of the orchestrated work.',
        task ? `Task: ${task}` : '',
      ].filter(Boolean).join('\n'));
    },
  });
}
