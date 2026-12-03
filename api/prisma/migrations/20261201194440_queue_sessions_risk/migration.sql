-- AlterTable
ALTER TABLE "AdminUser" ADD COLUMN     "escalations" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Dealer" ADD COLUMN     "lastLoginAt" TIMESTAMP(3),
ADD COLUMN     "prevLoginAt" TIMESTAMP(3),
ADD COLUMN     "riskExempt" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "savedSearches" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "Reservation" ADD COLUMN     "escalatedAt" TIMESTAMP(3),
ADD COLUMN     "fromQueue" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "revokeReason" TEXT;

-- CreateTable
CREATE TABLE "QueueEntry" (
    "id" TEXT NOT NULL,
    "carId" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QueueEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QueueEntry_carId_createdAt_idx" ON "QueueEntry"("carId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "QueueEntry_carId_dealerId_key" ON "QueueEntry"("carId", "dealerId");

-- AddForeignKey
ALTER TABLE "QueueEntry" ADD CONSTRAINT "QueueEntry_carId_fkey" FOREIGN KEY ("carId") REFERENCES "Car"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueueEntry" ADD CONSTRAINT "QueueEntry_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
