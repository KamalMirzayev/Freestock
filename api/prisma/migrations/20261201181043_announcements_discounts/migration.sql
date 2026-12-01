-- AlterEnum
ALTER TYPE "Permission" ADD VALUE 'ANNOUNCEMENTS_SEND';

-- AlterTable
ALTER TABLE "Car" ADD COLUMN     "previousPrice" DECIMAL(12,2),
ADD COLUMN     "priceChangedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Announcement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "toAll" BOOLEAN NOT NULL,
    "sms" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnouncementCar" (
    "announcementId" TEXT NOT NULL,
    "carId" TEXT NOT NULL,

    CONSTRAINT "AnnouncementCar_pkey" PRIMARY KEY ("announcementId","carId")
);

-- CreateTable
CREATE TABLE "AnnouncementRecipient" (
    "announcementId" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "AnnouncementRecipient_pkey" PRIMARY KEY ("announcementId","dealerId")
);

-- CreateIndex
CREATE INDEX "AnnouncementRecipient_dealerId_readAt_idx" ON "AnnouncementRecipient"("dealerId", "readAt");

-- AddForeignKey
ALTER TABLE "AnnouncementCar" ADD CONSTRAINT "AnnouncementCar_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementCar" ADD CONSTRAINT "AnnouncementCar_carId_fkey" FOREIGN KEY ("carId") REFERENCES "Car"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementRecipient" ADD CONSTRAINT "AnnouncementRecipient_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementRecipient" ADD CONSTRAINT "AnnouncementRecipient_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "Dealer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
