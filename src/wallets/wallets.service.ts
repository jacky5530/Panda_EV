import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { WalletTransaction } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WalletEntryDto } from './dto/wallet-entry.dto';

type EntryType = 'TOPUP' | 'CHARGE';

/** Postgres INTEGER maximum. A top-up that would pass it must be refused. */
export const MAX_BALANCE = 2_147_483_647;

/** Prisma error code for "unique constraint failed". */
const UNIQUE_VIOLATION = 'P2002';

const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;

@Injectable()
export class WalletsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string) {
    try {
      return await this.prisma.wallet.create({ data: { userId } });
    } catch (e) {
      if (codeOf(e) === UNIQUE_VIOLATION) {
        throw new ConflictException(`User ${userId} already has a wallet`);
      }
      throw e;
    }
  }

  /** Wallet + its 20 newest ledger rows (newest first). */
  async findOne(id: string) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { id },
      include: {
        transactions: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 20,
        },
      },
    });
    if (!wallet) throw this.walletNotFound(id);
    return wallet;
  }

  topup(walletId: string, dto: WalletEntryDto) {
    return this.apply('TOPUP', walletId, dto);
  }

  charge(walletId: string, dto: WalletEntryDto) {
    return this.apply('CHARGE', walletId, dto);
  }

  /**
   * The one place where money moves. Three rules (see the week 3 brief):
   *
   * 1. Never negative: ONE conditional UPDATE (`... WHERE balance >= amount`).
   *    We never read the balance first and write it back, because two parallel
   *    requests would both read the old balance and both pay out of it.
   *    Postgres locks the row, so the second UPDATE waits, then re-checks the
   *    condition against the *new* balance.
   * 2. Money and ledger row move together: both writes are in one
   *    prisma.$transaction, so a failure rolls back both.
   * 3. Idempotent: referenceId is UNIQUE in the database. A repeat can never
   *    insert a second ledger row, so its transaction rolls back and we return
   *    the first result instead of an error.
   */
  private async apply(type: EntryType, walletId: string, dto: WalletEntryDto) {
    const { amount, referenceId } = dto;

    // Fast path: this referenceId was already processed.
    const seen = await this.prisma.walletTransaction.findUnique({
      where: { referenceId },
    });
    if (seen) return this.replay(seen, walletId, type, amount);

    try {
      const done = await this.prisma.$transaction(
        async (tx) => {
          const { count } = await tx.wallet.updateMany({
            where:
              type === 'CHARGE'
                ? { id: walletId, balance: { gte: amount } }
                : { id: walletId, balance: { lte: MAX_BALANCE - amount } },
            data: {
              balance:
                type === 'CHARGE'
                  ? { decrement: amount }
                  : { increment: amount },
            },
          });
          // 0 rows changed: wallet missing, not enough money, or limit reached.
          // Nothing was written yet, so there is nothing to roll back.
          if (count === 0) return null;

          // Safe to read now: our UPDATE holds the row lock until we commit.
          const { balance } = await tx.wallet.findUniqueOrThrow({
            where: { id: walletId },
            select: { balance: true },
          });
          const transaction = await tx.walletTransaction.create({
            data: {
              walletId,
              type,
              amount,
              balanceAfter: balance,
              referenceId,
            },
          });
          return { transaction, balance };
        },
        { maxWait: 10_000, timeout: 15_000 },
      );
      if (done) return done;
    } catch (e) {
      // Same referenceId won a race against us. Our whole transaction (including
      // the balance change) was rolled back, so nothing is charged twice.
      if (codeOf(e) !== UNIQUE_VIOLATION) throw e;
    }

    return this.explainNoChange(type, walletId, dto);
  }

  /** Nothing changed: was it a repeat request, a missing wallet, or no money? */
  private async explainNoChange(
    type: EntryType,
    walletId: string,
    { amount, referenceId }: WalletEntryDto,
  ) {
    const seen = await this.prisma.walletTransaction.findUnique({
      where: { referenceId },
    });
    if (seen) return this.replay(seen, walletId, type, amount);

    const wallet = await this.prisma.wallet.findUnique({
      where: { id: walletId },
      select: { id: true },
    });
    if (!wallet) throw this.walletNotFound(walletId);

    throw new ConflictException(
      type === 'CHARGE' ? 'Insufficient balance' : 'Balance limit exceeded',
    );
  }

  /** Same referenceId again: return the original result, do not move money. */
  private replay(
    seen: WalletTransaction,
    walletId: string,
    type: EntryType,
    amount: number,
  ) {
    const sameRequest =
      seen.walletId === walletId &&
      seen.type === type &&
      seen.amount === amount;
    if (!sameRequest) {
      throw new ConflictException(
        'referenceId was already used for a different request',
      );
    }
    return { transaction: seen, balance: seen.balanceAfter };
  }

  private walletNotFound(id: string) {
    return new NotFoundException(`Wallet ${id} not found`);
  }
}
