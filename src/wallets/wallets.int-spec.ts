/**
 * INTEGRATION TEST — talks to the REAL Postgres from docker-compose.
 *
 *   npm run db:up && npm run prisma:migrate
 *   npm run test:int
 *
 * Not part of `npm test` (and not run in CI: CI has no database).
 * Every wallet it creates is deleted again; other data is never touched.
 *
 * Optional demo of the WRONG way to write it ("read first, then update"):
 *   PowerShell:  $env:RUN_NAIVE_DEMO=1; npm run test:int
 */
import 'dotenv/config';
import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { WalletsService } from './wallets.service';

/** Safety rule #1: only ever run against a database on this computer. */
function assertLocalDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url)
    throw new Error('DATABASE_URL is not set (copy .env.example to .env)');
  const host = new URL(url).hostname;
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing to run integration tests against "${host}"`);
  }
}

describe('Wallet money rules (real Postgres)', () => {
  let prisma: PrismaService;
  let service: WalletsService;
  const createdWalletIds: string[] = [];

  /** A fresh wallet funded through the real API path (so the ledger is consistent). */
  async function newWallet(balance: number) {
    const wallet = await service.create(`int-test-${randomUUID()}`);
    createdWalletIds.push(wallet.id);
    if (balance > 0) {
      await service.topup(wallet.id, {
        amount: balance,
        referenceId: `seed-${randomUUID()}`,
      });
    }
    return wallet.id;
  }

  const balanceOf = async (id: string) =>
    (await prisma.wallet.findUniqueOrThrow({ where: { id } })).balance;

  beforeAll(() => {
    assertLocalDatabase();
    prisma = new PrismaService();
    service = new WalletsService(prisma);
  });

  afterAll(async () => {
    await prisma.walletTransaction.deleteMany({
      where: { walletId: { in: createdWalletIds } },
    });
    await prisma.wallet.deleteMany({ where: { id: { in: createdWalletIds } } });
    await prisma.onModuleDestroy();
  });

  it('10 parallel charges of 30,000 on 100,000 → exactly 3 succeed, 7 refused, balance 10,000', async () => {
    const id = await newWallet(100_000);

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        service.charge(id, { amount: 30_000, referenceId: `par-${id}-${i}` }),
      ),
    );

    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect(ok).toHaveLength(3);
    expect(refused).toHaveLength(7);
    refused.forEach((r) => expect(r.reason).toBeInstanceOf(ConflictException));

    expect(await balanceOf(id)).toBe(10_000);
    expect(
      await prisma.walletTransaction.count({
        where: { walletId: id, type: 'CHARGE' },
      }),
    ).toBe(3);
  });

  it('the same referenceId sent twice at once → money leaves only once', async () => {
    const id = await newWallet(100_000);
    const dto = { amount: 30_000, referenceId: `dup-${id}` };

    const [a, b] = await Promise.all([
      service.charge(id, dto),
      service.charge(id, dto),
    ]);

    expect(a.transaction.id).toBe(b.transaction.id); // both got the SAME result
    expect(await balanceOf(id)).toBe(70_000);
    expect(
      await prisma.walletTransaction.count({
        where: { referenceId: dto.referenceId },
      }),
    ).toBe(1);
  });

  it('a duplicate is a replay, not an error, even when the money is already gone', async () => {
    const id = await newWallet(30_000); // enough for exactly one charge
    const dto = { amount: 30_000, referenceId: `last-${id}` };

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => service.charge(id, dto)),
    );

    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await balanceOf(id)).toBe(0);
    expect(
      await prisma.walletTransaction.count({
        where: { walletId: id, type: 'CHARGE' },
      }),
    ).toBe(1);
  });

  it('a repeated topup (e.g. user pressed again after the network dropped) is added once', async () => {
    const id = await newWallet(0);
    const dto = { amount: 50_000, referenceId: `tp-${id}` };

    await Promise.all([
      service.topup(id, dto),
      service.topup(id, dto),
      service.topup(id, dto),
    ]);
    await service.topup(id, dto); // and once more, later

    expect(await balanceOf(id)).toBe(50_000);
  });

  it('balanceAfter of the newest ledger row equals the wallet balance', async () => {
    const id = await newWallet(100_000);
    await service.charge(id, { amount: 10_000, referenceId: `m1-${id}` });
    await service.topup(id, { amount: 5_000, referenceId: `m2-${id}` });
    await Promise.allSettled(
      [1, 2, 3, 4].map((i) =>
        service.charge(id, { amount: 20_000, referenceId: `m3-${id}-${i}` }),
      ),
    );

    const wallet = await service.findOne(id);
    expect(wallet.transactions[0].balanceAfter).toBe(wallet.balance);

    // The ledger explains the balance completely: sum(topups) - sum(charges).
    const rows = await prisma.walletTransaction.findMany({
      where: { walletId: id },
    });
    const sum = rows.reduce(
      (acc, r) => acc + (r.type === 'TOPUP' ? r.amount : -r.amount),
      0,
    );
    expect(sum).toBe(wallet.balance);
  });

  it('charging more than the balance changes nothing', async () => {
    const id = await newWallet(1_000);
    await expect(
      service.charge(id, { amount: 1_001, referenceId: `big-${id}` }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await balanceOf(id)).toBe(1_000);
  });

  it('the DATABASE itself refuses a negative balance (CHECK constraint)', async () => {
    const id = await newWallet(1_000);
    await expect(
      prisma.$executeRaw`UPDATE wallets SET balance = -1 WHERE id = ${id}::uuid`,
    ).rejects.toThrow();
    expect(await balanceOf(id)).toBe(1_000);
  });

  it('GET returns at most 20 transactions, newest first', async () => {
    const id = await newWallet(0);
    for (let i = 0; i < 22; i++) {
      await service.topup(id, { amount: 10, referenceId: `many-${id}-${i}` });
    }
    const wallet = await service.findOne(id);
    expect(wallet.transactions).toHaveLength(20);
    expect(wallet.transactions[0].balanceAfter).toBe(220);
  });
});

/**
 * DEMO — the WRONG way. It reads the balance, checks it in JavaScript, then
 * writes the new value. Run it to see what the real system must prevent.
 * It asserts the CORRECT outcome, so it is expected to FAIL.
 */
(process.env.RUN_NAIVE_DEMO ? describe : describe.skip)(
  'NAIVE read-then-update (expected to fail)',
  () => {
    it('10 parallel charges of 30,000 on 100,000', async () => {
      assertLocalDatabase();
      const prisma = new PrismaService();
      const wallet = await prisma.wallet.create({
        data: { userId: `naive-${randomUUID()}`, balance: 100_000 },
      });
      try {
        const naiveCharge = async () => {
          const w = await prisma.wallet.findUniqueOrThrow({
            where: { id: wallet.id },
          });
          if (w.balance < 30_000) return false;
          // (time passes here — other requests read the same old balance)
          await prisma.wallet.update({
            where: { id: wallet.id },
            data: { balance: w.balance - 30_000 },
          });
          return true;
        };
        const results = await Promise.all(
          Array.from({ length: 10 }, naiveCharge),
        );
        const paid = results.filter(Boolean).length;
        const final = (
          await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } })
        ).balance;
        console.log(
          `NAIVE: ${paid} charges "succeeded", final balance = ${final}`,
        );
        expect(paid).toBe(3);
        expect(final).toBe(10_000);
      } finally {
        await prisma.wallet.delete({ where: { id: wallet.id } });
        await prisma.onModuleDestroy();
      }
    });
  },
);
