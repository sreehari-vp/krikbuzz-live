export type MatchStatus = "Live" | "Completed" | "Upcoming";
export interface Side {
  name: string;
  abbr: string;
  color: string;
  score?: string;
  overs?: string;
}
export interface Fixture {
  id: string;
  status: MatchStatus;
  ground: string;
  format: string;
  teams: [Side, Side];
  summary: string;
}
export const demo: Fixture = {
  id: "demo",
  status: "Live",
  ground: "Marina Oval",
  format: "T20",
  teams: [
    {
      name: "Mumbai Mariners",
      abbr: "MM",
      color: "blue",
      score: "184/6",
      overs: "20",
    },
    {
      name: "Chennai Comets",
      abbr: "CC",
      color: "gold",
      score: "121/3",
      overs: "14.2",
    },
  ],
  summary: "Comets need 64 runs from 34 balls",
};
export const fixtures: Fixture[] = [
  demo,
  {
    id: "river-cup",
    status: "Completed",
    format: "T20",
    ground: "Riverbank Ground",
    teams: [
      {
        name: "Delhi Falcons",
        abbr: "DF",
        color: "red",
        score: "156/8",
        overs: "20",
      },
      {
        name: "Kolkata Kings",
        abbr: "KK",
        color: "violet",
        score: "159/4",
        overs: "18.5",
      },
    ],
    summary: "Kings won by 6 wickets",
  },
  {
    id: "coastal-cup",
    status: "Upcoming",
    format: "ODI",
    ground: "Coastal Oval",
    teams: [
      { name: "Kochi Tides", abbr: "KT", color: "teal" },
      { name: "Pune Panthers", abbr: "PP", color: "pink" },
    ],
    summary: "Awaiting the toss",
  },
  {
    id: "hill-cup",
    status: "Upcoming",
    format: "T20",
    ground: "Hill Park",
    teams: [
      { name: "Bengaluru Blazers", abbr: "BB", color: "red" },
      { name: "Jaipur Royals", abbr: "JR", color: "violet" },
    ],
    summary: "First innings to follow",
  },
];
