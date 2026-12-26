import type { BallEvent } from "@krikbuzz/shared";

type BallListener = (event: BallEvent) => void | Promise<void>;
const listeners = new Set<BallListener>();

export function subscribeToBalls(listener: BallListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function publishCommittedBall(event: BallEvent): void {
  for (const listener of listeners) {
    queueMicrotask(() => {
      Promise.resolve()
        .then(() => listener(event))
        .catch(() => {
          // A future subscriber failure must not roll back or block committed cricket state.
          process.stderr.write("Cricket event subscriber failed.\n");
        });
    });
  }
}
