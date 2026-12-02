import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { AuthModule } from '../auth/auth.module';
import { PrismaService } from '../prisma/prisma.service';
import { StationsController } from './stations.controller';
import { StationsService } from './stations.service';

/** HTTP-level test: real controller + guard + validation, fake database. */
const ID = '11111111-1111-4111-8111-111111111111';
const dec = (n: number) => ({ toNumber: () => n });
const row = {
  id: ID,
  name: 'FAKE Station A',
  address: null,
  latitude: dec(17.97),
  longitude: dec(102.63),
  connectors: [],
};

describe('Stations HTTP', () => {
  let app: INestApplication;
  let token: string;
  const http = () => request(app.getHttpServer() as App);
  const station = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret'; // the app has no default secret
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [StationsController],
      providers: [
        StationsService,
        { provide: PrismaService, useValue: { station } },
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

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const valid = { name: 'FAKE Station D', latitude: 17.9, longitude: 102.6 };

  it('login: 200 with token, 401 with wrong password, 400 with empty body', async () => {
    expect(token).toEqual(expect.any(String));
    await http()
      .post('/auth/login')
      .send({ username: 'intern', password: 'x' })
      .expect(401);
    await http().post('/auth/login').send({}).expect(400);
  });

  it('GET /stations is public', async () => {
    station.findMany.mockResolvedValue([row]);
    const res = await http().get('/stations').expect(200);
    const body = res.body as Array<{ latitude: number }>;
    expect(body[0].latitude).toBe(17.97);
  });

  it('GET /stations/:id → 200, 404 when missing, 400 when not a UUID', async () => {
    station.findUnique.mockResolvedValueOnce(row);
    await http().get(`/stations/${ID}`).expect(200);
    station.findUnique.mockResolvedValueOnce(null);
    await http().get(`/stations/${ID}`).expect(404);
    await http().get('/stations/abc').expect(400);
  });

  it('POST/PATCH/DELETE without a token → 401', async () => {
    await http().post('/stations').send(valid).expect(401);
    await http().patch(`/stations/${ID}`).send({}).expect(401);
    await http().delete(`/stations/${ID}`).expect(401);
    await http()
      .post('/stations')
      .set('Authorization', 'Bearer garbage')
      .send(valid)
      .expect(401);
  });

  it('POST with a token → 201; invalid data → 400', async () => {
    station.create.mockResolvedValue(row);
    await http().post('/stations').set(auth()).send(valid).expect(201);
    for (const bad of [
      { ...valid, name: '' },
      { ...valid, name: '   ' },
      { ...valid, latitude: 91 },
      { ...valid, latitude: -90.5 },
      { ...valid, longitude: 181 },
      { ...valid, latitude: 'abc' },
      { latitude: 1, longitude: 1 },
    ]) {
      await http().post('/stations').set(auth()).send(bad).expect(400);
    }
    expect(station.create).toHaveBeenCalledTimes(1);
  });

  it('PATCH → 200, 404 when missing, 400 on invalid data', async () => {
    station.update.mockResolvedValueOnce(row);
    await http()
      .patch(`/stations/${ID}`)
      .set(auth())
      .send({ name: 'FAKE X' })
      .expect(200);
    station.update.mockRejectedValueOnce({ code: 'P2025' });
    await http()
      .patch(`/stations/${ID}`)
      .set(auth())
      .send({ name: 'FAKE X' })
      .expect(404);
    await http()
      .patch(`/stations/${ID}`)
      .set(auth())
      .send({ latitude: 200 })
      .expect(400);
  });

  it('DELETE → 204, 404 when missing, 409 while connectors exist', async () => {
    station.findUnique.mockResolvedValueOnce({ _count: { connectors: 0 } });
    station.delete.mockResolvedValueOnce(row);
    await http().delete(`/stations/${ID}`).set(auth()).expect(204);

    station.findUnique.mockResolvedValueOnce(null);
    await http().delete(`/stations/${ID}`).set(auth()).expect(404);

    station.findUnique.mockResolvedValueOnce({ _count: { connectors: 3 } });
    await http().delete(`/stations/${ID}`).set(auth()).expect(409);
    expect(station.delete).toHaveBeenCalledTimes(1);
  });
});
