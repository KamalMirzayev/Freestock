-- AlterTable
ALTER TABLE "ModelPhoto" ADD COLUMN     "credit" TEXT,
ADD COLUMN     "rejected" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'UPLOAD',
ADD COLUMN     "sourceUrl" TEXT;

-- CreateTable
CREATE TABLE "PhotoMiss" (
    "key" TEXT NOT NULL,
    "triedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhotoMiss_pkey" PRIMARY KEY ("key")
);
