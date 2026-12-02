import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleWidth } from '@earendil-works/pi-tui';
import { installTui } from '../../src/tui/index.ts';
import { ASCII, glyphs } from '../../src/tui/text.ts';

test('compact footer shows model, estimated costs and a run-only interrupt hint', () => {
  let footer: any, idle = true;
  const entries: any[] = [];
  const sessionManager = { getEntries: () => entries, getSessionId: () => 's', getLeafId: () => null };
  const ctx: any = { cwd: '/project', model: { name: 'Haiku 4.5' }, thinkingLevel: 'low', isIdle: () => idle, sessionManager, ui: {
    setHeader() {}, setFooter(factory: any) { footer = factory({ requestRender() {} }, { fg: (_: string, text: string) => text }, { getGitBranch: () => undefined, onBranchChange: () => () => {} }); },
  } };
  const permissions: any = { mode: 'default', label: 'Manual', cycle() {}, subscribe: () => () => {} };
  installTui(ctx, permissions, 'compact');
  try {
    const sep = ` ${glyphs.side} `;
    const badge = `${ASCII ? '||' : '⏸'} manual mode on`;
    const status = (level: string) => [`Haiku 4.5${ASCII ? ` (thinking: ${level})` : ` 💭 ${level}`}`, 'project', '$0.00 (~$0.00/prompt)'].join(sep);
    assert.deepEqual(footer.render(100), [status('low'), badge]);
    ctx.thinkingLevel = 'high';
    assert.deepEqual(footer.render(100), [status('high'), badge]);
    entries.push(
      { type: 'message', message: { role: 'user' } },
      { type: 'message', message: { role: 'user' } },
      { type: 'message', message: { role: 'assistant', usage: { cost: { total: 0.42 } } } },
    );
    idle = false;
    ctx.thinkingLevel = 'off';
    assert.deepEqual(footer.render(100), [
      ['Haiku 4.5', 'project', '$0.42 (~$0.21/prompt)'].join(sep),
      `${badge} ${glyphs.sep} esc to interrupt`,
    ]);
    for (const width of [1, 12, 40]) assert.ok(footer.render(width).every((line: string) => visibleWidth(line) <= width));
    idle = true;
    assert.equal(footer.render(100)[1], badge);
  } finally {
    footer.dispose();
  }
});

test('detailed footer handles narrow widths, unknown context and branch changes', () => {
  let footer: any, leaf = 'a';
  let entries: any[] = [];
  const manager = { getEntries: () => entries, getBranch: () => entries, getSessionId: () => 's', getLeafId: () => leaf, getHeader: () => null };
  const ctx: any = { cwd: '/project', model: { name: 'Model', id: 'one', provider: 'p' }, sessionManager: manager, getContextUsage: () => ({ percent: null, contextWindow: 200000 }), ui: {
    setHeader() {}, setFooter(factory: any) { footer = factory({ requestRender() {} }, { fg: (_: string, text: string) => text }, { getGitBranch: () => undefined, onBranchChange: () => () => {} }); },
  } };
  const permissions: any = { mode: 'default', label: 'Manual', cycle() {}, subscribe: () => () => {} };
  installTui(ctx, permissions);
  for (const width of [1, 12, 40, 200]) assert.ok(footer.render(width).every((line: string) => visibleWidth(line) <= width));
  assert.match(footer.render(200)[0], /\? context/);
  assert.match(footer.render(200)[2], /manual mode on/);
  assert.match(footer.render(200)[0], /project$/);
  assert.match(footer.render(200)[1], /est\. \$0\.000$/);
  assert.equal(visibleWidth(footer.render(200)[0]), 200);
  assert.equal(visibleWidth(footer.render(200)[1]), 200);
  entries = [{ type: 'message', message: { role: 'assistant', provider: 'p', model: 'other', usage: { input: 4 } } }]; leaf = 'b';
  assert.match(footer.render(200)[0], /last: p\/other/);
  assert.match(footer.render(200)[1], /4 in/);
  ctx.model = { name: 'Other', id: 'other', provider: 'p' };
  assert.doesNotMatch(footer.render(200)[0], /last:/);
  ctx.getContextUsage = () => ({ percent: 85, contextWindow: 200000 });
  assert.match(footer.render(200)[0], /85%/);
  entries = [...entries, { type: 'compaction', usage: { input: 2 } }]; leaf = 'c';
  assert.match(footer.render(200)[1], /6 in/);
  footer.dispose();
});

test('session name falls back to footer for external editors in both styles', () => {
  for (const style of ['compact', 'detailed'] as const) {
    let footer: any, name: string | undefined = 'Saved 🐝';
    const manager = { getSessionName: () => name, getEntries: () => [], getBranch: () => [], getSessionId: () => 's', getLeafId: () => null, getHeader: () => null };
    const external = () => {};
    const ctx: any = { cwd: '/project', sessionManager: manager, isIdle: () => true, ui: {
      getEditorComponent: () => external, setHeader() {}, setFooter(factory: any) { footer = factory({ requestRender() {} }, { fg: (_: string, text: string) => text }, { getGitBranch: () => undefined, onBranchChange: () => () => {} }); },
    } };
    installTui(ctx, undefined, style);
    assert.match(footer.render(40)[0], /Saved 🐝$/u);
    name = 'renamed\x1b[2J';
    assert.match(footer.render(40)[0], /renamed\\u001b\[2J$/);
    for (const width of [1, 5, 12, 40]) assert.ok(footer.render(width).every((line: string) => visibleWidth(line) <= width && !line.includes('\x1b[2J')));
    name = undefined;
    assert.doesNotMatch(footer.render(40).join('\n'), /renamed/);
    footer.dispose();
  }
});

test('session name is not duplicated in footer when Honeycomb owns editor', () => {
  let footer: any, editorFactory: any;
  const ctx: any = { cwd: '/project', isIdle: () => true, sessionManager: {
    getSessionName: () => 'Named', getEntries: () => [], getSessionId: () => 's', getLeafId: () => null,
  }, ui: {
    theme: { fg: (_: string, text: string) => text }, getEditorComponent: () => editorFactory, setEditorComponent: (factory: any) => { editorFactory = factory; },
    setHeader() {}, setFooter(factory: any) { footer = factory({ requestRender() {} }, { fg: (_: string, text: string) => text }, { getGitBranch: () => undefined, onBranchChange: () => () => {} }); },
  } };
  const permissions: any = { mode: 'default', label: 'Manual', cycle() {}, subscribe: () => () => {} };
  installTui(ctx, permissions, 'compact');
  assert.doesNotMatch(footer.render(80).join('\n'), /Named/);
  const editor = editorFactory({ terminal: { rows: 20 }, requestRender() {} }, { borderColor: (s: string) => s, selectList: {} }, { getKeys: () => [] });
  assert.match(editor.render(80)[0], /Named/);
  footer.dispose();
});

test('session totals include other branches while last model follows active branch', () => {
  let footer: any, leaf = 'a', sid = 'first';
  const a = { type: 'message', message: { role: 'assistant', provider: 'p', model: 'a', usage: { input: 10 } } };
  const b = { type: 'message', message: { role: 'assistant', provider: 'p', model: 'b', usage: { input: 20 } } };
  let entries = [a, b];
  const manager = { getEntries: () => entries, getBranch: () => leaf === 'a' ? [a] : [b], getSessionId: () => sid, getLeafId: () => leaf, getHeader: () => null };
  const ctx: any = { cwd: '/project', model: { name: 'Selected', id: 'selected', provider: 'p' }, sessionManager: manager, getContextUsage: () => undefined, ui: {
    setHeader() {}, setFooter(factory: any) { footer = factory({ requestRender() {} }, { fg: (_: string, text: string) => text }, { getGitBranch: () => undefined, onBranchChange: () => () => {} }); },
  } };
  installTui(ctx);
  assert.match(footer.render(200)[0], /last: p\/a/);
  assert.match(footer.render(200)[1], /30 in/);
  leaf = 'b';
  assert.match(footer.render(200)[0], /last: p\/b/);
  assert.match(footer.render(200)[1], /30 in/);
  sid = 'second'; entries = [b];
  assert.match(footer.render(200)[1], /20 in/);
  footer.dispose();
});
