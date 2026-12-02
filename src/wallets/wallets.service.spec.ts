import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_BALANCE, WalletsService } from './wallets.service';

const WALLET = '22222222-2222-4222-8222-222222222222';
const OTHER_WALLET = '33333333-3333-4333-8333-333333333333';

const ledger = (over = {}) => ({
  id: 'tx-1',
  walletId: WALLET,
  type: 'CHARGE',
  amount: 30_000,
  balanceAfter: 70_000,
  referenceId: 'ref-1',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
});

/** Fake Prisma: `tx` is what the code sees inside prisma.$transaction. */
function setup() {
  const tx = {
    wallet: { updateMany: jest.fn(), findUniqueOrThrow: jest.fn() },
    walletTransaction: { create: jest.fn() },
  };
  const prisma = {
    wallet: { create: jest.fn(), findUnique: jest.fn() },
    walletTransaction: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (t: typeof tx) => unknown) =>
    cb(tx),
  );
  const service = new WalletsService(prisma as unknown as PrismaService);
  return { tx, prisma, service };
}

const dto = { amount: 30_000, referenceId: 'ref-1' };

describe('WalletsService', () => {
  describe('create / findOne', () => {
    it('creates a wallet for a user', async () => {
      const { prisma, service } = setup();
      prisma.wallet.create.mockResolvedValue({ id: WALLET, balance: 0 });
      await expect(service.create('fake-user-1')).resolves.toMatchObject({
        balance: 0,
      });
      expect(prisma.wallet.create).toHaveBeenCalledWith({
        data: { userId: 'fake-user-1' },
      });
    });

    it('a second wallet for the same user → 409', async () => {
      const { prisma, service } = setup();
      prisma.wallet.create.mockRejectedValue({ code: 'P2002' });
      await expect(service.create('fake-user-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rethrows unknown errors when creating', async () => {
      const { prisma, service } = setup();
      const boom = new Error('db down');
      prisma.wallet.create.mockRejectedValue(boom);
      await expect(service.create('x')).rejects.toBe(boom);
    });

    it('findOne asks for the 20 newest transactions', async () => {
      const { prisma, service } = setup();
      prisma.wallet.findUnique.mockResolvedValue({
        id: WALLET,
        transactions: [],
      });
      await service.findOne(WALLET);
      expect(prisma.wallet.findUnique).toHaveBeenCalledWith({
        where: { id: WALLET },
        include: {
          transactions: {
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 20,
          },
        },
      });
    });

    it('findOne → 404 when the wallet does not exist', async () => {
      const { prisma, service } = setup();
      prisma.wallet.findUnique.mockResolvedValue(null);
      await expect(service.findOne(WALLET)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('topup', () => {
    it('adds money and records a TOPUP row in the same transaction', async () => {
      const { tx, prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(null);
      tx.wallet.updateMany.mockResolvedValue({ count: 1 });
      tx.wallet.findUniqueOrThrow.mockResolvedValue({ balance: 130_000 });
      tx.walletTransaction.create.mockResolvedValue(
        ledger({ type: 'TOPUP', balanceAfter: 130_000 }),
      );

      const result = await service.topup(WALLET, dto);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.wallet.updateMany).toHaveBeenCalledWith({
        where: { id: WALLET, balance: { lte: MAX_BALANCE - 30_000 } },
        data: { balance: { increment: 30_000 } },
      });
      expect(tx.walletTransaction.create).toHaveBeenCalledWith({
        data: {
          walletId: WALLET,
          type: 'TOPUP',
          amount: 30_000,
          balanceAfter: 130_000,
          referenceId: 'ref-1',
        },
      });
      expect(result.balance).toBe(130_000);
    });

    it('unknown wallet → 404', async () => {
      const { tx, prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(null);
      prisma.wallet.findUnique.mockResolvedValue(null);
      tx.wallet.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.topup(WALLET, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses a top-up that would pass the INTEGER limit → 409', async () => {
      const { tx, prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(null);
      prisma.wallet.findUnique.mockResolvedValue({ id: WALLET });
      tx.wallet.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.topup(WALLET, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('charge', () => {
    it('subtracts money with ONE conditional update and records a CHARGE row', async () => {
      const { tx, prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(null);
      tx.wallet.updateMany.mockResolvedValue({ count: 1 });
      tx.wallet.findUniqueOrThrow.mockResolvedValue({ balance: 70_000 });
      tx.walletTransaction.create.mockResolvedValue(ledger());

      const result = await service.charge(WALLET, dto);

      // The guard against a negative balance lives inside the UPDATE itself.
      expect(tx.wallet.updateMany).toHaveBeenCalledWith({
        where: { id: WALLET, balance: { gte: 30_000 } },
        data: { balance: { decrement: 30_000 } },
      });
      expect(result).toMatchObject({ balance: 70_000 });
      expect(result.transaction).toMatchObject({ type: 'CHARGE' });
    });

    it('not enough money → 409 and no ledger row', async () => {
      const { tx, prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(null);
      prisma.wallet.findUnique.mockResolvedValue({ id: WALLET });
      tx.wallet.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.charge(WALLET, dto)).rejects.toMatchObject({
        message: 'Insufficient balance',
      });
      expect(tx.walletTransaction.create).not.toHaveBeenCalled();
    });

    it('unknown wallet → 404', async () => {
      const { tx, prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(null);
      prisma.wallet.findUnique.mockResolvedValue(null);
      tx.wallet.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.charge(WALLET, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('rethrows unexpected database errors', async () => {
      const { tx, prisma, service } = setup();
      const boom = new Error('connection lost');
      prisma.walletTransaction.findUnique.mockResolvedValue(null);
      tx.wallet.updateMany.mockRejectedValue(boom);
      await expect(service.charge(WALLET, dto)).rejects.toBe(boom);
    });
  });

  describe('idempotency (same referenceId)', () => {
    it('a repeat returns the first result and never opens a transaction', async () => {
      const { prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(ledger());
      const result = await service.charge(WALLET, dto);
      expect(result).toEqual({ transaction: ledger(), balance: 70_000 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('losing a race (unique violation) returns the winner, not an error', async () => {
      const { prisma, service } = setup();
      prisma.walletTransaction.findUnique
        .mockResolvedValueOnce(null) // fast path: not there yet
        .mockResolvedValueOnce(ledger()); // after the race: the winner's row
      prisma.$transaction.mockRejectedValueOnce({ code: 'P2002' });
      await expect(service.charge(WALLET, dto)).resolves.toMatchObject({
        balance: 70_000,
      });
    });

    it('a repeat that now has no money left still returns the first result', async () => {
      const { tx, prisma, service } = setup();
      prisma.walletTransaction.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(ledger());
      tx.wallet.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.charge(WALLET, dto)).resolves.toMatchObject({
        balance: 70_000,
      });
    });

    it('same referenceId but a different amount → 409', async () => {
      const { prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(ledger());
      await expect(
        service.charge(WALLET, { ...dto, amount: 99 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('same referenceId used on another wallet → 409', async () => {
      const { prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(ledger());
      await expect(service.charge(OTHER_WALLET, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('same referenceId but TOPUP instead of CHARGE → 409', async () => {
      const { prisma, service } = setup();
      prisma.walletTransaction.findUnique.mockResolvedValue(ledger());
      await expect(service.topup(WALLET, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });
});
