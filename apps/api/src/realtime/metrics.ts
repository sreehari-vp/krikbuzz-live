export interface RealtimeMetrics {
  active: number;
  byMatch: Record<string, number>;
  accepted: number;
  invalid: number;
  disconnected: number;
  replaySent: number;
  liveSent: number;
  replayDurationMsTotal: number;
  sendFailures: number;
  slowClients: number;
  gapRecoveries: number;
  broadcastEnqueueMsTotal: number;
}

export function createMetrics(): RealtimeMetrics {
  return {
    active: 0,
    byMatch: {},
    accepted: 0,
    invalid: 0,
    disconnected: 0,
    replaySent: 0,
    liveSent: 0,
    replayDurationMsTotal: 0,
    sendFailures: 0,
    slowClients: 0,
    gapRecoveries: 0,
    broadcastEnqueueMsTotal: 0,
  };
}
