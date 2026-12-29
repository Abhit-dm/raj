-- v0.0.5 owner management: drivers on the owner's books, trips, bills with slips, the driver ledger,
-- vehicle papers, odometer readings and company staff logins. Booking gets the driver's pay.
-- Also drops four sprint-1 tables that were never used (all empty on live, checked 2026-12-29).

-- DropForeignKey
ALTER TABLE IF EXISTS "DriverConsent" DROP CONSTRAINT IF EXISTS "DriverConsent_driverId_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "DriverPermission" DROP CONSTRAINT IF EXISTS "DriverPermission_driverId_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "VehicleDocument" DROP CONSTRAINT IF EXISTS "VehicleDocument_vehicleId_fkey";

-- DropForeignKey
ALTER TABLE IF EXISTS "VehiclePhoto" DROP CONSTRAINT IF EXISTS "VehiclePhoto_vehicleId_fkey";

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "payAmount" INTEGER,
ADD COLUMN     "payType" TEXT;

-- AlterTable
ALTER TABLE "FleetVehicle" ADD COLUMN     "avgKmpl" DOUBLE PRECISION,
ADD COLUMN     "currentKm" INTEGER,
ADD COLUMN     "kmplSamples" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "serviceDueKm" INTEGER;

-- DropTable
DROP TABLE IF EXISTS "DriverConsent";

-- DropTable
DROP TABLE IF EXISTS "DriverPermission";

-- DropTable
DROP TABLE IF EXISTS "VehicleDocument";

-- DropTable
DROP TABLE IF EXISTS "VehiclePhoto";

-- CreateTable
CREATE TABLE "FleetDriver" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "driverId" TEXT,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "payType" TEXT NOT NULL DEFAULT 'PER_TRIP',
    "payPaise" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FleetDriver_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trip" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "bookingId" TEXT,
    "vehicleId" TEXT,
    "fleetDriverId" TEXT,
    "fromLocation" TEXT NOT NULL,
    "toLocation" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "startKm" INTEGER,
    "endKm" INTEGER,
    "freightPaise" INTEGER,
    "driverPayPaise" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'ONGOING',
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Trip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "fleetDriverId" TEXT,
    "vehicleId" TEXT,
    "tripId" TEXT,
    "bookingId" TEXT,
    "category" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "litres" DOUBLE PRECISION,
    "odometerKm" INTEGER,
    "kmpl" DOUBLE PRECISION,
    "billNumber" TEXT,
    "vendor" TEXT,
    "note" TEXT,
    "slipUrl" TEXT,
    "slipHash" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "spentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidBy" TEXT NOT NULL DEFAULT 'DRIVER',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rejectReason" TEXT,
    "submittedById" TEXT NOT NULL,
    "submittedBy" TEXT NOT NULL DEFAULT 'DRIVER',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerEntry" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "fleetDriverId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "note" TEXT,
    "period" TEXT,
    "tripId" TEXT,
    "expenseId" TEXT,
    "dedupeKey" TEXT,
    "reversalOfId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FleetVehicleDocument" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "number" TEXT,
    "expiryDate" TIMESTAMP(3) NOT NULL,
    "fileUrl" TEXT,
    "remindedDays" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FleetVehicleDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleOdometer" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "km" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "refId" TEXT,
    "recordedById" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VehicleOdometer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FleetStaff" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FleetStaff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FleetDriver_driverId_idx" ON "FleetDriver"("driverId");

-- CreateIndex
CREATE UNIQUE INDEX "FleetDriver_ownerId_phone_key" ON "FleetDriver"("ownerId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "FleetDriver_ownerId_driverId_key" ON "FleetDriver"("ownerId", "driverId");

-- CreateIndex
CREATE UNIQUE INDEX "Trip_bookingId_key" ON "Trip"("bookingId");

-- CreateIndex
CREATE INDEX "Trip_ownerId_startDate_idx" ON "Trip"("ownerId", "startDate");

-- CreateIndex
CREATE INDEX "Trip_vehicleId_idx" ON "Trip"("vehicleId");

-- CreateIndex
CREATE INDEX "Trip_fleetDriverId_idx" ON "Trip"("fleetDriverId");

-- CreateIndex
CREATE INDEX "Expense_ownerId_status_idx" ON "Expense"("ownerId", "status");

-- CreateIndex
CREATE INDEX "Expense_ownerId_spentAt_idx" ON "Expense"("ownerId", "spentAt");

-- CreateIndex
CREATE INDEX "Expense_vehicleId_category_idx" ON "Expense"("vehicleId", "category");

-- CreateIndex
CREATE INDEX "Expense_fleetDriverId_idx" ON "Expense"("fleetDriverId");

-- CreateIndex
CREATE INDEX "Expense_slipHash_idx" ON "Expense"("slipHash");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEntry_dedupeKey_key" ON "LedgerEntry"("dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEntry_reversalOfId_key" ON "LedgerEntry"("reversalOfId");

-- CreateIndex
CREATE INDEX "LedgerEntry_fleetDriverId_createdAt_idx" ON "LedgerEntry"("fleetDriverId", "createdAt");

-- CreateIndex
CREATE INDEX "LedgerEntry_ownerId_createdAt_idx" ON "LedgerEntry"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "FleetVehicleDocument_expiryDate_idx" ON "FleetVehicleDocument"("expiryDate");

-- CreateIndex
CREATE UNIQUE INDEX "FleetVehicleDocument_vehicleId_docType_key" ON "FleetVehicleDocument"("vehicleId", "docType");

-- CreateIndex
CREATE INDEX "VehicleOdometer_vehicleId_recordedAt_idx" ON "VehicleOdometer"("vehicleId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FleetStaff_userId_key" ON "FleetStaff"("userId");

-- CreateIndex
CREATE INDEX "FleetStaff_ownerId_idx" ON "FleetStaff"("ownerId");

-- AddForeignKey
ALTER TABLE "FleetDriver" ADD CONSTRAINT "FleetDriver_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "FleetOwner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FleetDriver" ADD CONSTRAINT "FleetDriver_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "FleetOwner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "FleetVehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_fleetDriverId_fkey" FOREIGN KEY ("fleetDriverId") REFERENCES "FleetDriver"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "FleetOwner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_fleetDriverId_fkey" FOREIGN KEY ("fleetDriverId") REFERENCES "FleetDriver"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "FleetVehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "FleetOwner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_fleetDriverId_fkey" FOREIGN KEY ("fleetDriverId") REFERENCES "FleetDriver"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "LedgerEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FleetVehicleDocument" ADD CONSTRAINT "FleetVehicleDocument_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "FleetVehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehicleOdometer" ADD CONSTRAINT "VehicleOdometer_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "FleetVehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FleetStaff" ADD CONSTRAINT "FleetStaff_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "FleetOwner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FleetStaff" ADD CONSTRAINT "FleetStaff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

