-- v0.0.6: join and leave dates for part-month salary
ALTER TABLE "FleetDriver" ADD COLUMN "joinedOn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "leftOn" TIMESTAMP(3);

-- Existing drivers: joined when they were added; drivers already switched off left at their last change
UPDATE "FleetDriver" SET "joinedOn" = "createdAt";
UPDATE "FleetDriver" SET "leftOn" = "updatedAt" WHERE "isActive" = false;
