import { afterEach, describe, expect, it, vi } from "vitest";
import { DemoScheduler } from "../src/cricket/scheduler.js";

afterEach(() => vi.useRealTimers());

describe("demo scheduler", () => {
  it("starts once, avoids overlapping ticks and stops cleanly", async () => {
    vi.useFakeTimers();
    const ensure = vi.fn(async () => undefined);
    let active = false;
    let overlapping = false;
    const simulate = vi.fn(async () => {
      if (active) overlapping = true;
      active = true;
      await new Promise((resolve) => setTimeout(resolve, 10));
      active = false;
    });
    const scheduler = new DemoScheduler({ intervalMs: 50, ensure, simulate });
    scheduler.start();
    scheduler.start();
    await vi.advanceTimersByTimeAsync(150);
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(simulate.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(overlapping).toBe(false);
    const count = simulate.mock.calls.length;
    await scheduler.stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(simulate).toHaveBeenCalledTimes(count);
  });

  it("backs off after a failure and resumes without an unhandled rejection", async () => {
    vi.useFakeTimers();
    const reportError = vi.fn();
    const simulate = vi
      .fn()
      .mockRejectedValueOnce(new Error("temporary database failure"))
      .mockResolvedValue(undefined);
    const scheduler = new DemoScheduler({
      intervalMs: 50,
      ensure: async () => undefined,
      simulate,
      reportError,
    });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(simulate).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith("Error", 1);
    await vi.advanceTimersByTimeAsync(99);
    expect(simulate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(simulate).toHaveBeenCalledTimes(2);
    await scheduler.stop();
  });
});
