import { Request, Response, NextFunction } from 'express';
import { AdAudience, AdMediaType, Prisma } from '@prisma/client';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import prisma from '../../utils/prisma';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ADS_DIR = path.join(process.cwd(), 'public/uploads/ads');
const ADS_URL_PREFIX = '/uploads/ads/';
const MAX_MEDIA_BYTES = 50 * 1024 * 1024; // 50 MB

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const VIDEO_TYPES = ['video/mp4', 'video/webm'];
const AUDIENCES: AdAudience[] = ['ALL', 'CUSTOMER', 'WORKER', 'ADMIN'];

/** Turn the stored relative media path into an absolute URL the apps/web can load. */
const withAbsoluteUrl = <T extends { mediaUrl: string | null }>(req: Request, ad: T): T => {
  if (ad.mediaUrl && ad.mediaUrl.startsWith('/')) {
    return { ...ad, mediaUrl: `${req.protocol}://${req.get('host')}${ad.mediaUrl}` };
  }
  return ad;
};

const removeStoredFile = (mediaUrl?: string | null) => {
  if (!mediaUrl || !mediaUrl.startsWith(ADS_URL_PREFIX)) return;
  const file = path.join(ADS_DIR, path.basename(mediaUrl));
  fs.promises.unlink(file).catch(() => undefined);
};

const badRequest = (res: Response, message: string) =>
  res.status(400).json({ success: false, message });

// ---------------------------------------------------------------------------
// Upload (multipart: field "media")
// ---------------------------------------------------------------------------

fs.mkdirSync(ADS_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, ADS_DIR),
    filename: (_req, file, cb) => {
      const suffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
      cb(null, `ad-${suffix}${path.extname(file.originalname).toLowerCase()}`);
    },
  }),
  limits: { fileSize: MAX_MEDIA_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if ([...IMAGE_TYPES, ...VIDEO_TYPES].includes(file.mimetype)) return cb(null, true);
    cb(new Error('INVALID_MEDIA_TYPE'));
  },
}).single('media');

/** Multer wrapper that turns upload errors into clean 400 responses. */
export const uploadAdMedia = (req: Request, res: Response, next: NextFunction) => {
  upload(req, res, (err: any) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return badRequest(res, `File too large. Maximum size is ${MAX_MEDIA_BYTES / (1024 * 1024)} MB.`);
    }
    if (err.message === 'INVALID_MEDIA_TYPE') {
      return badRequest(res, 'Unsupported file type. Use JPG, PNG, WEBP, GIF, MP4 or WEBM.');
    }
    return next(err);
  });
};

// ---------------------------------------------------------------------------
// Public (per-audience) feed used by the bottom ticker
// ---------------------------------------------------------------------------

export const getActiveAdvertisements =
  (audience: Exclude<AdAudience, 'ALL'>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const now = new Date();
      const ads = await prisma.advertisement.findMany({
        where: {
          active: true,
          audience: { in: ['ALL', audience] },
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
            { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
          ],
        },
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          title: true,
          description: true,
          mediaType: true,
          mediaUrl: true,
          displayOrder: true,
        },
      });

      res.status(200).json({ success: true, data: ads.map((a) => withAbsoluteUrl(req, a)) });
    } catch (error) {
      next(error);
    }
  };

// ---------------------------------------------------------------------------
// Admin management
// ---------------------------------------------------------------------------

export const listAdvertisements = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ads = await prisma.advertisement.findMany({
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    });
    res.status(200).json({ success: true, data: ads.map((a) => withAbsoluteUrl(req, a)) });
  } catch (error) {
    next(error);
  }
};

const parseBool = (v: unknown): boolean | undefined => {
  if (v === undefined || v === '') return undefined;
  return v === true || v === 'true' || v === '1';
};

const parseDate = (v: unknown): Date | null | undefined => {
  if (v === undefined) return undefined;
  if (v === '' || v === null || v === 'null') return null;
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? undefined : d;
};

/** Validate + normalise the body shared by create and update. */
const readBody = (body: any, partial: boolean) => {
  const errors: string[] = [];
  const data: Prisma.AdvertisementUncheckedCreateInput = { title: '' };

  if (body.title !== undefined || !partial) {
    const title = String(body.title ?? '').trim();
    if (!title) errors.push('Title is required.');
    if (title.length > 120) errors.push('Title must be 120 characters or fewer.');
    data.title = title;
  }
  if (body.description !== undefined) {
    const description = String(body.description).trim();
    if (description.length > 300) errors.push('Description must be 300 characters or fewer.');
    data.description = description || null;
  }
  if (body.audience !== undefined) {
    if (!AUDIENCES.includes(body.audience)) errors.push('Invalid audience.');
    else data.audience = body.audience;
  }
  if (body.displayOrder !== undefined && body.displayOrder !== '') {
    const n = Number(body.displayOrder);
    if (!Number.isInteger(n) || n < 0 || n > 100000) errors.push('Display order must be a whole number.');
    else data.displayOrder = n;
  }
  const active = parseBool(body.active);
  if (active !== undefined) data.active = active;

  const startsAt = parseDate(body.startsAt);
  const endsAt = parseDate(body.endsAt);
  if (body.startsAt !== undefined && startsAt === undefined) errors.push('Invalid start date.');
  if (body.endsAt !== undefined && endsAt === undefined) errors.push('Invalid end date.');
  if (startsAt !== undefined) data.startsAt = startsAt;
  if (endsAt !== undefined) data.endsAt = endsAt;
  if (startsAt && endsAt && endsAt < startsAt) errors.push('End date must be after the start date.');

  return { data, errors };
};

const mediaTypeFor = (mimetype: string): AdMediaType =>
  VIDEO_TYPES.includes(mimetype) ? 'VIDEO' : 'IMAGE';

export const createAdvertisement = async (req: Request, res: Response, next: NextFunction) => {
  const file = (req as any).file as Express.Multer.File | undefined;
  try {
    const { data, errors } = readBody(req.body, false);
    if (errors.length) {
      if (file) removeStoredFile(`${ADS_URL_PREFIX}${file.filename}`);
      return badRequest(res, errors.join(' '));
    }
    if (file) {
      data.mediaUrl = `${ADS_URL_PREFIX}${file.filename}`;
      data.mediaType = mediaTypeFor(file.mimetype);
    }
    const ad = await prisma.advertisement.create({ data });
    res.status(201).json({ success: true, data: withAbsoluteUrl(req, ad) });
  } catch (error) {
    if (file) removeStoredFile(`${ADS_URL_PREFIX}${file.filename}`);
    next(error);
  }
};

export const updateAdvertisement = async (req: Request, res: Response, next: NextFunction) => {
  const file = (req as any).file as Express.Multer.File | undefined;
  try {
    const existing = await prisma.advertisement.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) {
      if (file) removeStoredFile(`${ADS_URL_PREFIX}${file.filename}`);
      return res.status(404).json({ success: false, message: 'Advertisement not found.' });
    }

    const { data, errors } = readBody(req.body, true);
    if (errors.length) {
      if (file) removeStoredFile(`${ADS_URL_PREFIX}${file.filename}`);
      return badRequest(res, errors.join(' '));
    }

    let oldMediaToDelete: string | null = null;
    if (file) {
      data.mediaUrl = `${ADS_URL_PREFIX}${file.filename}`;
      data.mediaType = mediaTypeFor(file.mimetype);
      oldMediaToDelete = existing.mediaUrl;
    } else if (parseBool(req.body.removeMedia)) {
      data.mediaUrl = null;
      data.mediaType = 'IMAGE';
      oldMediaToDelete = existing.mediaUrl;
    }

    const ad = await prisma.advertisement.update({
      where: { id: existing.id },
      data: data as Prisma.AdvertisementUncheckedUpdateInput,
    });
    removeStoredFile(oldMediaToDelete);
    res.status(200).json({ success: true, data: withAbsoluteUrl(req, ad) });
  } catch (error) {
    if (file) removeStoredFile(`${ADS_URL_PREFIX}${file.filename}`);
    next(error);
  }
};

export const toggleAdvertisement = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.advertisement.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) return res.status(404).json({ success: false, message: 'Advertisement not found.' });
    const ad = await prisma.advertisement.update({
      where: { id: existing.id },
      data: { active: !existing.active },
    });
    res.status(200).json({ success: true, data: withAbsoluteUrl(req, ad) });
  } catch (error) {
    next(error);
  }
};

export const deleteAdvertisement = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.advertisement.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) return res.status(404).json({ success: false, message: 'Advertisement not found.' });
    await prisma.advertisement.delete({ where: { id: existing.id } });
    removeStoredFile(existing.mediaUrl);
    res.status(200).json({ success: true, message: 'Advertisement deleted.' });
  } catch (error) {
    next(error);
  }
};
