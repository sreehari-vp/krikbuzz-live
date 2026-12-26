import { DEMO_MATCH_ID } from "@krikbuzz/shared";
import { ensureDemoMatch } from "./demo.js";
import { simulateOne } from "./service.js";

interface SchedulerOptions {
  intervalMs: number;
  ensure?: () => Promise<void>;
  simulate?: () => Promise<unknown>;
  reportError?: (name: string, failures: number) => void;
}

export class DemoScheduler {
  private running = false;
  private ready = false;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active: Promise<void> | null = null;
  private readonly ensure: () => Promise<void>;
  private readonly simulate: () => Promise<unknown>;
  private readonly reportError: (name: string, failures: number) => void;

  constructor(private readonly options: SchedulerOptions) {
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

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.active;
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
      if (!this.ready) {
        await this.ensure();
        this.ready = true;
      }
      if (this.running) await this.simulate();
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
            ? this.options.intervalMs
            : Math.min(
                30_000,
                this.options.intervalMs * 2 ** Math.min(this.failures, 4),
              );
        this.schedule(delay);
      }
    }
  }
}
