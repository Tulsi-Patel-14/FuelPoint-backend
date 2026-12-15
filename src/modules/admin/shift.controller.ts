import { Request, Response, NextFunction } from 'express';
import prisma from '../../utils/prisma';

export const DEFAULT_SHIFTS = [
  { key: 'shift_1', name: 'Morning', startTime: '06:00', endTime: '14:00', sortOrder: 1 },
  { key: 'shift_2', name: 'Evening', startTime: '14:00', endTime: '22:00', sortOrder: 2 },
  { key: 'shift_3', name: 'Night', startTime: '22:00', endTime: '06:00', sortOrder: 3 },
] as const;

const normalizeTimeHHmm = (raw: unknown): string => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return '';
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (isNaN(hours) || isNaN(mins) || hours < 0 || hours > 23 || mins < 0 || mins > 59) {
    return '';
  }
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
};

const formatShift = (s: {
  id: string;
  key: string;
  name: string;
  startTime: string;
  endTime: string;
  sortOrder: number;
}) => ({
  id: s.id,
  key: s.key,
  name: s.name,
  startTime: s.startTime,
  endTime: s.endTime,
  sortOrder: s.sortOrder,
});

export const ensureDefaultShifts = async () => {
  let shifts = await prisma.shift.findMany({
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  if (shifts.length === 0) {
    await prisma.$transaction(
      DEFAULT_SHIFTS.map((s) =>
        prisma.shift.upsert({
          where: { key: s.key },
          update: {},
          create: {
            key: s.key,
            name: s.name,
            startTime: s.startTime,
            endTime: s.endTime,
            sortOrder: s.sortOrder,
          },
        }),
      ),
    );
    shifts = await prisma.shift.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  return shifts;
};

/**
 * GET /api/v1/admin/shifts
 */
export const getShifts = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const shifts = await ensureDefaultShifts();
    res.status(200).json({
      success: true,
      data: shifts.map(formatShift),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/v1/admin/shifts/:id
 */
export const updateShift = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id || '').trim();
    const { name, startTime, endTime } = req.body || {};

    const trimmedName = String(name ?? '').trim();
    if (!trimmedName) {
      return res.status(400).json({ success: false, message: 'Shift name is required.' });
    }

    const normStart = normalizeTimeHHmm(startTime ?? req.body?.start_time);
    const normEnd = normalizeTimeHHmm(endTime ?? req.body?.end_time);
    if (!normStart || !normEnd) {
      return res.status(400).json({
        success: false,
        message: 'Valid startTime and endTime in HH:mm format are required.',
      });
    }

    if (normStart === normEnd) {
      return res.status(400).json({
        success: false,
        message: 'End time must differ from start time.',
      });
    }

    const existing = await prisma.shift.findFirst({
      where: {
        OR: [{ id }, { key: id }],
      },
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: 'Shift not found.' });
    }

    const otherShifts = await prisma.shift.findMany({
      where: { id: { not: existing.id } },
      select: { name: true },
    });

    const hasDuplicate = otherShifts.some(
      (s) => s.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    );
    if (hasDuplicate) {
      return res.status(409).json({ success: false, message: 'Shift names must be unique.' });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.shift.update({
        where: { id: existing.id },
        data: {
          name: trimmedName,
          startTime: normStart,
          endTime: normEnd,
        },
      });

      if (existing.name !== trimmedName) {
        await tx.workerProfile.updateMany({
          where: { shift: { equals: existing.name, mode: 'insensitive' } },
          data: { shift: trimmedName },
        });
      }

      return saved;
    });

    res.status(200).json({
      success: true,
      message: 'Shift updated successfully.',
      data: formatShift(updated),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/v1/admin/shifts
 */
export const updateShifts = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawShifts = Array.isArray(req.body?.shifts)
      ? req.body.shifts
      : Array.isArray(req.body)
        ? req.body
        : null;

    if (!rawShifts || rawShifts.length === 0 || rawShifts.length > 3) {
      return res.status(400).json({
        success: false,
        message: 'Provide between 1 and 3 shifts.',
      });
    }

    const normalized: Array<{
      id?: string;
      key?: string;
      name: string;
      startTime: string;
      endTime: string;
      sortOrder: number;
    }> = [];

    const seenNames = new Set<string>();

    for (let i = 0; i < rawShifts.length; i++) {
      const item = rawShifts[i] || {};
      const trimmedName = String(item.name ?? item.shiftName ?? '').trim();
      if (!trimmedName) {
        return res.status(400).json({
          success: false,
          message: `Shift ${i + 1}: Shift name is required.`,
        });
      }

      const lowerName = trimmedName.toLowerCase();
      if (seenNames.has(lowerName)) {
        return res.status(400).json({
          success: false,
          message: 'Shift names must be unique.',
        });
      }
      seenNames.add(lowerName);

      const normStart = normalizeTimeHHmm(item.startTime ?? item.start_time);
      const normEnd = normalizeTimeHHmm(item.endTime ?? item.end_time);
      if (!normStart || !normEnd) {
        return res.status(400).json({
          success: false,
          message: `Shift "${trimmedName}": Valid startTime and endTime in HH:mm format are required.`,
        });
      }

      if (normStart === normEnd) {
        return res.status(400).json({
          success: false,
          message: `Shift "${trimmedName}": End time must differ from start time.`,
        });
      }

      normalized.push({
        id: item.id ? String(item.id).trim() : undefined,
        key: item.key ? String(item.key).trim() : undefined,
        name: trimmedName,
        startTime: normStart,
        endTime: normEnd,
        sortOrder: i + 1,
      });
    }

    const existingShifts = await prisma.shift.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const matchedIds = new Set<string>();
    const assignments = normalized.map((item, idx) => {
      let target = item.id
        ? existingShifts.find((s) => s.id === item.id && !matchedIds.has(s.id))
        : undefined;

      if (!target && item.key) {
        target = existingShifts.find((s) => s.key === item.key && !matchedIds.has(s.id));
      }

      if (!target && existingShifts[idx] && !matchedIds.has(existingShifts[idx].id)) {
        target = existingShifts[idx];
      }

      if (target) {
        matchedIds.add(target.id);
      }

      return { item, target, idx };
    });

    const unmatchedExisting = existingShifts.filter((s) => !matchedIds.has(s.id));
    for (const u of unmatchedExisting) {
      if (seenNames.has(u.name.trim().toLowerCase())) {
        return res.status(409).json({
          success: false,
          message: 'Shift names must be unique.',
        });
      }
    }

    const savedShifts = await prisma.$transaction(async (tx) => {
      const workerRenameOps: Array<{ workerIds: string[]; newName: string }> = [];

      for (const { item, target } of assignments) {
        if (target && target.name !== item.name) {
          const matchingWorkers = await tx.workerProfile.findMany({
            where: { shift: { equals: target.name, mode: 'insensitive' } },
            select: { id: true },
          });
          if (matchingWorkers.length > 0) {
            workerRenameOps.push({
              workerIds: matchingWorkers.map((w) => w.id),
              newName: item.name,
            });
          }
        }
      }

      const usedKeys = new Set(existingShifts.map((s) => s.key));

      for (const { item, target, idx } of assignments) {
        if (target) {
          await tx.shift.update({
            where: { id: target.id },
            data: {
              name: item.name,
              startTime: item.startTime,
              endTime: item.endTime,
              sortOrder: item.sortOrder,
            },
          });
        } else {
          let newKey = item.key || `shift_${idx + 1}`;
          if (usedKeys.has(newKey)) {
            newKey = `shift_${idx + 1}_${Date.now()}`;
          }
          usedKeys.add(newKey);

          await tx.shift.create({
            data: {
              key: newKey,
              name: item.name,
              startTime: item.startTime,
              endTime: item.endTime,
              sortOrder: item.sortOrder,
            },
          });
        }
      }

      for (const op of workerRenameOps) {
        await tx.workerProfile.updateMany({
          where: { id: { in: op.workerIds } },
          data: { shift: op.newName },
        });
      }

      return tx.shift.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    });

    res.status(200).json({
      success: true,
      message: 'Shifts saved successfully.',
      data: savedShifts.map(formatShift),
    });
  } catch (error) {
    next(error);
  }
};
