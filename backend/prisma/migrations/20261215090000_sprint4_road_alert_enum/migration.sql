-- v0.0.4: notification type for road alerts (own migration: a new enum value can't be used in the same transaction)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ROAD_ALERT';
