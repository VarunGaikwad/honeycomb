import type { ChildProcess } from 'node:child_process';
import type { ToolContext } from './tools.ts';

export interface ManagedProcess {
  child: ChildProcess;
  background?: boolean;
  output: string;
  outputTruncated?: boolean;
  exited?: { code: number | null; signal: NodeJS.Signals | null };
}

export interface ManagedJob {
  id: string;
  exited?: ManagedProcess['exited'];
}

export interface ExecutionOptions {
  /** Upper bound for foreground commands. Defaults to 30 seconds. */
  timeoutMs?: number;
  /** Maximum captured and returned output characters. Defaults to the bi config. */
  maxOutputChars?: number;
  /** Optional command policy. Deny by default only when this callback rejects. */
  allowCommand?: (command: string, context: ToolContext, shell?: 'bash' | 'powershell' | 'node') => boolean | Promise<boolean>;
}
