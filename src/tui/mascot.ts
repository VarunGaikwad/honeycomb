import { ASCII } from './text.ts';

// Cute front-facing bee. '.' = transparent (spaces get collapsed by paste/formatters).
// A antenna, B outline/stripes, Y body, E eye, W eye shine, M mouth,
// C wing fill, c wing edge, S stinger.
const pixels = [
  '.....A....A.....',
  '......A..A......',
  '.ccc.BBBBBB.ccc.',
  'cCCCBYYYYYYBCCCc',
  'cCCBYWEYYWEYBCCc',
  'cCCBYEEYYEEYBCCc',
  '.ccBYYYMMYYYBcc.',
  '..BYYYYYYYYYYB..',
  '..BBBBBBBBBBBB..',
  '..BYYYYYYYYYYB..',
  '..BBBBBBBBBBBB..',
  '...BBYYYYYYBB...',
  '....BBBBBBBB....',
  '.....BBBBBB.....',
  '......SSSS......',
  '.......SS.......',
];

const W = 16;
if (pixels.some((r) => r.length !== W)) throw new Error(`bee grid: row width != ${W}`);
if (pixels.length % 2) throw new Error('bee grid: row count must be even');

const colors: Record<string, string> = {
  A: '92;52;8',     // Antennae
  B: '92;52;8',     // Outline + stripes
  Y: '246;185;26',  // Body
  E: '40;22;2',     // Eyes
  W: '255;255;255', // Eye shine
  M: '65;36;2',     // Mouth
  C: '230;241;251', // Wing fill
  c: '133;183;235', // Wing edge
  S: '60;34;6',     // Stinger
};

function renderPixels(grid: string[]): string[] {
  const lines: string[] = [];
  for (let y = 0; y < grid.length; y += 2) {
    let line = '';
    for (let x = 0; x < W; x++) {
      const top = colors[grid[y]![x]!];
      const bottom = colors[grid[y + 1]?.[x] ?? '.'];
      if (!top && !bottom) line += ' ';
      else if (top && bottom) line += `\x1b[38;2;${top};48;2;${bottom}m▀\x1b[0m`;
      else if (top) line += `\x1b[38;2;${top}m▀\x1b[0m`;
      else line += `\x1b[38;2;${bottom}m▄\x1b[0m`;
    }
    lines.push(line);
  }
  return lines;
}

// Flap: move only wing pixels (C/c) up one row.
const isWing = (p?: string) => p === 'C' || p === 'c';
const wingsUp = (p: string[]) =>
  p.map((line, row) =>
    Array.from(line, (ch, col) => {
      const below = p[row + 1]?.[col];
      if (isWing(below)) return below!;
      return isWing(ch) ? '.' : ch;
    }).join(''),
  );

// Blink: eyes become a closed line.
const blink = (p: string[]) =>
  p.map((line, row) =>
    row === 4 ? line.replace(/[WE]/g, 'Y') : row === 5 ? line.replace(/E/g, 'M') : line,
  );

// Antenna twitch: antennae straighten up.
const twitch = (p: string[]) => ['......A..A......', '......A..A......', ...p.slice(2)];

const blank = '.'.repeat(W);
// Hover: top padding 0–2 inside an 18-row canvas.
const at = (p: string[], top: number) =>
  renderPixels([...Array(top).fill(blank), ...p, ...Array(2 - top).fill(blank)]);

const up = wingsUp(pixels);

const resting = ASCII
  ? [
      '    \\  /    ',
      '  _(o  o)_  ',
      ' (_| \\/ |_) ',
      '   |====|   ',
      '   |====|   ',
      '    \\__/    ',
      '     \\/     ',
    ]
  : at(pixels, 2);

export const MASCOT_FACE = '<(o.o)>';
export const mascotFrames = ASCII
  ? [resting]
  : [
      resting,
      at(up, 2),
      at(pixels, 1),
      at(up, 1),
      at(pixels, 0),
      at(twitch(up), 0),
      at(blink(pixels), 1),
      at(up, 1),
    ];
