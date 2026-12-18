import { PrismaClient, FuelType, PaymentMode, Role, AccountStatus } from '@prisma/client';
import bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'Admin@123';
const WORKER_PASSWORD = process.env.SEED_WORKER_PASSWORD || 'password123';
const INCLUDE_SAMPLE_DATA = process.env.SEED_SAMPLE_DATA !== 'false';

// Helper to avoid unique constraint collisions if a user already has a different customId from earlier runs
async function safeCustomerCustomId(preferred: string, userId: string): Promise<string | undefined> {
  const existingForUser = await prisma.customerProfile.findUnique({ where: { userId } });
  if (existingForUser?.customId) return undefined;
  const taken = await prisma.customerProfile.findUnique({ where: { customId: preferred } });
  return taken ? undefined : preferred;
}

async function safeWorkerCustomId(preferred: string, userId: string): Promise<string | undefined> {
  const existingForUser = await prisma.workerProfile.findUnique({ where: { userId } });
  if (existingForUser?.customId) return undefined;
  const taken = await prisma.workerProfile.findUnique({ where: { customId: preferred } });
  return taken ? undefined : preferred;
}

async function safeTransactionCustomId(preferred: string, idempotencyKey: string): Promise<string | undefined> {
  const existingTx = await prisma.transaction.findUnique({ where: { idempotencyKey } });
  if (existingTx?.customId) return undefined;
  const taken = await prisma.transaction.findUnique({ where: { customId: preferred } });
  return taken ? undefined : preferred;
}

// ---------------------------------------------------------------------------
// 1. Core Configuration (Groups, Stations, Shifts)
// ---------------------------------------------------------------------------
async function seedCore() {
  const groups = [
    {
      id: 'default-group',
      name: 'Standard Customer',
      discountPercent: 2,
      description: 'Default group assigned to newly registered customers.',
      isDefault: true,
      active: true,
      isDeleted: false,
    },
    {
      id: 'group-family',
      name: 'Family & Friends',
      discountPercent: 4,
      description: 'Preferred discount tier for family and friends.',
      isDefault: false,
      active: true,
      isDeleted: false,
    },
    {
      id: 'group-vip',
      name: 'VIP Gold',
      discountPercent: 6,
      description: 'High-volume loyal fuel customers.',
      isDefault: false,
      active: true,
      isDeleted: false,
    },
    {
      id: 'group-corporate',
      name: 'Corporate Fleet',
      discountPercent: 5,
      description: 'Commercial and fleet vehicle accounts.',
      isDefault: false,
      active: true,
      isDeleted: false,
    },
  ];

  for (const g of groups) {
    await prisma.group.upsert({
      where: { id: g.id },
      update: {
        name: g.name,
        discountPercent: g.discountPercent,
        description: g.description,
        isDefault: g.isDefault,
        active: g.active,
        isDeleted: g.isDeleted,
      },
      create: g,
    });
  }

  const stations = [
    {
      id: 'test-station',
      name: 'Nayara Main Station',
      latitude: 19.076,
      longitude: 72.8777,
      radiusMeters: 150,
      active: true,
    },
    {
      id: 'station-highway',
      name: 'West Highway Express',
      latitude: 19.1136,
      longitude: 72.8697,
      radiusMeters: 200,
      active: true,
    },
  ];

  for (const st of stations) {
    await prisma.station.upsert({
      where: { id: st.id },
      update: {
        name: st.name,
        latitude: st.latitude,
        longitude: st.longitude,
        radiusMeters: st.radiusMeters,
        active: st.active,
      },
      create: st,
    });
  }

  const shifts = [
    { key: 'shift_1', name: 'Morning', startTime: '06:00', endTime: '14:00', sortOrder: 1 },
    { key: 'shift_2', name: 'Evening', startTime: '14:00', endTime: '22:00', sortOrder: 2 },
    { key: 'shift_3', name: 'Night', startTime: '22:00', endTime: '06:00', sortOrder: 3 },
  ];

  for (const s of shifts) {
    await prisma.shift.upsert({
      where: { key: s.key },
      update: { name: s.name, startTime: s.startTime, endTime: s.endTime, sortOrder: s.sortOrder },
      create: s,
    });
  }

  console.log(`  ✔ Groups (${groups.length}), Stations (${stations.length}), Shifts (${shifts.length})`);
}

// ---------------------------------------------------------------------------
// 2. Admin Accounts
// ---------------------------------------------------------------------------
async function seedAdmins() {
  const hashedPassword = await bcrypt.hash(ADMIN_PASSWORD, 10);

  const admins = [
    {
      email: 'admin@fuelpoint.in',
      role: Role.ADMIN,
      fullName: 'System Admin',
      location: 'Headquarters',
    },
    {
      email: 'rajesh.menon@fuelpoint.in',
      role: Role.SUPER_ADMIN,
      fullName: 'Rajesh Menon',
      location: 'Mumbai Central',
    },
  ];

  for (const a of admins) {
    const existing = await prisma.user.findUnique({
      where: { email: a.email },
      include: { adminProfile: true },
    });

    if (existing) {
      await prisma.user.update({
        where: { email: a.email },
        data: {
          password: hashedPassword,
          role: a.role,
          status: AccountStatus.ACTIVE,
          adminProfile: existing.adminProfile
            ? { update: { fullName: a.fullName, location: a.location } }
            : { create: { fullName: a.fullName, location: a.location } },
        },
      });
    } else {
      await prisma.user.create({
        data: {
          email: a.email,
          password: hashedPassword,
          role: a.role,
          status: AccountStatus.ACTIVE,
          adminProfile: {
            create: { fullName: a.fullName, location: a.location },
          },
        },
      });
    }
  }

  console.log(`  ✔ Admins (${admins.length}): admin@fuelpoint.in / ${ADMIN_PASSWORD}`);
}

// ---------------------------------------------------------------------------
// 3. Workers & Customers
// ---------------------------------------------------------------------------
async function seedUsers() {
  const workerPasswordHash = await bcrypt.hash(WORKER_PASSWORD, 10);

  const workerDefs = [
    {
      mobile: process.env.SEED_WORKER_MOBILE || '9999900001',
      preferredCustomId: 'Test001',
      fullName: 'Test Worker',
      shift: 'Morning',
      stationId: 'test-station',
      status: AccountStatus.ACTIVE,
    },
    {
      mobile: '9876500011',
      preferredCustomId: 'Ramesh002',
      fullName: 'Ramesh Kumar',
      shift: 'Evening',
      stationId: 'test-station',
      status: AccountStatus.ACTIVE,
    },
    {
      mobile: '9876500012',
      preferredCustomId: 'Vikram003',
      fullName: 'Vikram Singh',
      shift: 'Night',
      stationId: 'station-highway',
      status: AccountStatus.ACTIVE,
    },
  ];

  const workerProfiles: { id: string; userId: string; stationId: string; fullName: string }[] = [];

  for (const w of workerDefs) {
    const user = await prisma.user.upsert({
      where: { mobile: w.mobile },
      update: { role: Role.WORKER, status: w.status, password: workerPasswordHash },
      create: { mobile: w.mobile, role: Role.WORKER, status: w.status, password: workerPasswordHash },
    });

    const customId = await safeWorkerCustomId(w.preferredCustomId, user.id);
    const profile = await prisma.workerProfile.upsert({
      where: { userId: user.id },
      update: {
        fullName: w.fullName,
        shift: w.shift,
        stationId: w.stationId,
        isDeleted: false,
        ...(customId ? { customId } : {}),
      },
      create: {
        userId: user.id,
        customId: customId ?? undefined,
        fullName: w.fullName,
        shift: w.shift,
        stationId: w.stationId,
      },
    });
    workerProfiles.push({
      id: profile.id,
      userId: user.id,
      stationId: profile.stationId || w.stationId,
      fullName: profile.fullName,
    });
  }

  const customerDefs = [
    {
      mobile: process.env.SEED_CUSTOMER_MOBILE || '9999900002',
      preferredCustomId: 'cust001',
      fullName: 'Test Customer',
      vehicle: 'MH01AB1234',
      groupId: 'default-group',
      address: 'Andheri West, Mumbai',
    },
    {
      mobile: '9876500021',
      preferredCustomId: 'cust002',
      fullName: 'Aarav Sharma',
      vehicle: 'MH02CD5678',
      groupId: 'group-vip',
      address: 'Bandra East, Mumbai',
    },
    {
      mobile: '9876500022',
      preferredCustomId: 'cust003',
      fullName: 'Priya Patel',
      vehicle: 'MH03EF9012',
      groupId: 'group-family',
      address: 'Powai, Mumbai',
    },
    {
      mobile: '9876500023',
      preferredCustomId: 'cust004',
      fullName: 'Suresh Logistics',
      vehicle: 'MH04GH3456',
      groupId: 'group-corporate',
      address: 'Thane Industrial Estate',
    },
  ];

  const customerProfiles: {
    id: string;
    userId: string;
    fullName: string;
    groupId: string;
    discountPercent: number;
  }[] = [];

  for (const c of customerDefs) {
    const user = await prisma.user.upsert({
      where: { mobile: c.mobile },
      update: { role: Role.CUSTOMER, status: AccountStatus.ACTIVE },
      create: { mobile: c.mobile, role: Role.CUSTOMER, status: AccountStatus.ACTIVE },
    });

    const customId = await safeCustomerCustomId(c.preferredCustomId, user.id);
    const profile = await prisma.customerProfile.upsert({
      where: { userId: user.id },
      update: {
        fullName: c.fullName,
        vehicle: c.vehicle,
        groupId: c.groupId,
        address: c.address,
        isDeleted: false,
        ...(customId ? { customId } : {}),
      },
      create: {
        userId: user.id,
        customId: customId ?? undefined,
        fullName: c.fullName,
        vehicle: c.vehicle,
        groupId: c.groupId,
        address: c.address,
      },
      include: { group: true },
    });
    customerProfiles.push({
      id: profile.id,
      userId: user.id,
      fullName: profile.fullName,
      groupId: profile.groupId || c.groupId,
      discountPercent: profile.group?.discountPercent ?? 2,
    });
  }

  console.log(`  ✔ Workers (${workerProfiles.length}) & Customers (${customerProfiles.length})`);
  return { workerProfiles, customerProfiles };
}

// ---------------------------------------------------------------------------
// 4. QR Sessions & Sample Fuel Transactions
// ---------------------------------------------------------------------------
async function seedTransactionsAndQRSessions(
  workerProfiles: { id: string; userId: string; stationId: string; fullName: string }[],
  customerProfiles: { id: string; userId: string; fullName: string; discountPercent: number }[],
) {
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000);

  // One active QR session for immediate testing
  await prisma.qRSession.upsert({
    where: { token: 'SEED-QR-ACTIVE-001' },
    update: {
      customerId: customerProfiles[0].id,
      stationId: 'test-station',
      expiresAt: new Date(now + 24 * 60 * 60 * 1000),
      status: 'ACTIVE',
      consumedAt: null,
    },
    create: {
      id: 'seed-qr-active-001',
      token: 'SEED-QR-ACTIVE-001',
      customerId: customerProfiles[0].id,
      stationId: 'test-station',
      expiresAt: new Date(now + 24 * 60 * 60 * 1000),
      status: 'ACTIVE',
    },
  });

  const sampleTxns = [
    {
      idempotencyKey: 'seed-txn-001',
      preferredCustomId: 'TXN00001',
      qrToken: 'SEED-QR-USED-001',
      customer: customerProfiles[0],
      worker: workerProfiles[0],
      fuelType: FuelType.Petrol,
      paymentMode: PaymentMode.UPI,
      amount: 1500,
      pricePerLitre: 104,
      createdAt: hoursAgo(2),
    },
    {
      idempotencyKey: 'seed-txn-002',
      preferredCustomId: 'TXN00002',
      qrToken: 'SEED-QR-USED-002',
      customer: customerProfiles[1],
      worker: workerProfiles[0],
      fuelType: FuelType.Diesel,
      paymentMode: PaymentMode.Card,
      amount: 3200,
      pricePerLitre: 92,
      createdAt: hoursAgo(6),
    },
    {
      idempotencyKey: 'seed-txn-003',
      preferredCustomId: 'TXN00003',
      qrToken: 'SEED-QR-USED-003',
      customer: customerProfiles[2],
      worker: workerProfiles[1],
      fuelType: FuelType.CNG,
      paymentMode: PaymentMode.Cash,
      amount: 850,
      pricePerLitre: 76,
      createdAt: hoursAgo(24),
    },
    {
      idempotencyKey: 'seed-txn-004',
      preferredCustomId: 'TXN00004',
      qrToken: 'SEED-QR-USED-004',
      customer: customerProfiles[3],
      worker: workerProfiles[2],
      fuelType: FuelType.Diesel,
      paymentMode: PaymentMode.UPI,
      amount: 5000,
      pricePerLitre: 92,
      createdAt: hoursAgo(48),
    },
    {
      idempotencyKey: 'seed-txn-005',
      preferredCustomId: 'TXN00005',
      qrToken: 'SEED-QR-USED-005',
      customer: customerProfiles[0],
      worker: workerProfiles[1],
      fuelType: FuelType.Petrol,
      paymentMode: PaymentMode.Cash,
      amount: 2000,
      pricePerLitre: 104,
      createdAt: hoursAgo(72),
    },
  ];

  const createdTxnIds: string[] = [];

  for (const t of sampleTxns) {
    await prisma.qRSession.upsert({
      where: { token: t.qrToken },
      update: {
        customerId: t.customer.id,
        stationId: t.worker.stationId,
        status: 'COMPLETED',
        consumedAt: t.createdAt,
      },
      create: {
        token: t.qrToken,
        customerId: t.customer.id,
        stationId: t.worker.stationId,
        expiresAt: new Date(t.createdAt.getTime() + 15 * 60 * 1000),
        consumedAt: t.createdAt,
        status: 'COMPLETED',
        createdAt: t.createdAt,
      },
    });

    const discountPercent = t.customer.discountPercent;
    const discountAmount = Number(((t.amount * discountPercent) / 100).toFixed(2));
    const finalAmount = Number((t.amount - discountAmount).toFixed(2));
    const litres = Number((t.amount / t.pricePerLitre).toFixed(2));
    const customId = await safeTransactionCustomId(t.preferredCustomId, t.idempotencyKey);

    const txn = await prisma.transaction.upsert({
      where: { idempotencyKey: t.idempotencyKey },
      update: {
        fuelType: t.fuelType,
        paymentMode: t.paymentMode,
        litres,
        amount: t.amount,
        discountPercent,
        discountAmount,
        finalAmount,
        status: 'COMPLETED',
        ...(customId ? { customId } : {}),
      },
      create: {
        customId: customId ?? undefined,
        customerId: t.customer.id,
        workerId: t.worker.id,
        stationId: t.worker.stationId,
        fuelType: t.fuelType,
        paymentMode: t.paymentMode,
        litres,
        amount: t.amount,
        discountPercent,
        discountAmount,
        finalAmount,
        status: 'COMPLETED',
        idempotencyKey: t.idempotencyKey,
        createdAt: t.createdAt,
      },
    });

    createdTxnIds.push(txn.id);
  }

  // Keep worker scan counters aligned with actual completed transactions
  for (const w of workerProfiles) {
    const count = await prisma.transaction.count({ where: { workerId: w.id } });
    await prisma.workerProfile.update({
      where: { id: w.id },
      data: { scans: count },
    });
  }

  console.log(`  ✔ QR Sessions (${sampleTxns.length + 1}) & Transactions (${sampleTxns.length})`);
  return createdTxnIds;
}

// ---------------------------------------------------------------------------
// 5. Notifications (Admin Inbox + Customer + Worker)
// ---------------------------------------------------------------------------
async function seedNotifications(
  workerProfiles: { userId: string; fullName: string }[],
  customerProfiles: { id: string; userId: string; fullName: string }[],
  firstTransactionId: string,
) {
  const notifications = [
    {
      id: 'seed-notif-admin-001',
      userId: null,
      audience: 'ADMIN' as const,
      type: 'registration',
      title: 'New Customer Registered',
      message: `${customerProfiles[0].fullName} has registered on the app.`,
      data: { customerId: customerProfiles[0].id },
      read: false,
    },
    {
      id: 'seed-notif-admin-002',
      userId: null,
      audience: 'ADMIN' as const,
      type: 'system',
      title: 'Database Seeded',
      message: 'Initial stations, shifts, groups, and sample accounts are ready.',
      data: undefined,
      read: true,
    },
    {
      id: 'seed-notif-cust-001',
      userId: customerProfiles[0].userId,
      audience: 'USER' as const,
      type: 'TRANSACTION_COMPLETED',
      title: 'Fuel Discount Applied',
      message: 'Saved ₹30.00 on your ₹1500.00 Petrol fueling. Final payable: ₹1470.00.',
      data: { transactionId: firstTransactionId, customId: 'TXN00001' },
      actionType: 'VIEW_TRANSACTION',
      actions: [
        { id: 'VIEW_TRANSACTION', label: 'View Transaction', actionType: 'VIEW_TRANSACTION' },
        { id: 'VIEW_INVOICE', label: 'View Invoice', actionType: 'VIEW_INVOICE' },
      ],
      read: false,
    },
    {
      id: 'seed-notif-cust-002',
      userId: customerProfiles[0].userId,
      audience: 'USER' as const,
      type: 'announcement',
      title: 'Weekend Diesel Offer',
      message: 'Enjoy extra weekend savings at Nayara Main Station!',
      data: undefined,
      actionType: 'VIEW_DETAILS',
      actions: [{ id: 'VIEW_DETAILS', label: 'View Details', actionType: 'VIEW_DETAILS' }],
      read: false,
    },
    {
      id: 'seed-notif-worker-001',
      userId: workerProfiles[0].userId,
      audience: 'USER' as const,
      type: 'ADMIN_BROADCAST',
      title: 'Morning Shift Briefing',
      message: 'Please verify customer QR codes before applying group discounts.',
      data: undefined,
      actionType: 'VIEW_DETAILS',
      actions: [{ id: 'VIEW_DETAILS', label: 'View Details', actionType: 'VIEW_DETAILS' }],
      read: false,
    },
  ];

  for (const n of notifications) {
    await prisma.notification.upsert({
      where: { id: n.id },
      update: {
        title: n.title,
        message: n.message,
        type: n.type,
        audience: n.audience,
        actionType: n.actionType ?? null,
        actions: n.actions ?? undefined,
        data: n.data ?? undefined,
      },
      create: {
        id: n.id,
        userId: n.userId,
        audience: n.audience,
        type: n.type,
        title: n.title,
        message: n.message,
        data: n.data ?? undefined,
        actionType: n.actionType ?? null,
        actions: n.actions ?? undefined,
        read: n.read,
        deliveryStatus: 'SENT',
        sentAt: new Date(),
      },
    });
  }

  console.log(`  ✔ Notifications (${notifications.length})`);
}

// ---------------------------------------------------------------------------
// 6. Advertisements (Mobile Bottom Ticker Samples)
// ---------------------------------------------------------------------------
async function seedAdvertisements() {
  const ads = [
    {
      id: 'seed-ad-001',
      title: 'Weekend Offer',
      description: '5% extra discount on Diesel every Saturday & Sunday',
      displayOrder: 1,
      audience: 'ALL' as const,
    },
    {
      id: 'seed-ad-002',
      title: 'Refer & Earn',
      description: 'Invite a friend and both get bonus fuel savings',
      displayOrder: 2,
      audience: 'CUSTOMER' as const,
    },
    {
      id: 'seed-ad-003',
      title: 'Staff Notice',
      description: 'New shift schedule is live from Monday',
      displayOrder: 3,
      audience: 'WORKER' as const,
    },
  ];

  for (const ad of ads) {
    const existingByTitle = await prisma.advertisement.findFirst({
      where: { OR: [{ id: ad.id }, { title: ad.title }] },
    });

    if (existingByTitle) {
      await prisma.advertisement.update({
        where: { id: existingByTitle.id },
        data: {
          title: ad.title,
          description: ad.description,
          displayOrder: ad.displayOrder,
          audience: ad.audience,
          active: true,
        },
      });
    } else {
      await prisma.advertisement.create({
        data: {
          id: ad.id,
          title: ad.title,
          description: ad.description,
          displayOrder: ad.displayOrder,
          audience: ad.audience,
          mediaType: 'IMAGE',
          active: true,
        },
      });
    }
  }

  console.log(`  ✔ Advertisements (${ads.length})`);
}

// ---------------------------------------------------------------------------
// Master Entry
// ---------------------------------------------------------------------------
async function main() {
  console.log('\n🌱 Seeding database...');
  await seedCore();
  await seedAdmins();

  if (INCLUDE_SAMPLE_DATA) {
    const { workerProfiles, customerProfiles } = await seedUsers();
    const txnIds = await seedTransactionsAndQRSessions(workerProfiles, customerProfiles);
    await seedNotifications(workerProfiles, customerProfiles, txnIds[0]);
    await seedAdvertisements();
  } else {
    console.log('  ℹ Skipping sample users, transactions, notifications & ads (SEED_SAMPLE_DATA=false).');
  }

  console.log('\n✅ Database seeding completed successfully!');
  console.log('   Admin login : admin@fuelpoint.in / ' + ADMIN_PASSWORD);
  if (INCLUDE_SAMPLE_DATA) {
    console.log('   Worker login: ' + (process.env.SEED_WORKER_MOBILE || '9999900001') + ' / ' + WORKER_PASSWORD);
    console.log('   Customer    : ' + (process.env.SEED_CUSTOMER_MOBILE || '9999900002') + ' (OTP shown in backend console)\n');
  }
}

main()
  .catch((e) => {
    console.error('❌ Seeding failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
