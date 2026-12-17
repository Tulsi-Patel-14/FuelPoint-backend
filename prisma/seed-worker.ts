import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const WORKER_MOBILE = process.env.SEED_WORKER_MOBILE || '9999900001';
const CUSTOMER_MOBILE = process.env.SEED_CUSTOMER_MOBILE || '9999900002';
const WORKER_PASSWORD = process.env.SEED_WORKER_PASSWORD || 'password123';

async function main() {
  const station = await prisma.station.upsert({
    where: { id: 'test-station' },
    update: {},
    create: {
      id: 'test-station',
      name: 'Nayara Main Station',
      latitude: 19.076,
      longitude: 72.8777,
    },
  });

  const group = await prisma.group.upsert({
    where: { id: 'default-group' },
    update: {},
    create: { id: 'default-group', name: 'Standard Customer', discountPercent: 2, isDefault: true },
  });

  // Worker (ACTIVE, password login: mobile + password)
  const passwordHash = await bcrypt.hash(WORKER_PASSWORD, 10);
  const workerUser = await prisma.user.upsert({
    where: { mobile: WORKER_MOBILE },
    update: { role: 'WORKER', status: 'ACTIVE', password: passwordHash },
    create: { mobile: WORKER_MOBILE, role: 'WORKER', status: 'ACTIVE', password: passwordHash },
  });
  await prisma.workerProfile.upsert({
    where: { userId: workerUser.id },
    update: { stationId: station.id, isDeleted: false },
    create: {
      userId: workerUser.id,
      customId: 'WRK-TEST-001',
      fullName: 'Test Worker',
      shift: 'Morning',
      stationId: station.id,
    },
  });

  // Test customer (useful for scanning a QR from the worker app)
  const customerUser = await prisma.user.upsert({
    where: { mobile: CUSTOMER_MOBILE },
    update: { role: 'CUSTOMER', status: 'ACTIVE' },
    create: { mobile: CUSTOMER_MOBILE, role: 'CUSTOMER', status: 'ACTIVE' },
  });
  await prisma.customerProfile.upsert({
    where: { userId: customerUser.id },
    update: {},
    create: {
      userId: customerUser.id,
      customId: 'CUST-TEST-001',
      fullName: 'Test Customer',
      vehicle: 'MH01AB1234',
      groupId: group.id,
    },
  });

  console.log('\nSeeded:');
  console.log(`  Worker   mobile: ${WORKER_MOBILE}  password: ${WORKER_PASSWORD}`);
  console.log(`  Customer mobile: ${CUSTOMER_MOBILE}  (customId CUST-TEST-001)\n`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
