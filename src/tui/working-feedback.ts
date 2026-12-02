import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { parseColor, type Color } from '@earendil-works/pi-tui';
import { BI_CONFIG } from '../config/index.ts';
import { needsLspSetup } from '../extension/lsp-menu.ts';
import { getTavilyKey, WEB_SEARCH_FLAG, webSearchSetupTip } from '../tools/web-search.ts';
import { ASCII, fit } from './text.ts';

const WIDGET = 'bi-working-tip';
const lspTip = 'Use /lsp when idle to set up optional code navigation.';
const tips = [
  'Use /tasks when idle to see the current goal and todos.',
  'Use /diff when idle to review staged and unstaged changes.',
  'Use /permissions when idle to inspect rules and recent denials.',
];

const phrases = {
  thinking: [
    'Thoughtweaving', 'Synapsing', 'Wondercrafting', 'Mindstorming', 'Cognizing',
    'Logicweaving', 'Thoughtblooming', 'Ideascaping', 'Insightseeking', 'Sensemaking',
    'Mindmapping', 'Eurekaing', 'Introspecting', 'Thoughtspinning', 'Wondering',
  ],
  working: [
    'Materializing', 'Sparkforging', 'Tasksmithing', 'Codeweaving', 'Dreambuilding',
    'Alchemizing', 'Constructing', 'Blueprinting', 'Wonderbuilding', 'Craftworking',
    'Bitforging', 'Fabricating', 'Shapecrafting', 'Creationweaving', 'Manifesting',
  ],
  'Reading files': [
    'Pageflipping', 'Filegazing', 'Textsifting', 'Contentscanning', 'Codegazing',
    'Informationgathering', 'Unfolding pages', 'Absorbing details', 'Decoding contents', 'Peeking inside',
  ],
  'Searching project': [
    'Trailblazing', 'Pathfinding', 'Breadcrumbing', 'Codehunting', 'Filetracking',
    'Deepdiving', 'Scouting', 'Rummaging', 'Needlehunting', 'Following clues',
  ],
  'Updating files': [
    'Codesculpting', 'Fileweaving', 'Patchsmithing', 'Codeknitting', 'Textcrafting',
    'Reshaping', 'Reworking', 'Stitching changes', 'Mending code', 'Polishing details',
  ],
  'Running command': [
    'Shellshifting', 'Commandcrafting', 'Terminalizing', 'Commandweaving', 'Shellsmithing',
    'Igniting', 'Mobilizing', 'Kicking into gear', 'Turning gears', 'Powering through',
  ],
  'Working with Git': [
    'Versionweaving', 'Branchcrafting', 'Historytracing', 'Commitgazing', 'Diffsifting',
    'Branchscouting', 'Timelinetracing', 'Revisionhunting', 'Exploring revisions', 'Tracing changes',
  ],
  'Using a tool': [
    'Toolsmithing', 'Toolcrafting', 'Instrumenting', 'Mechanizing', 'Toolweaving',
    'Harnessing', 'Mobilizing resources', 'Turning knobs', 'Pulling levers', 'Wielding tools',
  ],
  'Running tools': [
    'Taskjuggling', 'Multitasking', 'Gearturning', 'Taskweaving', 'Coordinating',
    'Parallelizing', 'Workflowweaving', 'Harmonizing tasks', 'Connecting mechanisms', 'Conducting operations',
  ],
  'Writing reply': [
    'Wordsmithing', 'Storyweaving', 'Textsculpting', 'Phrasecrafting', 'Wordweaving',
    'Answercrafting', 'Articulating', 'Inkspinning', 'Shaping thoughts', 'Penning a response',
  ],
};
type Activity = keyof typeof phrases;
type BasePhase = 'working' | 'thinking';
type Indicator = BasePhase | 'waiting';
const lavender = parseColor('#B7A2ED');
const mint = parseColor('#90CEBA');
const lavenderPulse = [parseColor('#8D7CB9'), parseColor('#A290D3'), lavender, lavender, parseColor('#A290D3')];
const orbit = ASCII ? ['*|', '*/', '*-', '*\\'] : [...'⠁⠈⠐⠠⢀⡀⠄⠂'].map(dot => `✦${dot}`);
const ellipsis = ASCII ? '...' : '…';
type WorkingUI = ExtensionContext['ui'];

function paint(ui: WorkingUI, text: string, fg: Color): string {
  return process.env.NO_COLOR ? text : ui.theme?.style?.(text, { fg }) ?? text;
}

function indicator(ui: WorkingUI, phase: Indicator) {
  if (phase === 'waiting') return { frames: [ASCII ? '?' : '◇'] };
  if (phase === 'working') return { frames: orbit.map(frame => paint(ui, frame, mint)), intervalMs: 120 };
  const symbol = ASCII ? '+' : '✧';
  const frames = paint(ui, symbol, lavender) === symbol
    ? (ASCII ? ['.', '+', '+', '+', '.'] : ['✧', '✧', '✦', '✦', '✧'])
    : lavenderPulse.map(color => paint(ui, symbol, color));
  return { frames, intervalMs: 400 };
}

function toolLabel(name: string): Activity {
  if (name === 'read') return 'Reading files';
  if (['ls', 'grep', 'find', 'glob'].includes(name)) return 'Searching project';
  if (['edit', 'write', 'apply_patch', 'notebook_edit'].includes(name)) return 'Updating files';
  if (['bash', 'powershell', 'background', 'terminal', 'run_code'].includes(name)) return 'Running command';
  if (name.startsWith('git_')) return 'Working with Git';
  return 'Using a tool';
}

export function registerWorkingFeedback(pi: ExtensionAPI, options = BI_CONFIG.ui.workingTips): void {
  let run: {
    ui: WorkingUI; tools: Map<string, Activity>; phase: BasePhase | 'Writing reply';
    phrases: Map<Activity, string>; indicator?: Indicator;
    replied: boolean; shown: boolean; visible: boolean; lastLabel?: string; tips: string[];
    timer?: ReturnType<typeof setTimeout>;
  } | undefined;
  let waiting = false;
  let tipIndex = 0;
  const phraseIndex = new Map<Activity, number>();

  function phraseFor(current: NonNullable<typeof run>, activity: Activity): string {
    const previous = current.phrases.get(activity);
    if (previous !== undefined) return previous;
    const choices = phrases[activity];
    const index = phraseIndex.get(activity) ?? 0;
    const phrase = choices[index]!;
    phraseIndex.set(activity, (index + 1) % choices.length);
    current.phrases.set(activity, phrase);
    return phrase;
  }

  function hide(current: NonNullable<typeof run>) {
    if (current.timer !== undefined) clearTimeout(current.timer);
    current.timer = undefined;
    if (current.visible) current.ui.setWidget(WIDGET, undefined);
    current.visible = false;
  }

  function refresh() {
    const current = run;
    if (!current) return;
    const labels = new Set(current.tools.values());
    const activity = labels.size > 1 ? 'Running tools' : labels.values().next().value ?? current.phase;
    const phase = waiting ? 'waiting' : activity === 'thinking' ? 'thinking' : 'working';
    if (phase !== current.indicator) {
      current.ui.setWorkingIndicator?.(indicator(current.ui, phase));
      current.indicator = phase;
    }
    let styled = 'Waiting for your input' + ellipsis;
    if (!waiting) {
      // Pi wraps the loader message in its theme color; this inner color takes precedence for the phrase only.
      styled = paint(current.ui, phraseFor(current, activity) + ellipsis, phase === 'thinking' ? lavender : mint);
      const detail = activity === 'thinking' ? 'Model is reasoning' : activity === 'working' ? 'Agent is active' : activity;
      styled += `${ASCII ? ' | ' : ' · '}${detail}`;
    }
    if (styled !== current.lastLabel) {
      current.ui.setWorkingMessage(styled);
      current.lastLabel = styled;
    }
    if (waiting || current.replied) hide(current);
    else if (options.enabled && !current.shown && current.timer === undefined) {
      current.timer = setTimeout(() => {
        current.timer = undefined;
        if (run !== current || waiting || current.replied || current.shown) return;
        current.shown = current.visible = true;
        const tip = `Tip: ${current.tips[tipIndex++ % current.tips.length]}`;
        current.ui.setWidget(WIDGET, (_tui, theme) => ({
          render: width => width < 16 ? [] : [theme.fg('dim', fit(tip, width))],
          invalidate() {},
        }));
      }, options.delayMs);
      current.timer.unref();
    }
  }

  function reset() {
    const current = run;
    run = undefined;
    waiting = false;
    if (current) {
      hide(current);
      current.ui.setWorkingMessage();
      if (current.indicator) current.ui.setWorkingIndicator?.();
    }
  }

  pi.on('agent_start', (_event, ctx) => {
    if (ctx.mode !== 'tui') return;
    if (!run) {
      const current = run = {
        ui: ctx.ui, tools: new Map(), phase: 'working', phrases: new Map(),
        replied: false, shown: false, visible: false, tips: [...tips],
      };
      if (options.enabled && pi.getFlag?.(WEB_SEARCH_FLAG) === true && !getTavilyKey() &&
          pi.getAllTools?.().some(tool => tool.name === 'web_search')) current.tips.unshift(webSearchSetupTip);
      if (options.enabled && pi.getAllTools?.().some(tool => tool.name === 'lsp')) {
        // Probe in the background; starting a run must not wait on the filesystem.
        void needsLspSetup(pi, ctx.cwd).then(missing => {
          if (missing && run === current) current.tips.push(lspTip);
        });
      }
    }
    run.tools.clear();
    run.phase = 'working';
    refresh();
  });
  pi.on('turn_start', () => {
    if (!run) return;
    run.phase = 'working';
    refresh();
  });
  pi.on('message_update', event => {
    if (!run) return;
    const type = event.assistantMessageEvent.type;
    if (type === 'thinking_start') run.phase = 'thinking';
    else if (type === 'thinking_end' && run.phase === 'thinking') run.phase = 'working';
    else if (type === 'text_delta') {
      run.phase = 'Writing reply';
      run.replied = true;
    } else return;
    refresh();
  });
  pi.on('tool_execution_start', event => {
    if (!run || event.parentToolCallId) return;
    run.tools.set(event.toolCallId, toolLabel(event.toolName));
    refresh();
  });
  pi.on('tool_execution_end', event => {
    if (!run?.tools.delete(event.toolCallId)) return;
    run.phase = 'working';
    refresh();
  });
  pi.on('ui_prompt_start', () => { waiting = true; refresh(); });
  pi.on('ui_prompt_end', () => { waiting = false; refresh(); });
  pi.on('agent_settled', reset);
  pi.on('session_shutdown', reset);
}
