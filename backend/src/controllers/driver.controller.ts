import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { ROUTE_TYPES, str, cleanPhone, isPhone, isOwnFileUrl, normalizeFileUrl } from '../lib/access';


export class DriverController {
  getMe = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user!.userId },
        include: {
          driver: {
            include: {
              address: true,
              drivingExperience: true,
              drivingLicence: true,
              emergencyContact: true,
              documents: true,
              vehicles: { include: { documents: true, photos: true } },
              employments: { orderBy: { createdAt: 'desc' } },
            },
          },
        },
      });
      if (!user?.driver) {
        res.status(404).json({ success: false, error: 'Driver not found' });
        return;
      }
      res.json({ success: true, data: user.driver });
    } catch {
      res.status(500).json({ success: false, error: 'Failed to fetch driver' });
    }
  };

  updateStep = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      const driverId = user.driver.id;
      const step = parseInt(String(req.params.step));

      if (step === 1) {
        const { fullName, dateOfBirth, gender, mobileNumber, alternateMobile, registrationType, profilePhotoUrl, address } = req.body;
        if (profilePhotoUrl && !isOwnFileUrl(profilePhotoUrl)) { res.status(400).json({ success: false, error: 'Upload the photo again' }); return; }
        // Phone sign-in accounts keep the verified login number as the number owners see
        const mobile = user.phone ?? (typeof mobileNumber === 'string' && /^[6-9]\d{9}$/.test(mobileNumber) ? mobileNumber : undefined);
        await prisma.driver.update({
          where: { id: driverId },
          data: {
            fullName: typeof fullName === 'string' && fullName.trim() ? str(fullName, 80) : undefined,
            dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : undefined,
            gender: typeof gender === 'string' ? str(gender, 20) : undefined,
            mobileNumber: mobile,
            alternateMobile: typeof alternateMobile === 'string' ? str(alternateMobile, 15) : undefined,
            registrationType: registrationType === 'DRIVER_WITH_VEHICLE' || registrationType === 'DRIVER_ONLY' ? registrationType : undefined,
            profilePhotoUrl: profilePhotoUrl ? normalizeFileUrl(profilePhotoUrl) : undefined,
          },
        });
        if (address && typeof address === 'object') {
          const a = {
            doorNumber: str(address.doorNumber, 40), street: str(address.street), village: str(address.village, 80),
            district: str(address.district, 80), state: str(address.state, 60), pinCode: str(address.pinCode, 6),
          };
          const sent = Object.fromEntries(Object.entries(a).filter(([k]) => address[k] !== undefined)); // partial updates keep the rest
          await prisma.driverAddress.upsert({ where: { driverId }, create: { ...a, driverId }, update: sent });
        }
      } else if (step === 2) {
        const { experience, licence, emergencyContact } = req.body;
        if (experience) {
          await prisma.drivingExperience.upsert({
            where: { driverId },
            create: { ...experience, driverId },
            update: { ...experience, driverId },
          });
        }
        if (licence) {
          await prisma.drivingLicence.upsert({
            where: { driverId },
            create: {
              ...licence,
              driverId,
              issueDate: new Date(licence.issueDate),
              expiryDate: new Date(licence.expiryDate),
            },
            update: {
              ...licence,
              driverId,
              issueDate: new Date(licence.issueDate),
              expiryDate: new Date(licence.expiryDate),
            },
          });
        }
        if (emergencyContact) {
          await prisma.emergencyContact.upsert({
            where: { driverId },
            create: { ...emergencyContact, driverId },
            update: { ...emergencyContact, driverId },
          });
        }
      }

      res.json({ success: true, message: `Step ${step} saved` });
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        res.status(409).json({ success: false, error: 'This licence number is already registered with another driver' }); return;
      }
      console.error(error);
      res.status(500).json({ success: false, error: 'Step update failed' });
    }
  };

  /* Profile details added after sign-up: preferred routes and driver badge */
  updateProfileExtras = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      const data: { preferredRoutes?: string[]; badgeNumber?: string | null; badgeExpiry?: Date | null } = {};
      if (req.body?.preferredRoutes !== undefined) {
        if (!Array.isArray(req.body.preferredRoutes)) { res.status(400).json({ success: false, error: 'Invalid routes' }); return; }
        data.preferredRoutes = [...new Set<string>(req.body.preferredRoutes.filter((r: unknown) => ROUTE_TYPES.includes(String(r))))];
        if (data.preferredRoutes.length === 0) { res.status(400).json({ success: false, error: 'Choose at least one route type' }); return; }
      }
      if (req.body?.badgeNumber !== undefined) {
        const badge = str(req.body.badgeNumber, 30).toUpperCase();
        if (badge && !/^[A-Z0-9/ -]{3,30}$/.test(badge)) { res.status(400).json({ success: false, error: 'Enter a valid badge number' }); return; }
        data.badgeNumber = badge || null;
      }
      if (req.body?.badgeExpiry !== undefined) {
        if (!req.body.badgeExpiry) data.badgeExpiry = null;
        else {
          const d = new Date(String(req.body.badgeExpiry));
          if (Number.isNaN(d.getTime())) { res.status(400).json({ success: false, error: 'Enter a valid badge expiry date' }); return; }
          if (d < new Date()) { res.status(400).json({ success: false, error: 'This badge has expired' }); return; }
          data.badgeExpiry = d;
        }
      }
      const driver = await prisma.driver.update({ where: { id: user.driver.id }, data });
      res.json({ success: true, data: { preferredRoutes: driver.preferredRoutes, badgeNumber: driver.badgeNumber, badgeExpiry: driver.badgeExpiry } });
    } catch {
      res.status(500).json({ success: false, error: 'Update failed' });
    }
  };

  /* Route the driver is working right now (shown to fleet owners on the map) */
  setCurrentRoute = async (req: Request, res: Response): Promise<void> => {
    const route = req.body?.route === null ? null : String(req.body?.route ?? '');
    if (route !== null && !ROUTE_TYPES.includes(route)) { res.status(400).json({ success: false, error: 'Invalid route' }); return; }
    const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
    if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    const driver = await prisma.driver.update({ where: { id: user.driver.id }, data: { currentRoute: route } });
    res.json({ success: true, data: { currentRoute: driver.currentRoute } });
  };

  /* Previous fleet owners / companies */
  addEmployment = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      const parsed = parseEmployment(req.body);
      if ('error' in parsed) { res.status(400).json({ success: false, error: parsed.error }); return; }
      const count = await prisma.driverEmployment.count({ where: { driverId: user.driver.id } });
      if (count >= 10) { res.status(400).json({ success: false, error: 'You can add up to 10 previous employers' }); return; }
      const row = await prisma.driverEmployment.create({ data: { ...parsed, driverId: user.driver.id } });
      res.status(201).json({ success: true, data: row });
    } catch {
      res.status(500).json({ success: false, error: 'Could not save' });
    }
  };

  updateEmployment = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      const parsed = parseEmployment(req.body);
      if ('error' in parsed) { res.status(400).json({ success: false, error: parsed.error }); return; }
      const result = await prisma.driverEmployment.updateMany({ where: { id: String(req.params.id), driverId: user.driver.id }, data: parsed });
      if (result.count === 0) { res.status(404).json({ success: false, error: 'Not found' }); return; }
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: 'Could not save' });
    }
  };

  deleteEmployment = async (req: Request, res: Response): Promise<void> => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
    if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
    const result = await prisma.driverEmployment.deleteMany({ where: { id: String(req.params.id), driverId: user.driver.id } });
    if (result.count === 0) { res.status(404).json({ success: false, error: 'Not found' }); return; }
    res.json({ success: true });
  };

  /* Live location, used by fleet owners' "find drivers nearby" map */
  updateLocation = async (req: Request, res: Response): Promise<void> => {
    try {
      const lat = Number(req.body?.latitude), lng = Number(req.body?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        res.status(400).json({ success: false, error: 'Invalid location' }); return;
      }
      const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      await prisma.driver.update({ where: { id: user.driver.id }, data: { latitude: lat, longitude: lng, locationUpdatedAt: new Date() } });
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: 'Location update failed' });
    }
  };

  updateAvailability = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      const driver = await prisma.driver.update({ where: { id: user.driver.id }, data: { isAvailable: Boolean(req.body?.isAvailable) } });
      res.json({ success: true, data: { isAvailable: driver.isAvailable } });
    } catch {
      res.status(500).json({ success: false, error: 'Update failed' });
    }
  };

  submitRegistration = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user!.userId },
        include: { driver: { include: { address: true, drivingLicence: true, documents: true, vehicles: true } } },
      });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      const d = user.driver;

      const missing = missingForSubmission(d);
      if (missing.length) {
        res.status(400).json({ success: false, error: `Please complete: ${missing.join(', ')}`, data: { missing } }); return;
      }
      if (d.verificationStatus === 'APPROVED') { res.status(400).json({ success: false, error: 'Already approved' }); return; }

      const driver = await prisma.driver.update({
        where: { id: d.id },
        data: { verificationStatus: 'SUBMITTED', submittedAt: new Date(), profileCompletionPercent: 100 },
      });

      await prisma.notification.create({
        data: {
          driverId: driver.id,
          title: 'Sent for verification',
          message: 'Your profile and documents were sent to our team. We will notify you once they are checked.',
          type: 'REGISTRATION',
        },
      });

      res.json({
        success: true,
        data: { registrationId: driver.registrationId, submittedAt: driver.submittedAt, verificationStatus: driver.verificationStatus },
      });
    } catch {
      res.status(500).json({ success: false, error: 'Submission failed' });
    }
  };
}

type DriverForChecks = {
  registrationType: string;
  address: unknown;
  drivingLicence: unknown;
  documents: { documentType: string; verificationStatus: string }[];
  vehicles: unknown[];
};

export const requiredDocuments = (registrationType: string) => {
  const docs = ['PROFILE_PHOTO', 'AADHAAR_CARD', 'DRIVING_LICENCE_FRONT', 'DRIVING_LICENCE_BACK'];
  if (registrationType === 'DRIVER_WITH_VEHICLE') docs.push('RC_BOOK');
  return docs;
};

/* What a driver still has to add before the profile can go to the admin team */
export const missingForSubmission = (d: DriverForChecks) => {
  const missing: string[] = [];
  if (!d.address) missing.push('address');
  if (!d.drivingLicence) missing.push('driving licence details');
  for (const type of requiredDocuments(d.registrationType)) {
    const doc = d.documents.find((x) => x.documentType === type);
    if (!doc || doc.verificationStatus === 'RESUBMISSION_REQUIRED' || doc.verificationStatus === 'REJECTED') {
      missing.push(type.toLowerCase().replace(/_/g, ' '));
    }
  }
  if (d.registrationType === 'DRIVER_WITH_VEHICLE' && d.vehicles.length === 0) missing.push('vehicle details');
  return missing;
};

const parseEmployment = (body: Record<string, unknown> | undefined) => {
  const companyName = str(body?.companyName, 80);
  if (companyName.length < 2) return { error: 'Enter the fleet owner or company name' } as const;
  const fleetSize = body?.fleetSize === undefined || body?.fleetSize === '' || body?.fleetSize === null ? null : Number(body.fleetSize);
  if (fleetSize !== null && (!Number.isInteger(fleetSize) || fleetSize < 1 || fleetSize > 100000)) return { error: 'Enter a valid fleet size' } as const;
  const ownerPhone = body?.ownerPhone ? cleanPhone(body.ownerPhone) : '';
  if (ownerPhone && !isPhone(ownerPhone)) return { error: 'Enter a valid 10-digit phone number' } as const;
  const experienceYears = body?.experienceYears === undefined || body?.experienceYears === '' || body?.experienceYears === null ? null : Number(body.experienceYears);
  if (experienceYears !== null && (!Number.isFinite(experienceYears) || experienceYears < 0 || experienceYears > 60)) return { error: 'Enter valid experience in years' } as const;
  const routes = Array.isArray(body?.routes) ? [...new Set<string>((body!.routes as unknown[]).map(String).filter((r) => ROUTE_TYPES.includes(r)))] : [];
  return { companyName, fleetSize, ownerPhone: ownerPhone || null, experienceYears, routes };
};
