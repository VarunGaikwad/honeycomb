import {
  visibleWidth,
  type Component,
} from '@earendil-works/pi-tui';
import { mascotFrames } from './mascot.ts';

export class MascotComponent implements Component {
  private frameIndex = 0;

  constructor(private frames: string[][] = mascotFrames) {}

  setFrame(index: number): void {
    this.frameIndex = index % this.frames.length;
  }

  render(width: number): string[] {
    const frame = this.frames[this.frameIndex] ?? [];

    return frame.map(line => {
      const lineWidth = visibleWidth(line);

      if (lineWidth > width) {
        return line.slice(0, width);
      }

      const left = Math.floor((width - lineWidth) / 2);

      return ' '.repeat(left) + line;
    });
  }

  invalidate(): void {
    // No cached output.
  }
}