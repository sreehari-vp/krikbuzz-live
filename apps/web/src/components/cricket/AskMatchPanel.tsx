import { useState, type FormEvent } from "react";
import { LoaderCircle, MessageCircle, Send, Sparkles } from "lucide-react";
import { ASK_MAX_LENGTH, type MatchDetail } from "@krikbuzz/shared";
import { useAskMatch } from "../../hooks/useAskMatch";

function sourceBadge(source: "ai" | "factual" | "refusal") {
  if (source === "ai")
    return (
      <span className="ai-badge ai-badge-ai">
        <Sparkles size={11} aria-hidden="true" /> AI grounded
      </span>
    );
  if (source === "factual")
    return <span className="ai-badge ai-badge-factual">Factual fallback</span>;
  return <span className="ai-badge ai-badge-refusal">Refusal</span>;
}

export function AskMatchPanel({
  matchId,
  match,
}: {
  matchId: string | null;
  match: MatchDetail | null;
}) {
  const { answer, loading, error, ask, clearError } = useAskMatch(matchId);
  const [question, setQuestion] = useState("");

  // Adapt suggested questions to the active innings context (avoid RRR in innings 1).
  const suggestions =
    match?.innings === 2
      ? [
          "What is the required run rate?",
          "Who is the top scorer?",
          "How many runs are needed?",
        ]
      : [
          "Who is the top scorer?",
          "Who has taken the most wickets?",
          "What is the current run rate?",
        ];

  async function submitQuestion(raw: string) {
    if (!matchId || loading || !raw.trim()) return;
    const ok = await ask(raw);
    if (ok) setQuestion("");
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void submitQuestion(question);
  }

  const isStaleSnapshot = Boolean(
    answer &&
    match &&
    answer.cycle === match.cycle &&
    answer.asOfSeq < match.latestSeq,
  );

  return (
    <section className="panel side-card ask-card" aria-label="Ask the Match">
      <h2>
        <MessageCircle aria-hidden="true" /> Ask the Match
      </h2>
      <p>Ask grounded questions about the live match state.</p>

      <div
        className="ask-suggestions"
        role="group"
        aria-label="Suggested questions"
      >
        {suggestions.map((item) => (
          <button
            key={item}
            type="button"
            className="ask-chip"
            disabled={!matchId || loading}
            onClick={() => {
              setQuestion(item);
              void submitQuestion(item);
            }}
          >
            {item}
          </button>
        ))}
      </div>

      <form className="ask-form" onSubmit={handleSubmit}>
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the current match
        </label>
        <input
          id="ask-match-input"
          type="text"
          className="input"
          maxLength={ASK_MAX_LENGTH}
          value={question}
          disabled={!matchId || loading}
          placeholder="Ask about score, batters, wickets…"
          onChange={(event) => {
            setQuestion(event.target.value);
            if (error) clearError();
          }}
        />
        <button
          type="submit"
          className="button button-primary ask-submit"
          disabled={!matchId || loading || !question.trim()}
          aria-label="Ask question"
        >
          {loading ? (
            <LoaderCircle className="spin" size={15} aria-hidden="true" />
          ) : (
            <Send size={15} aria-hidden="true" />
          )}
        </button>
      </form>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {answer && (
        <div className="ask-answer" role="status" aria-live="polite">
          <div className="ask-answer-head">
            {sourceBadge(answer.source)}
            <small>
              Ball #{answer.asOfSeq}
              {answer.cached ? " · cached" : ""}
              {isStaleSnapshot ? " · older snapshot" : ""}
            </small>
          </div>
          <p>{answer.answer}</p>
        </div>
      )}
    </section>
  );
}
