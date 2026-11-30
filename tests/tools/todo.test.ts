import assert from 'node:assert/strict';
import test from 'node:test';
import { decidePermission } from '../../src/extension/permission-modes/policy.ts';
import { createToolSystem, type Todo } from '../../src/tools/index.ts';
import { readTodos, TODO_ENTRY } from '../../src/tools/todo.ts';

test('rich todos use the existing branch store and preserve the legacy shape', async () => {
  const legacy = { id: 'first', text: 'Build a fixture', done: false };
  const branch = [{ type: 'custom', customType: TODO_ENTRY, data: [legacy] }];
  let saved: Todo[] | undefined;
  const store = { read: () => saved ?? readTodos(branch), write: (items: Todo[]) => { saved = items; } };
  const { dispatcher } = createToolSystem();
  const context = { workingDirectory: process.cwd(), sessionId: 'task', todoStore: store };
  const call = (args: Record<string, unknown>) => dispatcher.dispatch({ name: 'todo', arguments: args }, context);
  assert.deepEqual(readTodos(branch), [legacy]);
  assert.equal((await call({ action: 'list' })).output, '[ ] first Build a fixture');
  const added = await call({ action: 'add', text: 'Run tests', description: 'Use the fixture', status: 'in_progress', blockedBy: ['first'] });
  assert.ok(added.success && added.output);
  const id = added.output;
  assert.match((await call({ action: 'list' })).output!, /\[~\].*Run tests\n  Use the fixture\n  Blocked by: first/);
  assert.equal(decidePermission('plan', 'todo', { action: 'update', id, status: 'pending' }, context.workingDirectory).action, 'allow');
  assert.match((await call({ action: 'update', id: 'first', blockedBy: [id] })).error!, /cycle/);
  assert.equal((await call({ action: 'update', id, blockedBy: ['missing'] })).success, false);
  assert.ok((await call({ action: 'complete', id: 'first' })).success);
  assert.doesNotMatch((await call({ action: 'list' })).output!, /Blocked by/);
  assert.ok((await call({ action: 'update', id, status: 'pending', description: '' })).success);
  assert.ok((await call({ action: 'remove', id: 'first' })).success);
  assert.deepEqual(readTodos([...branch, { type: 'custom', customType: TODO_ENTRY, data: saved }]), [
    { id, text: 'Run tests', done: false, status: 'pending' },
  ]);
  assert.deepEqual(readTodos(branch), [legacy]);
});
