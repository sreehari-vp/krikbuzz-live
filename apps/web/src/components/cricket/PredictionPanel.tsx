import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Lock,
  Target,
  XCircle,
} from "lucide-react";
import {
  PREDICTION_BUCKETS,
  type PredictionBucket,
  type PredictionEligibility,
  type PredictionRecord,
} from "@krikbuzz/shared";
import { useAuth } from "../../features/auth/useAuth";
import { Button, ErrorState, LoadingState } from "../ui";

function predictionStatusBadge(prediction: PredictionRecord) {
  if (prediction.status === "settled") {
    const tone =
      prediction.points === 10
        ? "exact"
        : prediction.points === 3
          ? "adjacent"
          : "miss";
    return (
      <span className={`pred-status pred-${tone}`}>
        <CheckCircle2 size={13} aria-hidden="true" />
        Settled · +{prediction.points ?? 0} pts
      </span>
    );
  }
  if (prediction.status === "void") {
    return (
      <span className="pred-status pred-void">
        <XCircle size={13} aria-hidden="true" />
        Void · 0 pts
      </span>
    );
  }
  if (prediction.locked) {
    return (
      <span className="pred-status pred-locked">
        <Lock size={13} aria-hidden="true" />
        Locked · awaiting over end
      </span>
    );
  }
  return (
    <span className="pred-status pred-pending">
      <Clock size={13} aria-hidden="true" />
      Confirmed · pending
    </span>
  );
}

function closedReasonLabel(eligibility: PredictionEligibility): string {
  switch (eligibility.reason) {
    case "match_completed":
      return "This match cycle is complete. Waiting for the next cycle.";
    case "innings_completed":
      return "This innings has ended. Waiting for the next innings.";
    case "no_eligible_over":
      return "Final over is already underway. Next predictions open in the next innings.";
    case "over_locked":
      return "This over is locked because its first delivery has been bowled.";
    default:
      return "Predictions are currently closed.";
  }
}

export function PredictionStatusChip({
  prediction,
}: {
  prediction: PredictionRecord;
}) {
  return predictionStatusBadge(prediction);
}

export function PredictionPanel({
  eligibility,
  loading,
  error,
  submitting,
  submitError,
  submitNotice,
  onSubmit,
  onRetry,
  latestSettled,
  compact = false,
}: {
  eligibility: PredictionEligibility | null;
  loading: boolean;
  error: string | null;
  submitting: boolean;
  submitError: string | null;
  submitNotice: string | null;
  onSubmit: (bucket: PredictionBucket) => Promise<boolean>;
  onRetry: () => void;
  latestSettled?: PredictionRecord | null;
  compact?: boolean;
}) {
  const { user, checking } = useAuth();
  const [selected, setSelected] = useState<PredictionBucket | null>(null);
  const existing = eligibility?.existingPrediction ?? null;
  const isAdmin = user?.role === "admin";
  const canPick = Boolean(
    user && !isAdmin && eligibility?.eligible && eligibility.over !== null,
  );

  async function handleSubmit() {
    if (!selected || !canPick) return;
    const ok = await onSubmit(selected);
    if (ok) setSelected(null);
  }

  return (
    <section
      className="panel side-card prediction-card"
      aria-label="Over predictions"
    >
      <h2>
        <Target aria-hidden="true" /> Predict the next over
      </h2>
      {loading && !eligibility ? (
        <LoadingState label="Checking prediction window" />
      ) : error && !eligibility ? (
        <ErrorState message={error} retry={onRetry} />
      ) : !eligibility ? (
        <p>Select a live match to predict the next over.</p>
      ) : (
        <>
          <p className="pred-target">
            {eligibility.displayOver !== null ? (
              <>
                <strong>
                  Innings {eligibility.innings} · Over {eligibility.displayOver}
                </strong>
                <span> · Cycle {eligibility.cycle}</span>
              </>
            ) : (
              <span>
                Innings {eligibility.innings} · Cycle {eligibility.cycle}
              </span>
            )}
          </p>

          <div
            className="buckets"
            role="group"
            aria-label={
              eligibility.displayOver !== null
                ? `Run prediction buckets for Over ${eligibility.displayOver}`
                : "Run prediction buckets"
            }
          >
            {PREDICTION_BUCKETS.map((bucket) => {
              const isConfirmed = existing?.bucket === bucket;
              const isSelected = !existing && selected === bucket;
              return (
                <button
                  key={bucket}
                  type="button"
                  className={`bucket-btn${isSelected ? " selected" : ""}${isConfirmed ? " confirmed" : ""}`}
                  aria-pressed={isConfirmed || isSelected}
                  disabled={!canPick || submitting}
                  onClick={() => setSelected(bucket)}
                >
                  {bucket}
                </button>
              );
            })}
          </div>
          <small className="pred-legend">
            Exact: 10 pts · Adjacent: 3 pts · Other: 0 pts (includes extras)
          </small>

          {existing ? (
            <div className="pred-feedback" role="status" aria-live="polite">
              {predictionStatusBadge(existing)}
              <small>
                Your pick: <strong>{existing.bucket} runs</strong>
                {existing.actualRuns !== null && existing.actualBucket !== null
                  ? ` · Actual: ${existing.actualRuns} runs (${existing.actualBucket})`
                  : ""}
              </small>
            </div>
          ) : !checking && !user ? (
            <div className="pred-auth-note">
              <Link className="button button-secondary pred-cta" to="/login">
                Log in to predict
              </Link>
            </div>
          ) : isAdmin ? (
            <p className="pred-note">
              Admin accounts cannot submit fan predictions.
            </p>
          ) : eligibility.eligible ? (
            <Button
              type="button"
              className="pred-cta"
              disabled={!selected || submitting}
              loading={submitting}
              onClick={() => void handleSubmit()}
            >
              {submitting
                ? "Submitting…"
                : selected
                  ? `Submit ${selected} runs`
                  : "Choose a bucket"}
            </Button>
          ) : (
            <p className="pred-note">{closedReasonLabel(eligibility)}</p>
          )}

          {submitNotice && (
            <p className="pred-success" role="status" aria-live="polite">
              {submitNotice}
            </p>
          )}
          {submitError && (
            <p className="form-error" role="alert">
              {submitError}
            </p>
          )}
          {error && eligibility && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          {latestSettled && (!existing || existing.id !== latestSettled.id) && (
            <div className="pred-recent-result">
              <small>
                Latest settled: Inn {latestSettled.innings} · Over{" "}
                {latestSettled.displayOver} ({latestSettled.bucket} vs{" "}
                {latestSettled.actualRuns} runs)
              </small>
              {predictionStatusBadge(latestSettled)}
            </div>
          )}
        </>
      )}
      {compact && (
        <Link to="/predictions">
          Full prediction history <ArrowUpRight />
        </Link>
      )}
    </section>
  );
}
