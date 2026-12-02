import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { AuthModule } from '../auth/auth.module';
import { PrismaService } from '../prisma/prisma.service';
import { WalletsController } from './wallets.controller';
import { WalletsService } from './wallets.service';

/** HTTP-level test: real controller + guard + validation, fake service. */
const ID = '22222222-2222-4222-8222-222222222222';

describe('Wallets HTTP', () => {
  let app: INestApplication;
  let token: string;
  const http = () => request(app.getHttpServer() as App);
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const service = {
    create: jest.fn(),
    findOne: jest.fn(),
    topup: jest.fn(),
    charge: jest.fn(),
  };
  const ok = { amount: 50_000, referenceId: 'topup-001' };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret';
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [WalletsController],
      providers: [
        { provide: WalletsService, useValue: service },
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    const res = await http()
      .post('/auth/login')
      .send({ username: 'intern', password: 'intern' });
    token = (res.body as { access_token: string }).access_token;
  });

  afterAll(() => app.close());
  beforeEach(() => jest.resetAllMocks());

  it('every wallet endpoint needs a JWT → 401', async () => {
    await http().post('/wallets').send({ userId: 'u' }).expect(401);
    await http().get(`/wallets/${ID}`).expect(401);
    await http().post(`/wallets/${ID}/topup`).send(ok).expect(401);
    await http().post(`/wallets/${ID}/charge`).send(ok).expect(401);
    expect(service.topup).not.toHaveBeenCalled();
  });

  it('POST /wallets → 201; blank or missing userId → 400', async () => {
    service.create.mockResolvedValue({ id: ID, balance: 0 });
    await http()
      .post('/wallets')
      .set(auth())
      .send({ userId: 'fake-user-1' })
      .expect(201);
    await http().post('/wallets').set(auth()).send({ userId: '' }).expect(400);
    await http()
      .post('/wallets')
      .set(auth())
      .send({ userId: '  ' })
      .expect(400);
    await http().post('/wallets').set(auth()).send({}).expect(400);
  });

  it('GET /wallets/:id → 200; id that is not a UUID → 400', async () => {
    service.findOne.mockResolvedValue({ id: ID, balance: 0, transactions: [] });
    await http().get(`/wallets/${ID}`).set(auth()).expect(200);
    await http().get('/wallets/abc').set(auth()).expect(400);
  });

  it.each(['topup', 'charge'])(
    'POST /wallets/:id/%s → 201 with a valid body',
    async (op) => {
      service[op as 'topup' | 'charge'].mockResolvedValue({ balance: 1 });
      await http()
        .post(`/wallets/${ID}/${op}`)
        .set(auth())
        .send(ok)
        .expect(201);
    },
  );

  it.each([
    ['amount 0', { ...ok, amount: 0 }],
    ['negative amount', { ...ok, amount: -5 }],
    ['decimal amount', { ...ok, amount: 1.5 }],
    ['amount as text', { ...ok, amount: '100' }],
    ['amount above 10,000,000', { ...ok, amount: 10_000_001 }],
    ['missing amount', { referenceId: 'r' }],
    ['empty referenceId', { ...ok, referenceId: '' }],
    ['blank referenceId', { ...ok, referenceId: '   ' }],
    ['referenceId over 100 chars', { ...ok, referenceId: 'x'.repeat(101) }],
    ['missing referenceId', { amount: 10 }],
  ])('invalid body (%s) → 400', async (_name, body) => {
    await http()
      .post(`/wallets/${ID}/charge`)
      .set(auth())
      .send(body)
      .expect(400);
    await http()
      .post(`/wallets/${ID}/topup`)
      .set(auth())
      .send(body)
      .expect(400);
    expect(service.charge).not.toHaveBeenCalled();
    expect(service.topup).not.toHaveBeenCalled();
  });

  it('accepts the exact limits: amount 1 and 10,000,000, referenceId of 100 chars', async () => {
    service.charge.mockResolvedValue({ balance: 0 });
    for (const body of [
      { amount: 1, referenceId: 'r' },
      { amount: 10_000_000, referenceId: 'x'.repeat(100) },
    ]) {
      await http()
        .post(`/wallets/${ID}/charge`)
        .set(auth())
        .send(body)
        .expect(201);
    }
  });
});
