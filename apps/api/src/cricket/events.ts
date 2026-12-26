import type {
  BallEvent,
  ChatEvent,
  LeaderboardUpdatedEvent,
} from "@krikbuzz/shared";

type BallListener = (event: BallEvent) => void | Promise<void>;
type LeaderboardListener = (
  event: LeaderboardUpdatedEvent,
) => void | Promise<void>;
type ChatListener = (event: ChatEvent) => void | Promise<void>;
const listeners = new Set<BallListener>();
const leaderboardListeners = new Set<LeaderboardListener>();
const chatListeners = new Set<ChatListener>();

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

export function subscribeToLeaderboardUpdates(
  listener: LeaderboardListener,
): () => void {
  leaderboardListeners.add(listener);
  return () => leaderboardListeners.delete(listener);
}

export function publishLeaderboardUpdated(
  event: LeaderboardUpdatedEvent,
): void {
  for (const listener of leaderboardListeners) {
    queueMicrotask(() => {
      Promise.resolve()
        .then(() => listener(event))
        .catch(() => {
          process.stderr.write("Leaderboard event subscriber failed.\n");
        });
    });
  }
}

export function subscribeToChatMessages(listener: ChatListener): () => void {
  chatListeners.add(listener);
  return () => chatListeners.delete(listener);
}

export function publishChatMessage(event: ChatEvent): void {
  for (const listener of chatListeners) {
    queueMicrotask(() => {
      Promise.resolve()
        .then(() => listener(event))
        .catch(() => {
          process.stderr.write("Chat event subscriber failed.\n");
        });
    });
  }
}
