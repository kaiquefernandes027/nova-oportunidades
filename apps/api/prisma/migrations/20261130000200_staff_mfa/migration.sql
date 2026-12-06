ALTER TABLE "User" ADD COLUMN "staffMfaCounter" bigint;
ALTER TABLE "RefreshSession" ADD COLUMN "staffVerified" boolean NOT NULL DEFAULT false;
