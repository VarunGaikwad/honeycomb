import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { isWithin } from '../extension/permission-modes/paths.ts';

/** Resolve only installed executables outside the active project. */
export async function resolveExternalExecutable(input: unknown, cwd: string): Promise<string | undefined> {
  if (typeof input !== 'string' || !path.isAbsolute(input) || input.includes('\0')) return;
  try {
    const root = await fs.realpath(cwd);
    const executable = await fs.realpath(input);
    if (isWithin(root, executable) || isWithin(path.resolve(cwd), path.resolve(input)) || !(await fs.stat(executable)).isFile()) return;
    await fs.access(executable, constants.X_OK);
    return executable;
  } catch { return undefined; }
}
