import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { getPowerShellConfig, getShellConfig } from '@earendil-works/pi-coding-agent';
import { isWithin } from '../extension/permission-modes/paths.ts';

type ShellConfig = ReturnType<typeof getShellConfig>;
export type ShellName = 'bash' | 'powershell';
export type Shells = Partial<Record<ShellName, ShellConfig>>;
let detected: Shells | undefined;

function windowsShell(resolve: () => ShellConfig, posix: boolean): ShellConfig | undefined {
  try {
    const config = resolve();
    const shell = realpathSync(config.shell);
    if (isWithin(realpathSync(process.cwd()), shell)) return;
    if (posix) {
      // A legacy WSL launcher can exist even without a working distribution.
      const stdin = config.commandTransport === 'stdin';
      const probe = 'printf honeycomb';
      const result = spawnSync(shell, stdin ? config.args : [...config.args, probe], {
        cwd: path.dirname(shell), input: stdin ? probe + '\n' : undefined,
        encoding: 'utf8', timeout: 4000, windowsHide: true,
        env: { ...process.env, BASH_ENV: '', ENV: '' },
      });
      if (result.status !== 0 || result.stdout !== 'honeycomb') return;
    }
    return { ...config, shell };
  } catch { return; }
}

export function executionShells(): Shells {
  return detected ??= process.platform === 'win32'
    ? { powershell: windowsShell(getPowerShellConfig, false), bash: windowsShell(getShellConfig, true) }
    : { bash: { shell: '/bin/sh', args: ['-c'] } };
}

export function shellForTool(tool: string, shells: Shells = executionShells()): ShellName | undefined {
  if (tool === 'powershell' || tool === 'bash') return shells[tool] ? tool : undefined;
  if (tool === 'background' || tool === 'terminal') return shells.powershell ? 'powershell' : shells.bash ? 'bash' : undefined;
}

export function availableShellTool(tool: string, shells: Shells = executionShells()) {
  return !['bash', 'powershell', 'background', 'terminal'].includes(tool) || !!shellForTool(tool, shells);
}

export interface LaunchCommand { executable: string; args: string[]; stdinScript?: string }

export function shellCommand(command: string, name: ShellName | undefined, shells: Shells): LaunchCommand {
  const config = name && shells[name];
  if (!config) throw new Error('No compatible shell is available');
  if (name === 'powershell') {
    // Pass source intact through Win32 argv, including embedded quotes and newlines.
    const script = '[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n' + command;
    return { executable: config.shell, args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text',
      '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')] };
  }
  if (config.commandTransport === 'stdin') {
    // exec hands the existing stdin pipe to the command for later terminal input.
    return { executable: config.shell, args: config.args, stdinScript: `exec sh -c '${command.replaceAll("'", "'\\''")}'\n` };
  }
  return { executable: config.shell, args: [...config.args, command] };
}
