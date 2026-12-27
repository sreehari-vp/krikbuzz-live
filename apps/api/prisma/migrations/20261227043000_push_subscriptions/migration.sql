-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "matchId" VARCHAR(32) NOT NULL,
    "endpoint" VARCHAR(1024) NOT NULL,
    "p256dh" VARCHAR(256) NOT NULL,
    "auth" VARCHAR(128) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushDeliveryLog" (
    "id" UUID NOT NULL,
    "matchId" VARCHAR(32) NOT NULL,
    "ballSeq" INTEGER NOT NULL,
    "subscriptionId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushDeliveryLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PushSubscription_matchId_active_idx" ON "PushSubscription"("matchId", "active");

-- CreateIndex
CREATE INDEX "PushSubscription_userId_matchId_idx" ON "PushSubscription"("userId", "matchId");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_userId_matchId_endpoint_key" ON "PushSubscription"("userId", "matchId", "endpoint");

-- CreateIndex
CREATE INDEX "PushDeliveryLog_matchId_ballSeq_idx" ON "PushDeliveryLog"("matchId", "ballSeq");

-- CreateIndex
CREATE UNIQUE INDEX "PushDeliveryLog_matchId_ballSeq_subscriptionId_key" ON "PushDeliveryLog"("matchId", "ballSeq", "subscriptionId");

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDeliveryLog" ADD CONSTRAINT "PushDeliveryLog_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CheckConstraint
ALTER TABLE "PushDeliveryLog" ADD CONSTRAINT "PushDeliveryLog_ballSeq_check" CHECK ("ballSeq" > 0);
