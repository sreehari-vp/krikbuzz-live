import type {
  BallEvent,
  MatchDetail,
  MatchSummary,
  MatchTeam,
  ScoreSnapshot,
} from "@krikbuzz/shared";

export function teamScore(
  match: MatchSummary,
  team: MatchTeam,
): ScoreSnapshot | null {
  return (
    match.inningsScores.find((inning) => inning.battingTeamId === team.id)
      ?.score ?? null
  );
}

export function matchSituation(match: MatchSummary): string {
  if (match.result) return match.result;
  if (match.target !== null) {
    if (match.runsRemaining === 0)
      return `${match.homeTeam.id === match.battingTeamId ? match.homeTeam.name : match.awayTeam.name} reached the target`;
    return `${match.runsRemaining} runs needed from ${match.legalBallsRemaining} balls`;
  }
  return `Innings ${match.innings} · ${match.score.overs} overs`;
}

export function ballLabel(ball: BallEvent): string {
  if (ball.wicket) return "W";
  if (ball.extraType === "wide")
    return ball.runs === 1 ? "WD" : `${ball.runs}WD`;
  if (ball.extraType === "no_ball")
    return ball.runs === 1 ? "NB" : `${ball.runs}NB`;
  return String(ball.runs);
}

export function ballDescription(ball: BallEvent, match?: MatchDetail): string {
  const delivery = `${ball.over}.${ball.ball}`;
  const innings =
    match?.cycle === ball.cycle
      ? match.inningsDetails.find((entry) => entry.number === ball.innings)
      : null;
  const batter = innings?.batting.find(
    (entry) => entry.playerId === ball.batterId,
  )?.name;
  const bowler = innings?.bowling.find(
    (entry) => entry.playerId === ball.bowlerId,
  )?.name;
  const names = batter && bowler ? `${batter} facing ${bowler}. ` : "";
  const result = `${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`;
  if (ball.wicket)
    return `${delivery} · ${names}Wicket${ball.dismissal ? ` (${ball.dismissal.replace("_", " ")})` : ""}. ${result}`;
  if (ball.extraType === "wide")
    return `${delivery} · ${names}Wide, ${ball.runs} run${ball.runs === 1 ? "" : "s"}. ${result}`;
  if (ball.extraType === "no_ball")
    return `${delivery} · ${names}No ball, ${ball.runs} run${ball.runs === 1 ? "" : "s"}. ${result}`;
  return `${delivery} · ${names}${ball.runs} run${ball.runs === 1 ? "" : "s"}. ${result}`;
}
