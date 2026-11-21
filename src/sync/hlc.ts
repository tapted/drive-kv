/**
 * Hybrid Logical Clock (HLC) implementation formatted as:
 *   `<15-digit-zero-padded-wallMs>-<4-digit-hex-counter>-<deviceId>`
 *
 * Because the timestamp and logical counter are fixed-width, standard ASCII
 * string comparison (`a > b`) is strictly monotonic and provides deterministic
 * total ordering across devices even when wall clocks experience minor skew.
 */
export interface ParsedHlc {
  wallMs: number;
  counter: number;
  deviceId: string;
}

const HLC_REGEX = /^(\d{15})-([0-9a-f]{4})-(.+)$/;

export function formatHlc(wallMs: number, counter: number, deviceId: string): string {
  const clampedMs = Math.max(0, Math.floor(wallMs));
  const clampedCounter = Math.max(0, Math.min(0xffff, Math.floor(counter)));
  const msPart = String(clampedMs).padStart(15, '0');
  const counterPart = clampedCounter.toString(16).padStart(4, '0');
  return `${msPart}-${counterPart}-${deviceId}`;
}

export function parseHlc(hlc: string): ParsedHlc {
  const match = HLC_REGEX.exec(hlc);
  if (!match) {
    throw new Error(`Malformed HLC timestamp: "${hlc}"`);
  }
  return {
    wallMs: Number(match[1]),
    counter: parseInt(match[2]!, 16),
    deviceId: match[3]!,
  };
}

export function compareHlc(a: string, b: string): number {
  if (a === b) return 0;
  return a > b ? 1 : -1;
}

export function isHlcOlderThanDays(
  hlc: string,
  retentionDays: number,
  nowMs: number = Date.now(),
): boolean {
  const { wallMs } = parseHlc(hlc);
  const maxAgeMs = retentionDays * 24 * 60 * 60 * 1000;
  return nowMs - wallMs > maxAgeMs;
}

export class HybridLogicalClock {
  private lastWallMs = 0;
  private counter = 0;

  constructor(
    public readonly deviceId: string,
    initialHlc?: string,
  ) {
    if (initialHlc) {
      const parsed = parseHlc(initialHlc);
      this.lastWallMs = parsed.wallMs;
      this.counter = parsed.counter;
    }
  }

  /**
   * Generates a strictly greater HLC timestamp for a local write event.
   */
  now(physicalMs: number = Date.now()): string {
    if (physicalMs > this.lastWallMs) {
      this.lastWallMs = physicalMs;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return formatHlc(this.lastWallMs, this.counter, this.deviceId);
  }

  /**
   * Advances the local clock past an incoming remote HLC timestamp so future
   * local writes are guaranteed to causally follow the observed remote state.
   */
  receive(remoteHlc: string, physicalMs: number = Date.now()): string {
    const remote = parseHlc(remoteHlc);
    const maxWall = Math.max(physicalMs, this.lastWallMs, remote.wallMs);

    if (maxWall === this.lastWallMs && maxWall === remote.wallMs) {
      this.counter = Math.max(this.counter, remote.counter) + 1;
    } else if (maxWall === this.lastWallMs) {
      this.counter += 1;
    } else if (maxWall === remote.wallMs) {
      this.counter = remote.counter + 1;
    } else {
      this.counter = 0;
    }

    this.lastWallMs = maxWall;
    return formatHlc(this.lastWallMs, this.counter, this.deviceId);
  }

  peek(): string {
    return formatHlc(this.lastWallMs, this.counter, this.deviceId);
  }
}
