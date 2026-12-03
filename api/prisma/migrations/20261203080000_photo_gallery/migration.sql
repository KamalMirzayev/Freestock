-- CreateTable
CREATE TABLE "ModelPhotoImage" (
    "id" TEXT NOT NULL,
    "photoId" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModelPhotoImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ModelPhotoImage_photoId_idx_key" ON "ModelPhotoImage"("photoId", "idx");

-- AddForeignKey
ALTER TABLE "ModelPhotoImage" ADD CONSTRAINT "ModelPhotoImage_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "ModelPhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;
