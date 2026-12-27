import { useContext, useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { AuthContext } from "../../features/auth/authState";
import {
  getPushStatus,
  isPushSupported,
  subscribeToWicketAlerts,
  unsubscribeFromWicketAlerts,
} from "../../lib/pushNotifications";

export function WicketAlertButton({
  matchId,
  disabled = false,
}: {
  matchId: string;
  disabled?: boolean;
}) {
  const auth = useContext(AuthContext);
  const user = auth?.user ?? null;
  const request = auth?.request ?? null;
  const [supported] = useState(() => isPushSupported());
  const [subscribed, setSubscribed] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!user || !request || !supported) return;
    let active = true;
    void getPushStatus(matchId, request)
      .then((status) => {
        if (!active) return;
        setConfigured(status.configured);
        setSubscribed(status.subscribed);
      })
      .catch(() => {
        if (active) setConfigured(false);
      });
    return () => {
      active = false;
    };
  }, [matchId, request, supported, user]);

  if (!supported || !user || !request || configured === false) return null;

  async function toggle() {
    if (busy || disabled || !request) return;
    setBusy(true);
    setNote(null);
    try {
      if (subscribed) {
        await unsubscribeFromWicketAlerts(matchId, request);
        setSubscribed(false);
      } else {
        await subscribeToWicketAlerts(matchId, request);
        setSubscribed(true);
      }
    } catch (cause) {
      setNote(
        cause instanceof Error
          ? cause.message
          : "Unable to update wicket alerts.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="wicket-alert-wrap">
      <button
        type="button"
        className={subscribed ? "wicket-alert-btn active" : "wicket-alert-btn"}
        onClick={() => void toggle()}
        disabled={busy || disabled}
        aria-pressed={subscribed}
        title={
          subscribed
            ? "Disable wicket push alerts"
            : "Enable wicket push alerts"
        }
      >
        {subscribed ? (
          <>
            <Bell size={13} aria-hidden="true" /> Alerts on
          </>
        ) : (
          <>
            <BellOff size={13} aria-hidden="true" /> Wicket alerts
          </>
        )}
      </button>
      {note && (
        <span className="wicket-alert-note" role="alert">
          {note}
        </span>
      )}
    </span>
  );
}
