import { DEMO_MATCH_ID } from "@krikbuzz/shared";
import { ensureDemoMatch } from "./demo.js";
import { LocalLeaderLock, type LeaderLock } from "./leaderLock.js";
import { simulateOne } from "./service.js";

interface SchedulerOptions {
  intervalMs: number;
  lock?: LeaderLock;
  renewMs?: number;
  ensure?: () => Promise<void>;
  simulate?: () => Promise<unknown>;
  reportError?: (name: string, failures: number) => void;
}

export class DemoScheduler {
  private running = false;
  private ready = false;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private renewTimer: ReturnType<typeof setInterval> | null = null;
  private active: Promise<void> | null = null;
  private readonly lock: LeaderLock;
  private readonly renewMs: number;
  private readonly ensure: () => Promise<void>;
  private readonly simulate: () => Promise<unknown>;
  private readonly reportError: (name: string, failures: number) => void;

  constructor(private readonly options: SchedulerOptions) {
    this.lock = options.lock ?? new LocalLeaderLock();
    this.renewMs = options.renewMs ?? 2_000;
    this.ensure = options.ensure ?? ensureDemoMatch;
    this.simulate = options.simulate ?? (() => simulateOne(DEMO_MATCH_ID));
    this.reportError =
      options.reportError ??
      ((name, failures) => {
        process.stderr.write(
          `Demo simulation error (${name}, consecutive failures: ${failures}).\n`,
        );
      });
  }

  get isLeader(): boolean {
    return this.lock.isLeader;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.renewTimer = setInterval(() => {
      if (this.running && this.lock.isLeader) {
        void this.lock.renew();
      }
    }, this.renewMs);
    this.renewTimer.unref?.();
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.renewTimer) clearInterval(this.renewTimer);
    this.renewTimer = null;
    await this.active;
    await this.lock.release();
  }

  private schedule(delay: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.active = this.tick();
    }, delay);
  }

  private async tick(): Promise<void> {
    try {
      // Distributed mode: confirm or acquire leader lease before touching DB simulation.
      const held = this.lock.isLeader
        ? await this.lock.renew()
        : await this.lock.tryAcquire();
      if (!held) {
        this.failures = 0;
        return;
      }

      if (!this.ready) {
        await this.ensure();
        this.ready = true;
      }
      if (this.running && this.lock.isLeader) await this.simulate();
      this.failures = 0;
    } catch (cause) {
      this.failures += 1;
      if (this.failures === 1 || this.failures % 10 === 0)
        this.reportError(
          cause instanceof Error ? cause.name : "UnknownError",
          this.failures,
        );
    } finally {
      this.active = null;
      if (this.running) {
        const delay =
          this.failures === 0
            ? this.lock.isLeader
              ? this.options.intervalMs
              : Math.min(1_000, this.options.intervalMs)
            : Math.min(
                30_000,
                this.options.intervalMs * 2 ** Math.min(this.failures, 4),
              );
        this.schedule(delay);
      }
    }
  }
}
