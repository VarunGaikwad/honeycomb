import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

const PREFIX = 'council/';
const DEFAULT_AGENTS = ['architect', 'critic', 'pragmatist', 'security', 'ux'];
const OPTIONAL_AGENTS = ['performance', 'qa', 'jester'];
const KNOWN_AGENTS = new Set([...DEFAULT_AGENTS, ...OPTIONAL_AGENTS]);

const USAGE = `Usage: /council [--with ${OPTIONAL_AGENTS.join(',')}] [--only a,b] <task>`;

type Parsed = { extras: string[]; only: string[] | null; task: string };

const splitList = (s: string) =>
  s
    .split(',')
    .map((x) =>
      x
        .trim()
        .toLowerCase()
        .replace(/^council\//, ''),
    )
    .filter(Boolean);

function parseArgs(raw: string): Parsed | null {
  let rest = raw.trim();
  const extras: string[] = [];
  let only: string[] | null = null;

  const flag = /^--(with|only)(?:=|\s+)(\S+)\s*/;
  let m: RegExpMatchArray | null;
  while ((m = rest.match(flag))) {
    if (m[1] === 'with') extras.push(...splitList(m[2]));
    else only = splitList(m[2]);
    rest = rest.slice(m[0].length);
  }

  // Leftover flag at start = typo / missing value
  if (/^--\w/.test(rest)) return null;
  // Flag placed after the task text — reject instead of silently swallowing it
  if (/\s--(with|only)\b/.test(rest)) return null;

  return { extras, only, task: rest.trim() };
}

const escapeTask = (t: string) => t.replace(/<\/?task>/gi, (s) => s.replace('<', '&lt;'));

const buildCouncilPrompt = (agents: string[], task: string) =>
  `
Run a council using the subagent tool.

Make one subagent call per agent: ${agents.join(', ')}. Issue all calls together in one assistant message so they run concurrently; at most four child processes run at once.
- Set the agent to the exact agent name.
- Build ONE shared context block (relevant file paths, constraints, earlier decisions from this conversation) and give every agent the identical task + identical context block.
- The context block must contain facts only. Do NOT include your own proposed solution, preference, or analysis — that would anchor the council.
- Don't add role instructions; each agent uses its bundled profile. Don't show one agent's output to another.
- If an agent fails or times out, include its error in the report and carry on with the successful reports. Never invent a position, confidence, or findings for a failed agent. If every agent fails, report the failures and stop without a council recommendation.

Then write one council report:
1. **Positions** — table of every requested agent: agent | Position | Confidence. Take these from successful reports; for a failed agent use Failed and —.
2. **Agreement** — points raised independently by 2+ successful agents.
3. **Disagreement** — attribute each view; keep the dissent, don't average it away.
4. **Key risks** — every [high] finding, with agent, evidence (path:line), and its [verified]/[assumed] tag.
5. **Recommendation** — weigh by evidence, not vote count: a [verified] high finding outweighs several unsupported "Support" positions. If you overrule a [high] finding, say why explicitly.
6. **Open questions** — the "what would change my position" items that remain unanswered.

<task>
${escapeTask(task)}
</task>`.trim();

export function registerCouncilCommand(pi: ExtensionAPI) {
  pi.registerCommand('council', {
    description:
      'Run the independent council agents on a task (--with qa,performance | --only security,critic)',
    handler: async (args, ctx) => {
      const parsed = parseArgs(args);
      if (!parsed || !parsed.task) {
        ctx.ui.notify(USAGE, 'warning');
        return;
      }

      const requested = [...parsed.extras, ...(parsed.only ?? [])];
      const unknown = requested.filter((n) => !KNOWN_AGENTS.has(n));
      if (unknown.length > 0) {
        ctx.ui.notify(
          `Unknown agent(s): ${unknown.join(', ')}. Known: ${[...KNOWN_AGENTS].join(', ')}.`,
          'warning',
        );
        return;
      }
      if (parsed.only && parsed.only.length === 0) {
        ctx.ui.notify(USAGE, 'warning');
        return;
      }

      if (!ctx.isIdle()) {
        ctx.ui.notify(
          'Agent is busy — wait for the current run to finish, then try /council again.',
          'warning',
        );
        return;
      }

      const base = parsed.only ?? DEFAULT_AGENTS;
      const names = [...new Set([...base, ...parsed.extras])];
      const agents = names.map((n) => `${PREFIX}${n}`);

      ctx.ui.notify(`Council: ${names.join(', ')}`, 'info');
      pi.sendUserMessage(buildCouncilPrompt(agents, parsed.task));
    },
  });
}
