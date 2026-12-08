import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { isOwnFileUrl, normalizeFileUrl } from '../lib/access';

const DOC_TYPES = ['AADHAAR_CARD', 'DRIVING_LICENCE_FRONT', 'DRIVING_LICENCE_BACK', 'PROFILE_PHOTO', 'ADDRESS_PROOF', 'PAN_CARD', 'RC_BOOK', 'DRIVER_BADGE'];

export class DocumentController {
  getMyDocuments = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }
      const docs = await prisma.driverDocument.findMany({ where: { driverId: user.driver.id }, orderBy: { uploadedAt: 'desc' } });
      res.json({ success: true, data: docs });
    } catch {
      res.status(500).json({ success: false, error: 'Failed to fetch documents' });
    }
  };

  /* Save a file the app already uploaded to /api/uploads as one of the driver's documents */
  saveUrl = async (req: Request, res: Response): Promise<void> => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, include: { driver: true } });
      if (!user?.driver) { res.status(404).json({ success: false, error: 'Driver not found' }); return; }

      const { documentType, fileUrl, fileName, mimeType, fileSize } = req.body ?? {};
      if (!DOC_TYPES.includes(documentType)) { res.status(400).json({ success: false, error: 'Unknown document type' }); return; }
      if (!isOwnFileUrl(fileUrl) || !fileName) { res.status(400).json({ success: false, error: 'Upload the file again' }); return; }
      const url = normalizeFileUrl(fileUrl);
      const name = String(fileName).slice(0, 200);
      const mime = /^(image\/(jpeg|png)|application\/pdf)$/.test(String(mimeType)) ? String(mimeType) : 'image/jpeg';
      const size = Number.isFinite(Number(fileSize)) ? Math.max(0, Math.min(Number(fileSize), 10_000_000)) : 0;

      const existing = await prisma.driverDocument.findFirst({ where: { driverId: user.driver.id, documentType } });
      // Accepted documents of a verified driver are locked; changes go through support
      if (existing?.verificationStatus === 'VERIFIED' && user.driver.verificationStatus === 'APPROVED') {
        res.status(409).json({ success: false, error: 'This document is already verified. Contact support to change it.' }); return;
      }
      const doc = existing
        ? await prisma.driverDocument.update({
          where: { id: existing.id },
          data: { fileUrl: url, fileName: name, mimeType: mime, fileSize: size, verificationStatus: 'PENDING', rejectionReason: null },
        })
        : await prisma.driverDocument.create({
          data: { driverId: user.driver.id, documentType, fileUrl: url, fileName: name, mimeType: mime, fileSize: size },
        });
      if (documentType === 'PROFILE_PHOTO') {
        await prisma.driver.update({ where: { id: user.driver.id }, data: { profilePhotoUrl: url } });
      }
      res.status(201).json({ success: true, data: doc });
    } catch {
      res.status(500).json({ success: false, error: 'Failed to save document' });
    }
  };
}
