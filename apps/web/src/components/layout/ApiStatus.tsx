import { useEffect, useState } from "react";
import { Check, CircleAlert, LoaderCircle, RotateCw } from "lucide-react";
import { getHealth } from "../../lib/api";

type Status = "checking" | "connected" | "unavailable";
export function ApiStatus() {
  const [status, setStatus] = useState<Status>("checking");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void getHealth()
      .then(() => {
        if (active) setStatus("connected");
      })
      .catch(() => {
        if (active) setStatus("unavailable");
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  return (
    <div
      className={`api-status api-${status}`}
      role="status"
      aria-live="polite"
    >
      {status === "checking" ? (
        <LoaderCircle className="spin" size={15} />
      ) : status === "connected" ? (
        <Check size={15} />
      ) : (
        <CircleAlert size={15} />
      )}
      <span>API {status}</span>
      {status === "unavailable" && (
        <button
          onClick={() => {
            setStatus("checking");
            setAttempt((n) => n + 1);
          }}
          aria-label="Retry API connection"
        >
          <RotateCw size={14} />
        </button>
      )}
    </div>
  );
}
