import type { ProjectConfig } from '../config/project.ts';

import type { Todo, UndoEntry } from './agent.ts';

export interface ToolContext {
  undoEpoch?: number;
  undoTurn?: number;
  checkUndo?: (entries: UndoEntry[]) => boolean;
  checkNotebookEdit?: () => boolean;
  authorizeLsp?: (file: string) => Promise<string | undefined>;
  authorizeWebFetch?: () => boolean;
  authorizeWebSearch?: () => string | undefined;
  canAccessMemory?: (file: string, write: boolean) => boolean;
  authorizeImage?: () => boolean;
  delegatedAccess?: () => boolean;
  imageApprovalCurrent?: () => boolean;
  canReadLspLocation?: (file: string) => boolean;
  todoStore?: { read(): Todo[]; write(items: Todo[]): void };
  sessionId: string;
  workingDirectory: string;
  projectConfig?: ProjectConfig;
  signal?: AbortSignal;
  confirmDestructive?: (operation: string, target: string) => Promise<boolean>;
  confirmSensitiveRead?: (description: string) => Promise<boolean>;
  confirmCommand?: (command: string, shell?: 'bash' | 'powershell' | 'node') => Promise<boolean>;
  askUser?: (question: string) => Promise<string>;
  delegateAgent?: (request: { agent?: string; tasks: string[] }) => Promise<ToolResult>;
}

export interface ToolResult {
  success: boolean;
  output?: string;
  image?: { type: 'image'; data: string; mimeType: 'image/png' | 'image/jpeg' };
  error?: string;
  metadata?: Record<string, unknown>;
}

export interface Tool<Args extends Record<string, unknown> = Record<string, unknown>> {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  promptSnippet?: string;
  promptGuidelines?: string[];
  validate?: (args: unknown) => args is Args;
  execute(args: Args, context: ToolContext): Promise<ToolResult>;
}

export type ToolErrorCode =
  | 'TOOL_NOT_FOUND'
  | 'INVALID_ARGUMENTS'
  | 'OPERATION_CANCELLED'
  | 'EXECUTION_FAILED'
  | 'INTERNAL_ERROR';

export interface ToolCall {
  name: string;
  arguments: unknown;
}

export interface DispatchResult extends ToolResult {
  errorCode?: ToolErrorCode;
}
