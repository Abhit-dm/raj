-- v0.0.4: uploaded files are private and served through signed links. Links saved by older app builds as
-- full addresses (http://<server>/uploads/<file>) become short paths (/uploads/<file>), so they load from
-- whichever address the app uses (the new https domain or the old IP). Cloudinary links are left as they are.
UPDATE "Driver" SET "profilePhotoUrl" = regexp_replace("profilePhotoUrl", '^https?://[^/]+(/uploads/[^?#]+).*$', '\1')
  WHERE "profilePhotoUrl" ~ '^https?://[^/]+/uploads/';
UPDATE "DriverDocument" SET "fileUrl" = regexp_replace("fileUrl", '^https?://[^/]+(/uploads/[^?#]+).*$', '\1')
  WHERE "fileUrl" ~ '^https?://[^/]+/uploads/';
UPDATE "VehicleDocument" SET "fileUrl" = regexp_replace("fileUrl", '^https?://[^/]+(/uploads/[^?#]+).*$', '\1')
  WHERE "fileUrl" ~ '^https?://[^/]+/uploads/';
UPDATE "VehiclePhoto" SET "fileUrl" = regexp_replace("fileUrl", '^https?://[^/]+(/uploads/[^?#]+).*$', '\1')
  WHERE "fileUrl" ~ '^https?://[^/]+/uploads/';
UPDATE "FleetVehicle" SET "rcUrl" = regexp_replace("rcUrl", '^https?://[^/]+(/uploads/[^?#]+).*$', '\1')
  WHERE "rcUrl" ~ '^https?://[^/]+/uploads/';
UPDATE "FleetVehicle" SET "photos" = ARRAY(
    SELECT regexp_replace(p, '^https?://[^/]+(/uploads/[^?#]+).*$', '\1') FROM unnest("photos") WITH ORDINALITY AS t(p, i) ORDER BY i)
  WHERE EXISTS (SELECT 1 FROM unnest("photos") p WHERE p ~ '^https?://[^/]+/uploads/');
UPDATE "Booking" SET "reportPhotoUrl" = regexp_replace("reportPhotoUrl", '^https?://[^/]+(/uploads/[^?#]+).*$', '\1')
  WHERE "reportPhotoUrl" ~ '^https?://[^/]+/uploads/';
