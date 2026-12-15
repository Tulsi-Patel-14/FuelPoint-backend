import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Sample advertisements so the bottom ticker has something to show.
// Safe to re-run: existing sample ads (matched by title) are updated, not duplicated.
const SAMPLES = [
  { title: 'Weekend Offer', description: '5% extra discount on Diesel every Saturday & Sunday', displayOrder: 1, audience: 'ALL' as const },
  { title: 'Refer & Earn', description: 'Invite a friend and both get bonus fuel savings', displayOrder: 2, audience: 'CUSTOMER' as const },
  { title: 'Staff Notice', description: 'New shift schedule is live from Monday', displayOrder: 3, audience: 'WORKER' as const },
  { title: 'Admin Tip', description: 'Review the weekly discount report every Monday', displayOrder: 4, audience: 'ADMIN' as const },
];

async function main() {
  for (const ad of SAMPLES) {
    const existing = await prisma.advertisement.findFirst({ where: { title: ad.title } });
    if (existing) {
      await prisma.advertisement.update({ where: { id: existing.id }, data: { ...ad, active: true } });
    } else {
      await prisma.advertisement.create({ data: { ...ad, mediaType: 'IMAGE', active: true } });
    }
  }
  console.log(`Seeded ${SAMPLES.length} sample advertisements.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
