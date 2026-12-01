-- CreateEnum
CREATE TYPE "Permission" AS ENUM ('DEALERS_MANAGE', 'DEALERS_BLOCK', 'RESERVATIONS_DECIDE', 'STOCK_IMPORT', 'USERS_MANAGE', 'NETWORK_MANAGE', 'AUDIT_VIEW');

-- AlterTable
ALTER TABLE "AdminUser" ADD COLUMN     "permissions" "Permission"[] DEFAULT ARRAY['DEALERS_MANAGE', 'RESERVATIONS_DECIDE']::"Permission"[];

-- AlterTable
ALTER TABLE "Dealer" ADD COLUMN     "blockedAt" TIMESTAMP(3),
ADD COLUMN     "blockedById" TEXT,
ADD COLUMN     "blockedReason" TEXT;
