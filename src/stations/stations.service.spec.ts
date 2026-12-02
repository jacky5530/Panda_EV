import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StationsService } from './stations.service';

const ID = '11111111-1111-4111-8111-111111111111';
const dec = (n: number) => ({ toNumber: () => n });
const row = (over = {}) => ({
  id: ID,
  name: 'FAKE Station A',
  address: null,
  latitude: dec(17.97),
  longitude: dec(102.63),
  connectors: [],
  ...over,
});

function setup() {
  const station = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
  const service = new StationsService({ station } as unknown as PrismaService);
  return { station, service };
}

describe('StationsService', () => {
  it('findAll returns stations with plain-number coordinates', async () => {
    const { station, service } = setup();
    station.findMany.mockResolvedValue([row()]);
    const result = await service.findAll();
    expect(result[0].latitude).toBe(17.97);
    expect(result[0].longitude).toBe(102.63);
  });

  it('findOne returns the station', async () => {
    const { station, service } = setup();
    station.findUnique.mockResolvedValue(row());
    await expect(service.findOne(ID)).resolves.toMatchObject({ id: ID });
  });

  it('findOne throws NotFoundException when missing', async () => {
    const { station, service } = setup();
    station.findUnique.mockResolvedValue(null);
    await expect(service.findOne(ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('create passes the dto to Prisma', async () => {
    const { station, service } = setup();
    station.create.mockResolvedValue(row());
    const dto = { name: 'FAKE Station A', latitude: 17.97, longitude: 102.63 };
    await service.create(dto);
    expect(station.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: dto }),
    );
  });

  it('update returns the updated station', async () => {
    const { station, service } = setup();
    station.update.mockResolvedValue(row({ name: 'FAKE New' }));
    await expect(
      service.update(ID, { name: 'FAKE New' }),
    ).resolves.toMatchObject({ name: 'FAKE New' });
  });

  it('update maps Prisma P2025 to NotFoundException', async () => {
    const { station, service } = setup();
    station.update.mockRejectedValue({ code: 'P2025' });
    await expect(service.update(ID, { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('update rethrows unknown errors', async () => {
    const { station, service } = setup();
    const boom = new Error('db down');
    station.update.mockRejectedValue(boom);
    await expect(service.update(ID, { name: 'x' })).rejects.toBe(boom);
  });

  it('remove deletes a station that has no connectors', async () => {
    const { station, service } = setup();
    station.findUnique.mockResolvedValue({ _count: { connectors: 0 } });
    station.delete.mockResolvedValue(row());
    await expect(service.remove(ID)).resolves.toBeUndefined();
    expect(station.delete).toHaveBeenCalledWith({ where: { id: ID } });
  });

  it('remove throws NotFoundException when the station does not exist', async () => {
    const { station, service } = setup();
    station.findUnique.mockResolvedValue(null);
    await expect(service.remove(ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(station.delete).not.toHaveBeenCalled();
  });

  it('remove throws ConflictException (409) while connectors exist', async () => {
    const { station, service } = setup();
    station.findUnique.mockResolvedValue({ _count: { connectors: 2 } });
    await expect(service.remove(ID)).rejects.toBeInstanceOf(ConflictException);
    expect(station.delete).not.toHaveBeenCalled();
  });

  it('remove maps a foreign-key error (P2003) to 409 too', async () => {
    const { station, service } = setup();
    station.findUnique.mockResolvedValue({ _count: { connectors: 0 } });
    station.delete.mockRejectedValue({ code: 'P2003' });
    await expect(service.remove(ID)).rejects.toBeInstanceOf(ConflictException);
  });

  it('remove maps Prisma P2025 (deleted meanwhile) to NotFoundException', async () => {
    const { station, service } = setup();
    station.findUnique.mockResolvedValue({ _count: { connectors: 0 } });
    station.delete.mockRejectedValue({ code: 'P2025' });
    await expect(service.remove(ID)).rejects.toBeInstanceOf(NotFoundException);
  });
});
