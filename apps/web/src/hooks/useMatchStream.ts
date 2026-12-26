import type { BallEvent } from "@krikbuzz/shared";
import { useEffect, useState } from "react";
import { MatchStream, type StreamState } from "../lib/matchStream";

/** Transport only. Phase 5 will apply events to the visible scorecard. */
export function useMatchStream(
  matchId: string,
  initialSequence: number,
  onBall?: (ball: BallEvent) => void,
): StreamState {
  const [state, setState] = useState<StreamState>({
    status: "disconnected",
    latestSeq: initialSequence,
    latestBall: null,
    reconnects: 0,
    error: null,
  });
  useEffect(() => {
    const stream = new MatchStream(matchId, initialSequence, setState, onBall);
    stream.start();
    return () => stream.stop();
    // The callback belongs to the selected subscription; callers should memoize it.
  }, [matchId, initialSequence, onBall]);
  return state;
}
