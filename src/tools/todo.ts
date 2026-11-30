import { randomUUID } from 'node:crypto';
import type { AgentToolDefinition, Args, Todo, TodoStatus } from '../types/index.ts';

export const TODO_ENTRY = 'bi.todos';
const statuses = ['pending', 'in_progress', 'completed'] as const;
const maxTodos = 100, maxText = 1000, maxDescription = 2000, maxDependencies = 20;
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 64;
const text = (value: unknown): value is string => typeof value === 'string' && value.length <= maxText && !!value.trim();
const description = (value: unknown): value is string => typeof value === 'string' && value.length <= maxDescription;
const dependencies = (value: unknown): value is string[] => Array.isArray(value) && value.length <= maxDependencies && value.every(id) && new Set(value).size === value.length;
const status = (value: unknown): value is TodoStatus => statuses.includes(value as TodoStatus);

export function readTodos(entries: readonly unknown[]): Todo[] {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i] as { type?: string; customType?: string; data?: unknown } | undefined;
    if (entry?.type !== 'custom' || entry.customType !== TODO_ENTRY) continue;
    const data = entry.data;
    if (!Array.isArray(data) || data.length > maxTodos || !data.every(isTodo)) continue;
    if (new Set(data.map(item => item.id)).size !== data.length) continue;
    return data.map(({ id, text, done, status, description, blockedBy }) => ({ id, text, done,
      ...(status ? { status } : {}), ...(description ? { description } : {}), ...(blockedBy?.length ? { blockedBy: [...blockedBy] } : {}),
    }));
  }
  return [];
}

function isTodo(value: unknown): value is Todo {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return id(item.id) && typeof item.text === 'string' && item.text.length <= maxText && typeof item.done === 'boolean' &&
    (item.status === undefined || (status(item.status) && item.done === (item.status === 'completed'))) &&
    (item.description === undefined || description(item.description)) && (item.blockedBy === undefined || dependencies(item.blockedBy));
}

export function todoMark(todo: Todo): string {
  return todo.done ? '[x]' : todo.status === 'in_progress' ? '[~]' : '[ ]';
}

export function unmetDependencies(todo: Todo, todos: Todo[]): Todo[] {
  if (todo.done || !todo.blockedBy?.length) return [];
  return todos.filter(item => !item.done && todo.blockedBy!.includes(item.id));
}

export function validTodoArgs(input: unknown): input is Args {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const { action, id: target, text: title, description: detail, status: state, blockedBy, ...rest } = input as Args;
  if (Object.keys(rest).length) return false;
  const fields = [title, detail, state, blockedBy];
  if (action === 'list') return target === undefined && fields.every(field => field === undefined);
  if (action === 'complete' || action === 'remove') return id(target) && fields.every(field => field === undefined);
  if (action === 'add' ? target !== undefined || !text(title) : action !== 'update' || !id(target) || fields.every(field => field === undefined)) return false;
  return (title === undefined || text(title)) && (detail === undefined || description(detail)) &&
    (state === undefined || status(state)) && (blockedBy === undefined || dependencies(blockedBy));
}

function validDependencies(items: Todo[], target: string, ids: string[]): boolean {
  const byId = new Map(items.map(item => [item.id, item]));
  if (ids.some(value => !byId.has(value))) return false;
  const visited = new Set<string>();
  const pending = [...ids];
  while (pending.length) {
    const value = pending.pop()!;
    if (value === target) return false;
    if (visited.has(value)) continue;
    visited.add(value);
    pending.push(...(byId.get(value)?.blockedBy ?? []));
  }
  return true;
}

export function createTodoDefinition(): AgentToolDefinition {
  let fallback: Todo[] = [];
  return {
    name: 'todo',
    description: 'Track multi-step tasks on the current Pi branch. Actions: list, add (text), update (id and changes), complete (id), remove (id). Optional task fields: description, status, blockedBy (task IDs).',
    promptGuideline: 'Use todo for tasks with several distinct steps; skip it for single quick edits. Use in_progress for the current task and mark items complete when they are done.',
    shape: {},
    parameters: { type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: { enum: ['list', 'add', 'update', 'complete', 'remove'] },
      id: { type: 'string', maxLength: 64 }, text: { type: 'string', maxLength: maxText },
      description: { type: 'string', maxLength: maxDescription }, status: { enum: statuses },
      blockedBy: { type: 'array', maxItems: maxDependencies, items: { type: 'string', maxLength: 64 } },
    } },
    execute: async (args, context) => {
      if (!validTodoArgs(args)) return { success: false, error: 'Invalid todo action or fields' };
      const items = context.todoStore?.read() ?? fallback;
      const action = args.action;
      if (action === 'list') return { success: true, output: items.map(item => {
        const blocked = unmetDependencies(item, items);
        return `${todoMark(item)} ${item.id} ${item.text}${item.description ? `\n  ${item.description}` : ''}${blocked.length ? `\n  Blocked by: ${blocked.map(dep => dep.id).join(', ')}` : ''}`;
      }).join('\n') || 'No todos' };
      const save = (next: Todo[]) => {
        context.signal?.throwIfAborted();
        if (context.todoStore) context.todoStore.write(next);
        else fallback = next;
      };
      const target = action === 'add' ? randomUUID() : args.id as string;
      const item = items.find(entry => entry.id === target);
      if (action !== 'add' && !item) return { success: false, error: 'Todo not found' };
      if (action === 'remove') {
        save(items.filter(entry => entry.id !== target).map(entry => entry.blockedBy?.includes(target)
          ? { ...entry, blockedBy: entry.blockedBy.filter(dep => dep !== target) } : entry));
        return { success: true, output: 'Todo updated' };
      }
      if (action === 'add' && items.length >= maxTodos) return { success: false, error: 'Todo limit exceeded' };
      const blockedBy = (args.blockedBy as string[] | undefined) ?? item?.blockedBy;
      if (blockedBy?.length && !validDependencies(items, target, blockedBy)) {
        return { success: false, error: 'Dependencies must refer to existing tasks and cannot create a cycle' };
      }
      const state = action === 'complete' ? 'completed' : (args.status as TodoStatus | undefined) ?? item?.status ?? (item?.done ? 'completed' : 'pending');
      const detail = (args.description as string | undefined) ?? item?.description;
      const updated: Todo = { id: target, text: (args.text as string | undefined) ?? item!.text, done: state === 'completed', status: state,
        ...(detail ? { description: detail } : {}), ...(blockedBy?.length ? { blockedBy: [...blockedBy] } : {}),
      };
      save(action === 'add' ? [...items, updated] : items.map(entry => entry.id === target ? updated : entry));
      return { success: true, output: action === 'add' ? target : 'Todo updated' };
    },
  };
}
