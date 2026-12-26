-- AlterTable
ALTER TABLE "Match" ADD COLUMN "latestChatSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" UUID NOT NULL,
    "matchId" VARCHAR(32) NOT NULL,
    "userId" UUID NOT NULL,
    "cycle" INTEGER,
    "seq" INTEGER NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "moderationReason" VARCHAR(32) NOT NULL DEFAULT 'safe',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatMessage_matchId_seq_idx" ON "ChatMessage"("matchId", "seq");

-- CreateIndex
CREATE INDEX "ChatMessage_userId_createdAt_idx" ON "ChatMessage"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_matchId_seq_key" ON "ChatMessage"("matchId", "seq");

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Guard chat sequence cursors, message text length and optional cycle number.
ALTER TABLE "Match" ADD CONSTRAINT "Match_chat_seq_check" CHECK ("latestChatSeq" >= 0);
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_seq_check" CHECK ("seq" > 0);
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_text_check" CHECK (char_length(btrim("text")) BETWEEN 1 AND 500);
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_cycle_check" CHECK ("cycle" IS NULL OR "cycle" >= 1);
