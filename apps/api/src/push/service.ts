import { Prisma } from "@prisma/client";
import * as webpush from "web-push";
import type { BallEvent } from "@krikbuzz/shared";
import type { AppConfig } from "../config/env.js";
import { db } from "../lib/db.js";
import type { RedisAiCoordinator } from "../lib/distributedRateLimit.js";
import { formatOvers } from "../cricket/rules.js";

/**
 * Strict SSRF allowlist of standard browser Web Push service host suffixes.
 * Rejects localhost, raw IPv4/IPv6 literals, HTTP, credentials, and arbitrary hosts.
 */
const ALLOWED_PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.apple.com",
  "updates.push.services.mozilla.com",
];

export function isAllowedPushEndpoint(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  // Reject IPv4/IPv6 literals and localhost explicitly.
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.startsWith("[") ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  ) {
    return false;
  }
  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

export interface PushSender {
  send(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
  ): Promise<void>;
}

class WebPushSender implements PushSender {
  constructor(publicKey: string, privateKey: string, subject: string) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  }
  async send(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
  ): Promise<void> {
    await webpush.sendNotification(subscription, payload, {
      TTL: 120,
      timeout: 5_000,
    });
  }
}

export interface WicketPushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  matchId: string;
  ballSeq: number;
}

export function buildWicketPayload(
  event: BallEvent,
  teamName: string,
  dismissedName: string | null,
): WicketPushPayload {
  const dismissal = event.dismissal
    ? ` (${event.dismissal.replace("_", " ")})`
    : "";
  const who = dismissedName
    ? `${dismissedName} out${dismissal}`
    : "Wicket fell";
  return {
    title: `WICKET! ${teamName} ${event.score.runs}/${event.score.wickets}`,
    body: `${who} · ${formatOvers(event.score.legalBalls)} ov · Ball #${event.seq}`,
    tag: `wicket-${event.matchId}-${event.seq}`,
    url: `/match/${event.matchId}`,
    matchId: event.matchId,
    ballSeq: event.seq,
  };
}

/**
 * Asynchronous, bounded, deduplicated wicket notification dispatcher.
 * Never blocks simulation or WebSocket broadcasting; deduplicates both in Redis
 * (across instances) and in PostgreSQL (PushDeliveryLog unique constraint).
 */
export class PushNotificationService {
  readonly publicKey: string | null;
  readonly configured: boolean;
  private readonly sender: PushSender | null;
  private readonly maxConcurrent = 4;

  constructor(
    config: Pick<
      AppConfig,
      "VAPID_PUBLIC_KEY" | "VAPID_PRIVATE_KEY" | "VAPID_SUBJECT"
    >,
    private readonly coordinator: RedisAiCoordinator | null = null,
    senderOverride?: PushSender | null,
  ) {
    this.publicKey = config.VAPID_PUBLIC_KEY ?? null;
    if (senderOverride !== undefined) {
      this.sender = senderOverride;
      this.configured = senderOverride !== null && this.publicKey !== null;
    } else if (config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY) {
      this.sender = new WebPushSender(
        config.VAPID_PUBLIC_KEY,
        config.VAPID_PRIVATE_KEY,
        config.VAPID_SUBJECT,
      );
      this.configured = true;
    } else {
      this.sender = null;
      this.configured = false;
    }
  }

  async handleBallEvent(event: BallEvent): Promise<number> {
    if (!event.wicket || !this.sender) return 0;

    // Cross-instance pre-claim prevents duplicate push storms during Pub/Sub delivery.
    if (this.coordinator) {
      const claimed = await this.coordinator.claimJob(
        `push:${event.matchId}:${event.seq}`,
        180_000,
      );
      if (!claimed) return 0;
    }

    const subs = await db.pushSubscription.findMany({
      where: { matchId: event.matchId, active: true },
      select: { id: true, endpoint: true, p256dh: true, auth: true },
      take: 250,
    });
    if (subs.length === 0) return 0;

    const [innings, dismissed] = await Promise.all([
      db.innings.findFirst({
        where: {
          cycle: { matchId: event.matchId, number: event.cycle },
          number: event.innings,
        },
        select: { battingTeam: { select: { name: true } } },
      }),
      event.dismissedPlayerId
        ? db.player.findUnique({
            where: { id: event.dismissedPlayerId },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);

    const payloadJson = JSON.stringify(
      buildWicketPayload(
        event,
        innings?.battingTeam.name ?? "Batting side",
        dismissed?.name ?? null,
      ),
    );

    let sent = 0;
    for (let i = 0; i < subs.length; i += this.maxConcurrent) {
      const chunk = subs.slice(i, i + this.maxConcurrent);
      const results = await Promise.all(
        chunk.map((sub) => this.deliverOne(event, sub, payloadJson)),
      );
      sent += results.filter(Boolean).length;
    }
    return sent;
  }

  private async deliverOne(
    event: BallEvent,
    sub: { id: string; endpoint: string; p256dh: string; auth: string },
    payloadJson: string,
  ): Promise<boolean> {
    if (!this.sender || !isAllowedPushEndpoint(sub.endpoint)) return false;

    // Database-backed exactly-once claim per (matchId, ballSeq, subscriptionId).
    try {
      await db.pushDeliveryLog.create({
        data: {
          matchId: event.matchId,
          ballSeq: event.seq,
          subscriptionId: sub.id,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return false;
      }
      return false;
    }

    try {
      await this.sender.send(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        payloadJson,
      );
      return true;
    } catch (cause) {
      const statusCode =
        typeof cause === "object" &&
        cause !== null &&
        "statusCode" in cause &&
        typeof cause.statusCode === "number"
          ? cause.statusCode
          : 0;
      if (statusCode === 404 || statusCode === 410) {
        await db.pushSubscription
          .update({ where: { id: sub.id }, data: { active: false } })
          .catch(() => {});
      }
      return false;
    }
  }
}
