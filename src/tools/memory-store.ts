import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { isProtectedWrite, resolvePermissionPath } from '../extension/permission-modes/paths.ts';
import { atomicReplace } from './filesystem.ts';

export const memoryRelativePath = '.pi/memory.json';
export const MAX_MEMORY_NOTE = 4000;
const MAX_MEMORY_BYTES = 128 * 1024;
const MAX_ENTRIES = 100;

export function memoryPath(cwd: string): string {
  const root = resolvePermissionPath(cwd, '.');
  const file = path.join(root, memoryRelativePath);
  if (isProtectedWrite(file) || resolvePermissionPath(root, file) !== file) throw new Error('Unsafe project memory path');
  return file;
}

interface MemorySnapshot {
  file: string;
  entries: string[];
  existing?: { bytes: Buffer; dev: number; ino: number; mode: number };
}

export async function readMemory(cwd: string, file = memoryPath(cwd)): Promise<MemorySnapshot> {
  if (memoryPath(cwd) !== file) throw new Error('Project memory path changed');
  let handle;
  try { handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && memoryPath(cwd) === file) return { file, entries: [] };
    throw error;
  }
  try {
    const stat = await handle.stat();
    const { size, dev, ino, mode, nlink } = stat;
    if (!stat.isFile() || nlink !== 1 || size > MAX_MEMORY_BYTES) throw new Error('Memory requires a regular file with one link and at most 128 KiB');
    const buffer = Buffer.alloc(size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== size || memoryPath(cwd) !== file) throw new Error('Project memory changed while reading');
    const bytes = buffer.subarray(0, length);
    let value: unknown;
    try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new Error('Invalid project memory format'); }
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => key !== 'entries')) {
      throw new Error('Invalid project memory format');
    }
    const entries = (value as { entries?: unknown }).entries;
    if (!Array.isArray(entries) || entries.length > MAX_ENTRIES || entries.some(item => typeof item !== 'string')) throw new Error('Invalid project memory entries');
    return { file, entries, existing: { bytes, dev, ino, mode } };
  } finally { await handle.close(); }
}

export async function writeMemory(cwd: string, previous: MemorySnapshot, entries: string[], permitted = () => true): Promise<void> {
  const saved = Buffer.from(`${JSON.stringify({ entries }, null, 2)}\n`);
  if (entries.length > MAX_ENTRIES || saved.length > MAX_MEMORY_BYTES) throw new Error('Project memory limit exceeded');
  const { file, existing } = previous;
  const recheck = async () => {
    if (!permitted()) throw new Error('Memory write is no longer permitted');
    const current = (await readMemory(cwd, file)).existing;
    if ((existing && (!current || current.dev !== existing.dev || current.ino !== existing.ino || current.mode !== existing.mode ||
        !current.bytes.equals(existing.bytes))) || (!existing && current)) throw new Error('Project memory changed before saving');
    if (!permitted() || memoryPath(cwd) !== file) throw new Error('Memory write is no longer permitted');
  };
  await recheck();
  if (existing) {
    await atomicReplace(file, saved, existing.mode, recheck);
  } else {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await recheck();
    const handle = await fs.open(file, 'wx', 0o600);
    try { await handle.writeFile(saved); } finally { await handle.close(); }
  }
}
