-- New enum values are committed in their own migration before anything uses them
ALTER TYPE "DocumentType" ADD VALUE 'DRIVER_BADGE';
ALTER TYPE "NotificationType" ADD VALUE 'JOB';
ALTER TYPE "NotificationType" ADD VALUE 'BOOKING';
ALTER TYPE "NotificationType" ADD VALUE 'PAYMENT';
