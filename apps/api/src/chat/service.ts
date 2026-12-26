import { Prisma } from "@prisma/client";
import {
  CHAT_DEFAULT_LIMIT,
  type ChatHistoryResponse,
  type ChatMessageRecord,
} from "@krikbuzz/shared";
import { publishChatMessage } from "../cricket/events.js";
import { MatchNotFound } from "../cricket/service.js";
import { db } from "../lib/db.js";

function serializeChatMessage(row: {
  id: string;
  matchId: string;
  seq: number;
  cycle: number | null;
  userId: string;
  text: string;
  createdAt: Date;
  user: { name: string };
}): ChatMessageRecord {
  return {
    id: row.id,
    matchId: row.matchId,
    seq: row.seq,
    cycle: row.cycle,
    userId: row.userId,
    name: row.user.name,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface PersistChatInput {
  matchId: string;
  userId: string;
  text: string;
  moderationReason: string;
  /** Internal fault-injection seam used to verify rollback skips broadcast. */
  beforeCommit?: () => void;
}

/**
 * Persists an already-approved chat message with a dedicated monotonic
 * per-match sequence cursor (independent of Ball.seq) under a separate
 * advisory lock namespace ('krikbuzz-chat') so chat never contends with the
 * cricket simulator ('krikbuzz-live'). Publishes only after commit.
 */
export async function persistApprovedChatMessage(
  input: PersistChatInput,
): Promise<ChatMessageRecord> {
  // With Serializable isolation, parallel callers waiting on the match chat
  // advisory lock share older snapshots and retry on P2034 once unlocked.
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const message = await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('krikbuzz-chat'), hashtext(${input.matchId}))::text`;
          const match = await tx.match.findUnique({
            where: { id: input.matchId },
            select: {
              id: true,
              latestChatSeq: true,
              currentCycleNumber: true,
            },
          });
          if (!match) throw new MatchNotFound();
          const seq = match.latestChatSeq + 1;
          const created = await tx.chatMessage.create({
            data: {
              matchId: input.matchId,
              userId: input.userId,
              cycle: match.currentCycleNumber,
              seq,
              text: input.text,
              moderationReason: input.moderationReason,
            },
            include: { user: { select: { name: true } } },
          });
          await tx.match.update({
            where: { id: input.matchId },
            data: { latestChatSeq: seq },
          });
          input.beforeCommit?.();
          return serializeChatMessage(created);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 10000,
        },
      );
      publishChatMessage({
        type: "chat",
        matchId: input.matchId,
        message,
      });
      return message;
    } catch (error) {
      if (error instanceof MatchNotFound) throw error;
      if (
        attempt < 5 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2034", "P2002"].includes(error.code)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
        continue;
      }
      throw error;
    }
  }
  throw new Error("Chat message persistence retries exhausted.");
}

export interface ChatHistoryQuery {
  limit?: number;
  before?: number;
  since?: number;
}

/**
 * Returns bounded chronological (oldest -> newest) public chat history.
 * - Initial load / `before`: fetches newest rows strictly below `before` and reverses.
 * - `since`: fetches oldest rows strictly above `since` for reconnect recovery.
 */
export async function getChatHistory(
  matchId: string,
  options: ChatHistoryQuery = {},
): Promise<ChatHistoryResponse> {
  const limit = options.limit ?? CHAT_DEFAULT_LIMIT;
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true, latestChatSeq: true },
  });
  if (!match) throw new MatchNotFound();

  if (options.since !== undefined) {
    const rows = await db.chatMessage.findMany({
      where: { matchId, seq: { gt: options.since } },
      orderBy: { seq: "asc" },
      take: limit + 1,
      include: { user: { select: { name: true } } },
    });
    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    return {
      matchId,
      messages: sliced.map(serializeChatMessage),
      hasMore,
      nextBefore: sliced[0] ? sliced[0].seq : null,
      latestSeq: match.latestChatSeq,
    };
  }

  const rows = await db.chatMessage.findMany({
    where: {
      matchId,
      ...(options.before !== undefined ? { seq: { lt: options.before } } : {}),
    },
    orderBy: { seq: "desc" },
    take: limit + 1,
    include: { user: { select: { name: true } } },
  });
  const hasMore = rows.length > limit;
  const sliced = (hasMore ? rows.slice(0, limit) : rows).reverse();
  return {
    matchId,
    messages: sliced.map(serializeChatMessage),
    hasMore,
    nextBefore: hasMore && sliced[0] ? sliced[0].seq : null,
    latestSeq: match.latestChatSeq,
  };
}
