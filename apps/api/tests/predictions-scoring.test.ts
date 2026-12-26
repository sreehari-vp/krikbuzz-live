import { describe, expect, it } from "vitest";
import { PREDICTION_BUCKETS, displayOverNumber } from "@krikbuzz/shared";
import { bucketForRuns, scorePrediction } from "../src/predictions/scoring.js";

describe("prediction scoring rules", () => {
  it("maps run totals across all bucket boundaries", () => {
    expect(bucketForRuns(0)).toBe("0-5");
    expect(bucketForRuns(5)).toBe("0-5");
    expect(bucketForRuns(6)).toBe("6-10");
    expect(bucketForRuns(10)).toBe("6-10");
    expect(bucketForRuns(11)).toBe("11+");
    expect(bucketForRuns(36)).toBe("11+");
    expect(() => bucketForRuns(-1)).toThrow();
    expect(() => bucketForRuns(5.5)).toThrow();
  });

  it("scores all nine prediction-versus-result bucket combinations", () => {
    const expected: Record<string, number> = {
      "0-5:0-5": 10,
      "0-5:6-10": 3,
      "0-5:11+": 0,
      "6-10:0-5": 3,
      "6-10:6-10": 10,
      "6-10:11+": 3,
      "11+:0-5": 0,
      "11+:6-10": 3,
      "11+:11+": 10,
    };
    for (const predicted of PREDICTION_BUCKETS) {
      for (const actual of PREDICTION_BUCKETS) {
        expect(scorePrediction(predicted, actual)).toBe(
          expected[`${predicted}:${actual}`],
        );
      }
    }
  });

  it("converts zero-based backend over index to fan-facing display over", () => {
    expect(displayOverNumber(0)).toBe(1);
    expect(displayOverNumber(19)).toBe(20);
  });
});
