import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { join } from 'node:path';
import { Type } from 'typebox';
import { readTodos, TODO_ENTRY } from '../tools/todo.ts';
import { askQuestion } from './ask-user.ts';
import { createToolSystem } from '../tools/index.ts';
import { nodeCommandPreview } from '../tools/execution.ts';
import { availableShellTool, shellForTool } from '../tools/shells.ts';
import type { AskResult, DispatchResult, ToolContext } from '../types/index.ts';
import type { PermissionController } from './permission-modes/index.ts';
import { decidePermission } from './permission-modes/policy.ts';
import { loadPermissionRules } from './permission-modes/rules.ts';
import { createPermissionPrompter } from '../tui/permission-dialog.ts';
import { literal } from '../tui/text.ts';
import { resolvePermissionPath } from './permission-modes/paths.ts';
import { toolPresentation } from '../tui/tool-renderer.ts';
import { LSP_FLAG, resolveLspServer } from '../tools/lsp.ts';
import { WEB_FETCH_FLAG } from '../tools/web-fetch.ts';
import { getTavilyKey, WEB_SEARCH_FLAG, webSearchSetupTip } from '../tools/web-search.ts';
import { clearLspSelection, registerLspMenu, selectedLspServer } from './lsp-menu.ts';
import { imageMime } from '../tools/image-read.ts';
import { showRewindHistory } from '../commands/rewind-history.ts';
import {
  delegateSubagents,
  mergeSubagentModelSettings,
  readSubagentModelSettings,
  readSubagentModelSettingsFile,
} from '../tools/subagent.ts';

const readOutputSchema = Type.Union([Type.String(), Type.Object({
  type: Type.Literal('image'), data: Type.String(), mimeType: Type.String(), note: Type.String(),
})]);

export function registerTools(pi: ExtensionAPI, permissionModes?: PermissionController) {
  // Pi supplies the UI context only while executing a tool. Keep the callback
  // injected at registration and bind the current context immediately before dispatch.
  let activeContext: ExtensionContext | undefined;
  const interactive = Boolean(process.stdin.isTTY);
  const prompter = permissionModes?.prompter ?? createPermissionPrompter();
  const { registry, dispatcher, processManager, journal } = createToolSystem(interactive ? {
    askUser: async (questions): Promise<AskResult> => {
      const ctx = activeContext;
      if (!ctx?.hasUI || permissionModes?.mode === 'dontAsk') return { status: 'declined' };
      const answers = [];
      for (const question of questions) {
        const answer = await askQuestion(ctx, question);
        if (!answer) return { status: 'declined' };
        answers.push(answer);
      }
      return { status: 'answered', answers };
    },
  } : {});

  let sessionLifetime = new AbortController();
  const retireProcesses = (renew: boolean) => {
    sessionLifetime.abort();
    processManager.clear();
    if (renew) sessionLifetime = new AbortController();
  };
  if (registry.has('lsp')) {
    pi.registerFlag?.(LSP_FLAG, { type: 'string', description: 'Opt into LSP with an absolute path to a trusted local stdio server' });
    if (permissionModes) registerLspMenu(pi, permissionModes, () => sessionLifetime.signal);
  }
  if (registry.has('web_fetch')) {
    pi.registerFlag?.(WEB_FETCH_FLAG, { type: 'boolean', description: 'Opt into model-initiated public HTTPS fetches with per-request approval' });
  }
  if (registry.has('web_search')) pi.registerFlag?.(WEB_SEARCH_FLAG, {
    type: 'boolean', description: 'Opt into Tavily web search with per-query approval',
  });
  pi.on?.('session_start', async (_event, ctx) => {
    retireProcesses(true);
    const active = pi.getActiveTools?.();
    if (active?.some(name => !availableShellTool(name))) pi.setActiveTools(active.filter(name => availableShellTool(name)));
    clearLspSelection(pi);
    if (registry.has('web_fetch') && permissionModes && ctx.hasUI && ctx.isProjectTrusted?.() &&
        !['plan', 'dontAsk'].includes(permissionModes.mode) && pi.getFlag?.(WEB_FETCH_FLAG) === true) {
      const tools = pi.getActiveTools();
      if (!tools.includes('web_fetch')) pi.setActiveTools([...tools, 'web_fetch']);
    }
    if (registry.has('web_search') && pi.getFlag?.(WEB_SEARCH_FLAG) === true && ctx.hasUI) {
      if (!getTavilyKey()) ctx.ui.notify(webSearchSetupTip, 'warning');
      else if (permissionModes && ctx.isProjectTrusted?.() && !['plan', 'dontAsk'].includes(permissionModes.mode)) {
        const tools = pi.getActiveTools();
        if (!tools.includes('web_search')) pi.setActiveTools([...tools, 'web_search']);
      }
    }
    const flag = pi.getFlag?.(LSP_FLAG);
    if (!flag || !registry.has('lsp') || !permissionModes || permissionModes.mode === 'plan' || !ctx.isProjectTrusted?.()) return;
    const lifetime = sessionLifetime.signal;
    if (!await resolveLspServer(flag, ctx.cwd)) {
      ctx.ui.notify('Honeycomb LSP requires an existing executable outside the workspace.', 'warning');
      return;
    }
    if (lifetime.aborted || (permissionModes.mode as string) === 'plan') return;
    const tools = pi.getActiveTools();
    if (!tools.includes('lsp')) pi.setActiveTools([...tools, 'lsp']);
  });
  pi.on?.('session_tree', () => retireProcesses(true));
  pi.on?.('session_shutdown', () => { clearLspSelection(pi); retireProcesses(false); });

  let undoEpoch = 0, turnCount = 0;
  let undoTurn: number | undefined;
  if (permissionModes && journal) {
    const retireHistory = () => { journal.reset(++undoEpoch); turnCount = 0; undoTurn = undefined; };
    pi.on?.('session_start', retireHistory);
    pi.on?.('session_tree', retireHistory);
    pi.on?.('session_shutdown', retireHistory);
    pi.on?.('turn_start', () => { undoTurn = ++turnCount; });
    pi.on?.('turn_end', () => { undoTurn = undefined; });
  }
  const undoContext = (ctx: ExtensionContext, signal?: AbortSignal): Pick<ToolContext, 'undoEpoch' | 'undoTurn' | 'checkUndo' | 'confirmDestructive'> => {
    const epoch = undoEpoch;
    const mode = permissionModes?.mode ?? 'default';
    const checkUndo: NonNullable<ToolContext['checkUndo']> = entries => {
      if (epoch !== undoEpoch || signal?.aborted || (!ctx.hasUI && mode !== 'bypassPermissions') || ['plan', 'dontAsk'].includes(mode) || (permissionModes?.mode ?? 'default') !== mode) return false;
      const config = loadPermissionRules(ctx.cwd, () => {});
      if (config.invalid || decidePermission(mode, 'undo', {}, ctx.cwd, config.rules).action === 'deny') return false;
      return entries.every(({ file: path, before }) => before === null ? decidePermission(mode, 'delete', { path }, ctx.cwd, config.rules).action !== 'deny' : ['write', 'edit'].every(tool => decidePermission(mode, tool, tool === 'write' ? { path, content: '' } : { path, old_str: '', new_str: '' }, ctx.cwd, config.rules).action !== 'deny'));
    };
    return { undoEpoch: epoch, undoTurn, checkUndo, confirmDestructive: (operation, targets) =>
      mode === 'bypassPermissions' ? Promise.resolve(true) : prompter.confirm(ctx, `Confirm ${operation}`, literal(targets, true), signal) };
  };
  const rewindCommand: Parameters<ExtensionAPI['registerCommand']>[1] = {
    description: 'Restore the last tracked file operation, or inspect /rewind history [turn]',
    async handler(args, ctx) {
      if (!ctx.hasUI) return;
      if (ctx.mode !== 'tui' || !ctx.isIdle() || ctx.hasPendingMessages()) {
        return ctx.ui.notify('Use /rewind in an idle terminal session.', 'warning');
      }
      if (!registry.has('undo') || !journal || !permissionModes) return ctx.ui.notify('The Honeycomb agent tool group is disabled.', 'warning');
      const input = args.trim();
      if (input) {
        const history = /^history(?:\s+(0|[1-9][0-9]{0,8}))?$/.exec(input);
        if (!history) return ctx.ui.notify('Usage: /rewind [history [turn]]', 'warning');
        return showRewindHistory(ctx, permissionModes, journal, undoEpoch, history[1] === undefined ? undefined : Number(history[1]));
      }
      const guard = undoContext(ctx);
      const result = await dispatcher.dispatch({ name: 'undo', arguments: {} }, {
        ...guard, workingDirectory: ctx.cwd, sessionId: actualSessionId(ctx), signal: ctx.signal,
        checkUndo: paths => ctx.isIdle() && !ctx.hasPendingMessages() && !!guard.checkUndo?.(paths),
      });
      ctx.ui.notify(result.success ? result.output ?? 'Restored patch.' : result.error ?? 'Restore failed.', result.success ? 'info' : 'warning');
    },
  };
  if (permissionModes) {
    pi.registerCommand?.('rewind', rewindCommand);
    pi.registerCommand?.('checkpoint', { ...rewindCommand, description: 'Alias for /rewind (latest Honeycomb file operation only)' });
  }

  for (const tool of registry.list()) {
    pi.registerTool({
      name: tool.name,
      label: `🔧 ${tool.name}`,
      description: tool.description,
      ...(['lsp', 'web_fetch', 'web_search'].includes(tool.name) ? { defaultActive: false, executionMode: 'sequential' as const } : {}),
      ...(tool.promptSnippet ? { promptSnippet: tool.promptSnippet } : {}),
      ...(tool.promptGuidelines ? { promptGuidelines: tool.promptGuidelines } : {}),
      parameters: Type.Unsafe(tool.parameters as never),
      ...(tool.name === 'read' ? { outputSchema: readOutputSchema } : {}),
      ...(['ask_user', 'todo', 'memory', 'edit', 'write', 'apply_patch', 'undo', 'notebook_edit'].includes(tool.name) ? { executionMode: 'sequential' as const } : {}),
      ...toolPresentation(tool.name),
      async execute(toolCallId, params, callSignal, _onUpdate, ctx) {
        const attachImage = tool.name === 'read' && !!imageMime((params as Record<string, unknown>)?.path);
        const lifetime = attachImage || ['bash', 'powershell', 'background', 'terminal', 'run_code', 'process', 'kill', 'grep',
          'todo', 'memory', 'write', 'edit', 'apply_patch', 'undo', 'notebook_edit', 'lsp', 'web_fetch', 'web_search'].includes(tool.name)
          ? sessionLifetime.signal : undefined;
        const signal = lifetime && callSignal ? AbortSignal.any([callSignal, lifetime]) : lifetime ?? callSignal;
        activeContext = ctx;
        let sessionId: string;
        try {
          sessionId = actualSessionId(ctx);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            content: [{ type: 'text' as const, text: message }],
            details: { success: false, errorCode: 'INTERNAL_ERROR' },
            isError: true,
          };
        }
        const confirm = async (title: string, text: string) => {
          const mode = permissionModes?.mode;
          if (mode === 'bypassPermissions') return true;
          if (!ctx.hasUI || mode === 'dontAsk') return false;
          return await prompter.confirm(ctx, title, text, signal) && permissionModes?.mode === mode;
        };
        const notebookEpoch = undoEpoch;
        const callMode = permissionModes?.mode;
        const imageModel = attachImage ? ctx.model : undefined;
        const imageApprovalCurrent = () => {
          if (!callMode || callMode !== permissionModes?.mode || signal?.aborted ||
              (callMode !== 'bypassPermissions' && !ctx.hasUI) || !ctx.isProjectTrusted?.() ||
              ctx.model !== imageModel || !imageModel?.input?.includes('image')) return false;
          const config = loadPermissionRules(ctx.cwd, () => {});
          const action = decidePermission(callMode, 'read', params, ctx.cwd, config.rules).action;
          return !config.invalid && (callMode === 'bypassPermissions' ? action === 'allow' : action === 'ask');
        };
        const context: ToolContext = {
          sessionId,
          workingDirectory: ctx.cwd,
          ...(attachImage ? {
            authorizeImage: () => imageApprovalCurrent() && permissionModes?.consumeCommitApproval(toolCallId, ctx, params as Record<string, unknown>, tool.name) === true,
            imageApprovalCurrent,
          } : {}),
          ...(tool.name === 'lsp' ? { authorizeLsp: async (file: string) => {
            if (!permissionModes || !ctx.isProjectTrusted?.() || signal?.aborted) return;
            const server = await selectedLspServer(pi, ctx.cwd);
            const args = params as Record<string, unknown>;
            if (!server || signal?.aborted || !ctx.isProjectTrusted?.() || typeof args.path !== 'string' || resolvePermissionPath(ctx.cwd, args.path) !== file) return;
            if (permissionModes.consumeCommitApproval(toolCallId, ctx, args, tool.name, server) === true) return server;
          }, canReadLspLocation: (file: string) => {
            if (!permissionModes || !ctx.isProjectTrusted?.() || signal?.aborted) return false;
            const config = loadPermissionRules(ctx.cwd, () => {});
            return !config.invalid && decidePermission(permissionModes.mode, 'read', { path: file }, ctx.cwd, config.rules).action === 'allow';
          } } : {}),
          ...(tool.name === 'web_fetch' ? { authorizeWebFetch: () =>
            !!permissionModes && (permissionModes.mode === 'bypassPermissions' || ctx.hasUI) && !!ctx.isProjectTrusted?.() && !signal?.aborted &&
            pi.getFlag?.(WEB_FETCH_FLAG) === true && pi.getActiveTools().includes('web_fetch') &&
            permissionModes.consumeCommitApproval(toolCallId, ctx, params as Record<string, unknown>, tool.name) === true,
          } : {}),
          ...(tool.name === 'web_search' ? { authorizeWebSearch: () => {
            if (!permissionModes || (permissionModes.mode !== 'bypassPermissions' && !ctx.hasUI) || !ctx.isProjectTrusted?.() || signal?.aborted ||
                pi.getFlag?.(WEB_SEARCH_FLAG) !== true || !pi.getActiveTools().includes('web_search')) return;
            const key = getTavilyKey();
            if (key && permissionModes.consumeCommitApproval(toolCallId, ctx, params as Record<string, unknown>, tool.name)) return key;
          } } : {}),
          ...(tool.name === 'todo' ? { todoStore: {
            read: () => readTodos(ctx.sessionManager.getBranch()),
            write: items => { signal?.throwIfAborted(); pi.appendEntry(TODO_ENTRY, items); },
          } } : {}),
          ...(tool.name === 'memory' && permissionModes ? { canAccessMemory: (file: string, write: boolean) => {
            if (!callMode || callMode !== permissionModes.mode || signal?.aborted) return false;
            const config = loadPermissionRules(ctx.cwd, () => {});
            return !config.invalid && decidePermission(callMode, 'memory', params, ctx.cwd, config.rules).action !== 'deny' &&
              decidePermission(callMode, 'read', { path: file }, ctx.cwd, config.rules).action === 'allow' &&
              (!write || decidePermission(callMode, 'write', { path: file, content: '' }, ctx.cwd, config.rules).action !== 'deny');
          } } : {}),
          signal,
          ...(tool.name === 'subagent' ? { delegateAgent: async ({ agent, tasks }: { agent?: string; tasks: string[] }) => delegateSubagents(tasks, {
            agent,
            workingDirectory: ctx.cwd,
            signal,
            currentModel: ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : undefined,
            availableModels: (ctx.scopedModels.length
              ? ctx.scopedModels.map(scoped => scoped.model)
              : ctx.modelRegistry.getAvailable())
              .map(model => ({ provider: model.provider, id: model.id })),
            modelSettings: mergeSubagentModelSettings(
              await readSubagentModelSettingsFile(join(getAgentDir(), 'settings.json')),
              readSubagentModelSettings(pi.getSettings()),
            ),
          }) } : {}),
          confirmDestructive: async (operation, target) => {
            if (tool.name === 'notebook_edit' && operation === 'edit notebook cell') {
              try {
                const args = params as Record<string, unknown>;
                if (signal?.aborted || typeof args.path !== 'string' || resolvePermissionPath(ctx.cwd, args.path) !== target) return false;
                return permissionModes?.consumeCommitApproval(toolCallId, ctx, args, tool.name) === true;
              } catch { return false; }
            }
            if (tool.name === 'delete' && operation === 'delete') {
              try {
                const args = params as Record<string, unknown>;
                if (signal?.aborted || typeof args.path !== 'string' || resolvePermissionPath(ctx.cwd, args.path) !== target) return false;
                return permissionModes?.consumeCommitApproval?.(toolCallId, ctx, args, tool.name) ?? confirm('Confirm delete', target);
              } catch { return false; }
            }
            const gitOperations: Record<string, string> = { git_commit: 'git commit', git_add: 'git add', git_checkout: 'git checkout', git_branch: 'create git branch' };
            if (gitOperations[tool.name] === operation) {
              if (signal?.aborted) return false;
              return permissionModes?.consumeCommitApproval?.(toolCallId, ctx, params as Record<string, unknown>, tool.name)
                ?? confirm(tool.name === 'git_commit' ? 'Commit staged changes?' : `Confirm ${operation}`, target);
            }
            return confirm(`Confirm ${operation}`, target);
          },
          confirmSensitiveRead: description => confirm('Allow sensitive Git diff?', description),
          confirmCommand: (command, shell) => {
            const args = params as Record<string, unknown>;
            const expected = tool.name === 'terminal' && typeof args.input === 'string'
              ? `Send terminal input to ${args.processId}:\n${args.input}`
              : tool.name === 'run_code' && typeof args.code === 'string'
                ? nodeCommandPreview(args.code)
                : args.command;
            const expectedShell = tool.name === 'run_code' ? 'node' : shellForTool(tool.name);
            if (command !== expected || shell !== expectedShell || signal?.aborted) return Promise.resolve(false);
            const approved = permissionModes?.consumeCommitApproval?.(toolCallId, ctx, args, tool.name);
            return approved === undefined ? confirm(shell === 'powershell' ? 'Run PowerShell command?' : 'Run shell command?', command) : Promise.resolve(approved);
          },
          ...(['edit', 'write', 'apply_patch', 'undo'].includes(tool.name) ? undoContext(ctx, signal) : {}),
          ...(tool.name === 'notebook_edit' ? {
            undoEpoch: notebookEpoch,
            undoTurn,
            checkNotebookEdit: () => {
              if (!callMode || notebookEpoch !== undoEpoch || permissionModes?.mode !== callMode) return false;
              const config = loadPermissionRules(ctx.cwd, () => {});
              const action = decidePermission(callMode, tool.name, params, ctx.cwd, config.rules).action;
              return !config.invalid && (callMode === 'bypassPermissions' ? action === 'allow' : action === 'ask');
            },
          } : {}),
        };
        const dispatched = await dispatcher.dispatch(
          { name: tool.name, arguments: params as Record<string, unknown> },
          context,
        );
        const result: DispatchResult = lifetime?.aborted
          ? { success: false, error: 'Tool session ended', errorCode: 'OPERATION_CANCELLED' }
          : dispatched;
        const text = result.output ?? result.error ?? '';
        return {
          content: [{ type: 'text' as const, text }, ...(result.image ? [result.image] : [])],
          ...(tool.name === 'read' && result.success ? { structuredContent: result.image ? { ...result.image, note: text } : text } : {}),
          details: { success: result.success, errorCode: result.errorCode, metadata: result.metadata },
          ...(result.success ? {} : { isError: true }),
        };
      },
    });
  }
  return { processManager: registry.has('process') ? processManager : undefined, hasMemory: registry.has('memory') };
}

function actualSessionId(ctx: ExtensionContext): string {
  const sessionManager = (ctx as ExtensionContext | undefined)?.sessionManager as
    | { getSessionId?: () => unknown }
    | undefined;
  if (typeof sessionManager?.getSessionId !== 'function') {
    throw new Error('File tracking unavailable: Pi session manager does not expose getSessionId()');
  }
  let sessionId: unknown;
  try {
    sessionId = sessionManager.getSessionId();
  } catch {
    throw new Error('File tracking unavailable: Pi session ID could not be obtained');
  }
  if (typeof sessionId !== 'string' || !sessionId) {
    throw new Error('File tracking unavailable: Pi session ID is unavailable');
  }
  return sessionId;
}
