import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  const defaultGroup = await prisma.group.upsert({
    where: { id: 'default-group' },
    update: {},
    create: {
      id: 'default-group',
      name: 'Standard Customer',
      discountPercent: 2,
      isDefault: true
    }
  });

  const station = await prisma.station.upsert({
    where: { id: 'test-station' },
    update: {},
    create: {
      id: 'test-station',
      name: 'Nayara Main Station',
      latitude: 19.0760,
      longitude: 72.8777
    }
  });

  const defaultShifts = [
    { key: 'shift_1', name: 'Morning', startTime: '06:00', endTime: '14:00', sortOrder: 1 },
    { key: 'shift_2', name: 'Evening', startTime: '14:00', endTime: '22:00', sortOrder: 2 },
    { key: 'shift_3', name: 'Night', startTime: '22:00', endTime: '06:00', sortOrder: 3 },
  ];

  for (const s of defaultShifts) {
    await prisma.shift.upsert({
      where: { key: s.key },
      update: {},
      create: s,
    });
  }
}

main().then(() => console.log('Seeded')).catch(console.error);

