import { requestJson } from "./api";

export interface PushPublicKeyResponse {
  configured: boolean;
  publicKey: string | null;
}

export interface PushStatusResponse {
  configured: boolean;
  subscribed: boolean;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export async function getPushPublicKey(): Promise<PushPublicKeyResponse> {
  return requestJson<PushPublicKeyResponse>("/api/push/public-key");
}

export async function getPushStatus(
  matchId: string,
  authRequest: <T>(path: string, init?: RequestInit) => Promise<T>,
): Promise<PushStatusResponse> {
  return authRequest<PushStatusResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/push/status`,
  );
}

export async function subscribeToWicketAlerts(
  matchId: string,
  authRequest: <T>(path: string, init?: RequestInit) => Promise<T>,
): Promise<void> {
  if (!isPushSupported()) {
    throw new Error("Push notifications are not supported in this browser.");
  }
  const keyInfo = await getPushPublicKey();
  if (!keyInfo.configured || !keyInfo.publicKey) {
    throw new Error("Wicket alerts are not configured on this server.");
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Notification permission was denied in your browser settings."
        : "Notification permission prompt was dismissed.",
    );
  }

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(
        keyInfo.publicKey,
      ) as BufferSource,
    });
  }
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error("Browser returned an incomplete push subscription.");
  }

  await authRequest(
    `/api/matches/${encodeURIComponent(matchId)}/push/subscribe`,
    {
      method: "POST",
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      }),
    },
  );
}

export async function unsubscribeFromWicketAlerts(
  matchId: string,
  authRequest: <T>(path: string, init?: RequestInit) => Promise<T>,
): Promise<void> {
  let endpoint: string | undefined;
  if (isPushSupported()) {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    endpoint = subscription?.endpoint;
  }
  await authRequest(
    `/api/matches/${encodeURIComponent(matchId)}/push/subscribe`,
    {
      method: "DELETE",
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    },
  );
}
