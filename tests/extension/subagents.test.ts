import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPermissionModes } from '../../src/extension/permission-modes/index.ts';
import { registerTools } from '../../src/extension/register-tools.ts';
import { discoverAgents } from '../../src/extension/subagents/profiles.ts';
import { createDelegationRequests, type DelegationRequests } from '../../src/extension/subagents/request.ts';
import { registerSystemInstruction } from '../../src/extension/system-instruction.ts';

const source = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
const primary = { provider: 'mock', id: 'main', api: 'mock-chat', baseUrl: 'https://main.example', maxTokens: 2_000, contextWindow: 64_000 };
const alternate = { ...primary, provider: 'other', id: 'review', baseUrl: 'https://review.example' };
const specialist = { ...primary, id: 'specialist' };
const result = (content: string | unknown[], tokens = 80) => ({
  role: 'assistant', api: 'mock-chat', provider: 'mock', model: 'main', timestamp: Date.now(),
  usage: { input: tokens - 20, output: 20, totalTokens: tokens }, stopReason: typeof content === 'string' ? 'stop' : 'toolUse',
  content: typeof content === 'string' ? [{ type: 'text', text: content }] : content,
});
const call = (name: string, args: object, id = name) => ({ type: 'toolCall', id, name, arguments: args });
const generic = 'Use a subagent to inspect cart, checkout, orders and taxes separately.';
const named = 'Reviewer subagent se `cart.ts` check karao.';

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'bi-subagents-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const agents = path.join(cwd, '.pi', 'agents');
  const profile = async (name = 'reviewer', fields = 'tools: [read]\nmodel: inherit\n', role = 'Private role v1.') => {
    await mkdir(agents, { recursive: true });
    await writeFile(path.join(agents, `${name}.md`), `---\nname: ${name}\ndescription: Reviews for bugs.\n${fields}---\n${role}\n`);
  };
  const rules = async (value: object) => {
    await mkdir(path.dirname(agents), { recursive: true });
    await writeFile(path.join(cwd, '.pi', 'permission-modes.json'), JSON.stringify(value));
  };
  return { cwd, agents, profile, rules };
}

async function harness(t: TestContext, launch?: string) {
  const files = await fixture(t);
  const { cwd } = files;
  const hooks = new Map<string, Function[]>();
  const tools = new Map<string, any>();
  let active: string[] = [], id = 0;
  const pi = {
    on: (event: string, fn: Function) => hooks.set(event, [...hooks.get(event) ?? [], fn]),
    registerTool(tool: any) { tools.set(tool.name, tool); if (tool.defaultActive !== false) active.push(tool.name); },
    registerCommand() {}, registerFlag() {}, registerShortcut() {}, appendEntry() {},
    getFlag: (name: string) => name === 'permission-mode' ? launch : undefined,
    getActiveTools: () => active, setActiveTools: (names: string[]) => { active = names; },
    getAllTools: () => [...tools.values()].map(tool => ({ ...tool, sourceInfo: { path: source } })),
  };
  let requests: DelegationRequests | undefined;
  const permissions = createPermissionModes(pi as never, { authorizeSubagent: ctx => !!requests?.current(ctx) });
  requests = createDelegationRequests(pi as never, permissions);
  registerTools(pi as never, permissions, requests);
  registerSystemInstruction(pi as never, permissions, requests);
  const requestsMade: any[] = [], nested: any[] = [], prompts: string[] = [];
  const state = { provider: (..._args: any[]): ReturnType<typeof result> | Promise<ReturnType<typeof result>> => result('Actual child findings.'),
    available: [primary, alternate, specialist], allowDestination: false, allowTool: false, trusted: true, session: 'abc', leaf: 'leaf' };
  const controller = new AbortController();
  const ctx = {
    cwd, hasUI: true, mode: 'rpc', isIdle: () => true, isProjectTrusted: () => state.trusted, signal: controller.signal,
    sessionManager: { getSessionId: () => state.session, getLeafId: () => state.leaf, getBranch: () => [] },
    model: primary, scopedModels: [] as { model: typeof primary }[],
    get tools() { return active.filter(name => tools.get(name).exposure !== 'model-only').map(name => tools.get(name)); },
    modelRegistry: {
      getAvailable: () => state.available,
      find: (provider: string, id: string) => [primary, alternate, specialist].find(model => model.provider === provider && model.id === id),
      streamSimple: (model: any, payload: any, options: any) => {
        requestsMade.push({ model, payload: structuredClone(payload), options });
        return { result: async () => state.provider(model, payload, options) };
      },
    },
    ui: {
      notify() {},
      confirm: async (title: string, message: string) => { prompts.push(`${title}\n${message}`); return state.allowDestination; },
      select: async (title: string) => { prompts.push(title); return state.allowTool ? 'Allow once' : 'Deny'; },
    },
  };
  const emit = async (event: string, value: object = {}) => {
    let result;
    for (const hook of hooks.get(event) ?? []) result = (await hook(value, ctx)) ?? result;
    return result;
  };
  await emit('session_start', { reason: 'startup' });
  const execute = async (name: string, args: object, signal = ctx.signal, parent?: string, gate = true) => {
    const toolCallId = `${parent ? `${parent}/` : ''}call-${++id}`;
    const blocked = gate && await emit('tool_call', { toolCallId, toolName: name, input: args, parentToolCallId: parent });
    if (blocked?.block) return { isError: true, content: [{ type: 'text', text: blocked.reason }] };
    return tools.get(name).execute(toolCallId, args, signal, undefined, {
      ...ctx, executeTool: async (tool: string, input: object, options: { signal: AbortSignal }) => {
        nested.push({ tool, input });
        const result = await execute(tool, input, options.signal, toolCallId);
        return { result, isError: !!result.isError };
      },
    });
  };
  const submit = async (text: string, { source = 'interactive', prompt = text, delivered = prompt, streamingBehavior, custom = false }:
    { source?: string; prompt?: string; delivered?: string; streamingBehavior?: string; custom?: boolean } = {}) => {
    await emit('input', { source, text, streamingBehavior });
    const built = await emit('before_agent_start', { messageType: custom ? 'custom' : 'user', prompt, systemPromptOptions: {
      cwd, selectedTools: active, hiddenTools: [], toolSnippets: {}, toolGuidelines: {}, contextFiles: [], skills: [], sections: {}, appendSystemPrompt: '',
    } });
    await emit('message_start', { message: { role: custom ? 'custom' : 'user', content: [{ type: 'text', text: delivered }] } });
    return built.systemPrompt as string;
  };
  return { ...files, submit, emit, execute, controller, permissions, tools, pi, ctx, state, requestsMade, nested, prompts,
    spawn: async (task = 'Check cart.ts', agent?: string) => execute('subagent', { task, ...(agent ? { agent } : {}) }) };
}
const text = (output: any) => output.content[0].text as string;

test('only a delivered direct positive request grants subagent access', async t => {
  const h = await harness(t);
  assert.equal(h.tools.get('subagent').defaultActive, true);
  assert.equal(h.tools.get('subagent').exposure, 'model-only');
  for (const [raw, options] of [
    ['Check cart.ts.', {}], ['Subagent mat use karo.', {}], ['Do not use a subagent.', {}], ['What does “Use a subagent” mean?', {}],
    ['> Use a subagent', {}], ['    Use a subagent', {}], ['"Use a subagent"', {}], ['`Reviewer subagent se check karao`', {}], ['Use a subagent only if needed.', {}],
    ['/review', { prompt: generic }], [generic, { source: 'extension' }], [generic, { custom: true }],
    [generic, { streamingBehavior: 'steer' }], [generic, { delivered: 'Different user message.' }],
  ] as const) {
    await h.submit(raw, options);
    assert.equal((await h.spawn()).isError, true, raw);
  }
  assert.equal(h.requestsMade.length, 0);
  assert.match(await h.submit('Subagent use karo: cart check.', { source: 'rpc' }), /Delegation is authorized.*worker/);
  assert.match(text(await h.spawn()), /worker \(mock\/main\).*\nActual child findings/);
  assert.equal(h.requestsMade.length, 1);
  await h.emit('agent_before_settle'); // A /goal continuation does not inherit the request.
  assert.equal((await h.spawn()).isError, true);
  assert.equal(h.requestsMade.length, 1);
});

test('one request can start four independent children, but never two concurrently', async t => {
  const h = await harness(t);
  await h.submit(generic);
  let release!: (value: ReturnType<typeof result>) => void;
  let started!: () => void;
  const firstProviderCall = new Promise<void>(resolve => { started = resolve; });
  h.state.provider = () => new Promise(resolve => { release = resolve; started(); });
  const first = h.spawn('Cart');
  await firstProviderCall;
  assert.match(text(await h.spawn('Overlap')), /still active/);
  assert.equal(h.requestsMade.length, 1);
  release(result('Cart result'));
  assert.match(text(await first), /Cart result/);
  h.state.provider = () => result('Finished');
  for (const task of ['Checkout', 'Orders', 'Taxes']) assert.match(text(await h.spawn(task)), /Finished/);
  assert.equal(h.requestsMade.length, 4);
  assert.equal(h.prompts.length, 0);
  assert.equal(new Set(h.requestsMade.map(item => item.options.sessionId)).size, 4);
  assert.deepEqual(h.requestsMade.map(item => item.payload.messages.map((message: any) => message.content)), [['Cart'], ['Checkout'], ['Orders'], ['Taxes']]);
});

test('named profiles are snapshotted, run with their real role, and never fall back', async t => {
  const h = await harness(t);
  await h.profile();
  await h.profile('explorer', 'tools: [glob]\n', 'Explorer private role.');
  const prompt = await h.submit(named);
  assert.match(prompt, /"name":"reviewer","description":"Reviews for bugs\."/);
  assert.doesNotMatch(prompt, /Private role|Explorer private role/);
  assert.match(text(await h.spawn('Check cart', 'explorer')), /only agent reviewer/);
  await h.profile('reviewer', 'tools: []\n', 'Private role v2.');
  assert.match(text(await h.spawn()), /reviewer.*\nActual child findings/);
  assert.match(h.requestsMade[0].payload.systemPrompt, /Private role v1/);
  assert.deepEqual(h.requestsMade[0].payload.tools.map((tool: any) => tool.name), ['read']);
  await h.submit('Use the reviewer subagent to check cart.ts.');
  h.state.provider = (_model, context) => context.messages.length === 1 ? result([call('read', { path: 'cart.ts' })]) : result('No tools used.');
  assert.equal((await h.spawn()).isError, undefined);
  assert.match(h.requestsMade[1].payload.systemPrompt, /Private role v2/);
  assert.deepEqual(h.requestsMade[1].payload.tools, []);
  assert.deepEqual(h.nested, []);
  await h.submit('Delegate to missing: inspect the cart.');
  assert.match(text(await h.spawn()), /missing was not found/);
  await h.submit(named);
  await h.rules({ deny: ['read:.pi/agents/reviewer.md'] });
  assert.match(text(await h.spawn()), /access denied/);
  assert.equal(h.requestsMade.length, 3);
});

test('discovery bounds and validates files and honors directory/profile rules', async t => {
  const h = await fixture(t);
  assert.deepEqual(discoverAgents(h.cwd, 'default', {}), []);
  await h.profile('reviewer', '');
  assert.deepEqual(discoverAgents(h.cwd, 'default', {})[0]?.tools, ['read']);
  assert.deepEqual(discoverAgents(h.cwd, 'default', { ask: ['read:.pi/agents/reviewer.md'] }), []);
  assert.throws(() => discoverAgents(h.cwd, 'default', { deny: ['ls:.pi/agents'] }), /restricted/);
  await h.profile('reviewer', 'tools: [bash]\n');
  assert.throws(() => discoverAgents(h.cwd, 'default', {}), /tools must be/);
  await h.profile('reviewer', 'tools: []\nendpoint: https://example.invalid\n');
  assert.throws(() => discoverAgents(h.cwd, 'default', {}), /expected only/);
  await h.profile();
  const file = path.join(h.agents, 'reviewer.md');
  const copy = path.join(h.agents, 'duplicate.md');
  await writeFile(copy, await readFile(file));
  assert.throws(() => discoverAgents(h.cwd, 'default', {}), /duplicate agent name reviewer/);
  await rm(copy);
  await link(file, copy);
  assert.throws(() => discoverAgents(h.cwd, 'default', {}), /unlinked UTF-8/);
  await rm(copy);
  if (process.platform !== 'win32') {
    await symlink(file, copy);
    assert.throws(() => discoverAgents(h.cwd, 'default', {}), /unlinked UTF-8/);
    await rm(copy);
  }
  await h.profile('reviewer', '', 'x'.repeat(16 * 1024));
  assert.throws(() => discoverAgents(h.cwd, 'default', {}), /at most 16384 bytes/);
});

test('only Honeycomb nested read/glob can run; disallowed tools and paths never reach the child', async t => {
  const h = await harness(t);
  await writeFile(path.join(h.cwd, 'cart.ts'), 'function cart() {}\n');
  await writeFile(path.join(h.cwd, 'private.ts'), 'unshared sentinel');
  await writeFile(path.join(h.cwd, '.env'), 'protected sentinel');
  await h.rules({ deny: ['read:private.ts'] });
  await h.profile();
  await h.submit(named);
  h.state.provider = (_model, context) => context.messages.length === 1 ? result([
    call('read', { path: 'cart.ts' }), call('glob', { pattern: '*.ts' }), call('write', { path: 'cart.ts', content: 'edited' }), call('bash', { command: 'pwd' }),
  ]) : result('Done');
  assert.equal((await h.spawn()).isError, undefined);
  assert.deepEqual(h.nested.map(item => item.tool), ['read']);
  const childResults = h.requestsMade[1].payload.messages.filter((message: any) => message.role === 'toolResult');
  assert.deepEqual(childResults.map((message: any) => message.isError), [false, true, true, true]);
  assert.match(childResults[0].content[0].text, /function cart/);
  assert.equal(await readFile(path.join(h.cwd, 'cart.ts'), 'utf8'), 'function cart() {}\n');

  await h.profile('reviewer', 'tools: [glob, read]\n');
  await h.submit(named);
  h.state.provider = (_model, context) => context.messages.length === 1 ? result([
    call('glob', { pattern: '*' }), call('read', { path: '.env' }, 'protected'), call('read', { path: 'private.ts' }, 'private'), call('read', { path: '.pi/agents/reviewer.md' }, 'role'),
  ]) : result('Done');
  assert.equal((await h.spawn()).isError, undefined);
  assert.deepEqual(h.nested.map(item => item.tool), ['read', 'glob']);
  const results = h.requestsMade.at(-1).payload.messages.filter((message: any) => message.role === 'toolResult');
  assert.equal(results[0].content[0].text, 'cart.ts');
  assert.ok(results.slice(1).every((message: any) => message.isError));
  // Only a normal parent read establishes a snapshot for the existing edit/undo path.
  await h.execute('read', { path: 'cart.ts' });
  h.permissions.cycle();
  assert.equal((await h.execute('edit', { path: 'cart.ts', old_str: 'cart()', new_str: 'newCart()' })).isError, undefined);
});

test('model override, model scope, and provider refusal are enforced before calls', async t => {
  const h = await harness(t);
  await h.profile('reviewer', 'model: mock/specialist\n');
  await h.submit(named);
  assert.match(text(await h.spawn()), /mock\/specialist/);
  assert.equal(h.prompts.length, 0);
  h.ctx.scopedModels = [{ model: primary }];
  assert.match(text(await h.spawn()), /unavailable or outside/);
  h.ctx.scopedModels = [];
  h.state.available = [primary, alternate];
  assert.match(text(await h.spawn()), /unavailable or outside/);
  await h.profile('reviewer', 'model: other/review\n');
  await h.submit(named);
  assert.match(text(await h.spawn()), /consent declined/);
  assert.equal(h.requestsMade.length, 1);
  assert.match(h.prompts[0]!, /other\/review \(https:\/\/review\.example\)/);
  h.state.allowDestination = true;
  await h.submit(named);
  assert.match(text(await h.spawn()), /other\/review/);
  assert.equal(h.requestsMade.at(-1).model, alternate);
});

test('denials, inactive tools, and one-time subagent ask rules stay enforced', async t => {
  const h = await harness(t);
  const args = { task: 'Check cart' };
  await h.rules({ deny: ['subagent:*'] });
  await h.submit(generic);
  assert.match(text(await h.spawn()), /Denied/);
  await h.rules({ ask: ['subagent:*'], deny: ['read:private.ts'] });
  await h.submit(generic);
  assert.match(text(await h.spawn()), /declined/);
  assert.match(text(await h.execute('subagent', args, undefined, undefined, false)), /not approved/);
  h.state.allowTool = true;
  h.pi.setActiveTools(h.pi.getActiveTools().filter(name => name !== 'read'));
  assert.equal((await h.spawn()).isError, undefined);
  assert.deepEqual(h.requestsMade[0].payload.tools, []);
  h.permissions.enterPlan();
  assert.equal((await h.spawn()).isError, true);
  const noPrompts = await harness(t, 'dontAsk');
  await noPrompts.submit(generic);
  assert.equal((await noPrompts.spawn()).isError, true);
  assert.equal(noPrompts.requestsMade.length, 0);
});

test('shared token budget persists across multiple child spawns', async t => {
  const h = await harness(t);
  await h.submit(generic);
  h.state.provider = () => result('Done', 24_000);
  assert.equal((await h.spawn()).isError, undefined);
  assert.equal((await h.spawn()).isError, undefined);
  assert.match(text(await h.spawn()), /budget exhausted/);
  assert.match(text(await h.spawn()), /budget exhausted/);
  assert.equal(h.requestsMade.length, 2);
});

test('the request deadline and the per-child tool-round limit are independent', async t => {
  const h = await harness(t);
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  await h.submit(generic);
  h.state.provider = () => result([call('bash', { command: 'pwd' })]);
  assert.match(text(await h.spawn()), /tool limit reached/);
  assert.equal(h.requestsMade.length, 5);
  assert.deepEqual(h.nested, []);
  now += 120_001;
  assert.match(text(await h.spawn()), /budget exhausted/);
  assert.equal(h.requestsMade.length, 5);
});

test('abort and lifecycle changes discard late results and revoke the grant', async t => {
  for (const event of ['Escape', 'session_tree', 'model_select', 'session_shutdown', 'mode']) {
    const h = await harness(t);
    await h.submit(generic);
    let finish!: (value: ReturnType<typeof result>) => void;
    let ready!: () => void;
    const started = new Promise<void>(resolve => { ready = resolve; });
    h.state.provider = () => new Promise(resolve => { finish = resolve; ready(); });
    const running = h.spawn();
    await started;
    if (event === 'Escape') h.controller.abort();
    else if (event === 'mode') h.permissions.cycle();
    else await h.emit(event);
    assert.match(text(await running), /cancelled|session ended/);
    assert.equal(h.requestsMade[0].options.signal.aborted, true);
    finish(result('Late result must not leak'));
    assert.equal((await h.spawn()).isError, true);
    assert.equal(h.requestsMade.length, 1);
  }
});
