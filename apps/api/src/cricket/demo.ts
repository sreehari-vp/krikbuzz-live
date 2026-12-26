import { Prisma, PlayingRole } from "@prisma/client";
import { DEMO_MATCH_ID } from "@krikbuzz/shared";
import { db } from "../lib/db.js";
import { startInnings } from "./rules.js";

interface DemoPlayer {
  id: string;
  name: string;
  role: PlayingRole;
  battingSkill: number;
  bowlingSkill: number;
  aggression: number;
}
interface DemoTeam {
  id: string;
  name: string;
  shortName: string;
  brandColor: string;
  players: DemoPlayer[];
}

type PlayerRow = [string, string, PlayingRole, number, number, number];
function squad(rows: PlayerRow[]): DemoPlayer[] {
  return rows.map(
    ([id, name, role, battingSkill, bowlingSkill, aggression]) => ({
      id,
      name,
      role,
      battingSkill,
      bowlingSkill,
      aggression,
    }),
  );
}

export const demoTeams: [DemoTeam, DemoTeam] = [
  {
    id: "mumbai-mariners",
    name: "Mumbai Mariners",
    shortName: "MM",
    brandColor: "#2563EB",
    players: squad([
      ["mm-01", "Aarav Nair", PlayingRole.BATTER, 82, 0, 68],
      ["mm-02", "Kabir Sethi", PlayingRole.BATTER, 78, 0, 75],
      ["mm-03", "Vihaan Rao", PlayingRole.BATTER, 84, 0, 65],
      ["mm-04", "Ishaan Mehta", PlayingRole.BATTER, 75, 0, 72],
      ["mm-05", "Reyansh Dev", PlayingRole.KEEPER, 76, 0, 70],
      ["mm-06", "Neil Batra", PlayingRole.ALL_ROUNDER, 71, 68, 73],
      ["mm-07", "Arjun Pal", PlayingRole.ALL_ROUNDER, 67, 71, 69],
      ["mm-08", "Samar Vyas", PlayingRole.BOWLER, 45, 79, 48],
      ["mm-09", "Aditya Kale", PlayingRole.BOWLER, 39, 82, 44],
      ["mm-10", "Rohan Dutt", PlayingRole.BOWLER, 43, 75, 50],
      ["mm-11", "Yash Oberoi", PlayingRole.BOWLER, 37, 77, 46],
    ]),
  },
  {
    id: "chennai-comets",
    name: "Chennai Comets",
    shortName: "CC",
    brandColor: "#EAB308",
    players: squad([
      ["cc-01", "Kiran Menon", PlayingRole.BATTER, 81, 0, 70],
      ["cc-02", "Dev Shah", PlayingRole.BATTER, 79, 0, 76],
      ["cc-03", "Nikhil Iyer", PlayingRole.BATTER, 83, 0, 66],
      ["cc-04", "Om Prakash", PlayingRole.BATTER, 74, 0, 71],
      ["cc-05", "Ritvik Sen", PlayingRole.KEEPER, 77, 0, 68],
      ["cc-06", "Anay Bose", PlayingRole.ALL_ROUNDER, 72, 67, 74],
      ["cc-07", "Manav Krish", PlayingRole.ALL_ROUNDER, 66, 72, 67],
      ["cc-08", "Harsh Pillai", PlayingRole.BOWLER, 44, 78, 49],
      ["cc-09", "Siddharth Roy", PlayingRole.BOWLER, 40, 81, 45],
      ["cc-10", "Pranav Das", PlayingRole.BOWLER, 42, 76, 51],
      ["cc-11", "Tejas Nanda", PlayingRole.BOWLER, 36, 79, 43],
    ]),
  },
];

export function teamById(id: string): DemoTeam {
  const team = demoTeams.find((item) => item.id === id);
  if (!team) throw new Error(`Unknown demo team ${id}`);
  return team;
}

export async function createDemoInnings(
  tx: Prisma.TransactionClient,
  cycleId: string,
  number: 1 | 2,
  battingTeamId: string,
  bowlingTeamId: string,
  target: number | null,
) {
  const batting = teamById(battingTeamId).players;
  const bowling = teamById(bowlingTeamId).players.filter(
    (player) => player.bowlingSkill > 0,
  );
  const initial = startInnings(
    number,
    batting.map((player) => player.id),
    bowling.map((player) => player.id),
    target,
  );
  return tx.innings.create({
    data: {
      cycleId,
      number,
      battingTeamId,
      bowlingTeamId,
      target,
      strikerId: initial.strikerId,
      nonStrikerId: initial.nonStrikerId,
      bowlerId: initial.bowlerId,
      battingStats: {
        create: batting.map((player) => ({ playerId: player.id })),
      },
      bowlingStats: {
        create: bowling.map((player) => ({ playerId: player.id })),
      },
    },
  });
}

export async function createDemoCycle(
  tx: Prisma.TransactionClient,
  matchId: string,
  number: number,
  homeTeamId: string,
  awayTeamId: string,
) {
  const battingFirstTeamId = number % 2 === 1 ? homeTeamId : awayTeamId;
  const cycle = await tx.matchCycle.create({
    data: {
      matchId,
      number,
      tossWinnerTeamId: battingFirstTeamId,
      battingFirstTeamId,
    },
  });
  await createDemoInnings(
    tx,
    cycle.id,
    1,
    battingFirstTeamId,
    battingFirstTeamId === homeTeamId ? awayTeamId : homeTeamId,
    null,
  );
  return cycle;
}

export async function ensureDemoMatch(): Promise<void> {
  for (const team of demoTeams) {
    await db.team.upsert({
      where: { id: team.id },
      create: {
        id: team.id,
        name: team.name,
        shortName: team.shortName,
        brandColor: team.brandColor,
      },
      update: {},
    });
    for (const [index, player] of team.players.entries()) {
      await db.player.upsert({
        where: { id: player.id },
        create: { ...player, teamId: team.id, battingOrder: index + 1 },
        update: {},
      });
    }
  }
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('krikbuzz-live'), hashtext(${DEMO_MATCH_ID}))::text`;
    const existing = await tx.match.findUnique({
      where: { id: DEMO_MATCH_ID },
    });
    if (existing) return;
    await tx.match.create({
      data: {
        id: DEMO_MATCH_ID,
        homeTeamId: demoTeams[0].id,
        awayTeamId: demoTeams[1].id,
        venue: "Marina Oval",
        format: "T20",
      },
    });
    await createDemoCycle(
      tx,
      DEMO_MATCH_ID,
      1,
      demoTeams[0].id,
      demoTeams[1].id,
    );
  });
}
