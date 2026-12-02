import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateStationDto } from './dto/create-station.dto';
import { UpdateStationDto } from './dto/update-station.dto';

/** Prisma error code for "record to update/delete not found". */
const RECORD_NOT_FOUND = 'P2025';
/** Prisma error code for "foreign key constraint failed". */
const FOREIGN_KEY_FAILED = 'P2003';

interface DecimalLike {
  toNumber(): number;
}

/** Prisma returns Decimal objects; the API should return plain numbers. */
function toResponse<
  T extends { latitude: DecimalLike; longitude: DecimalLike },
>(station: T) {
  return {
    ...station,
    latitude: station.latitude.toNumber(),
    longitude: station.longitude.toNumber(),
  };
}

@Injectable()
export class StationsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    const stations = await this.prisma.station.findMany({
      include: { connectors: true },
      orderBy: { createdAt: 'asc' },
    });
    return stations.map(toResponse);
  }

  async findOne(id: string) {
    const station = await this.prisma.station.findUnique({
      where: { id },
      include: { connectors: true },
    });
    if (!station) throw this.notFound(id);
    return toResponse(station);
  }

  async create(dto: CreateStationDto) {
    const station = await this.prisma.station.create({
      data: dto,
      include: { connectors: true },
    });
    return toResponse(station);
  }

  async update(id: string, dto: UpdateStationDto) {
    try {
      const station = await this.prisma.station.update({
        where: { id },
        data: dto,
        include: { connectors: true },
      });
      return toResponse(station);
    } catch (e) {
      throw this.mapError(e, id);
    }
  }

  async remove(id: string): Promise<void> {
    const station = await this.prisma.station.findUnique({
      where: { id },
      select: { _count: { select: { connectors: true } } },
    });
    if (!station) throw this.notFound(id);
    if (station._count.connectors > 0) throw this.hasConnectors(id);

    try {
      await this.prisma.station.delete({ where: { id } });
    } catch (e) {
      // The database (onDelete: Restrict) is the last line of defence if a
      // connector was added between our check and the delete.
      if (this.codeOf(e) === FOREIGN_KEY_FAILED) throw this.hasConnectors(id);
      throw this.mapError(e, id);
    }
  }

  private hasConnectors(id: string) {
    return new ConflictException(
      `Station ${id} still has connectors; remove them before deleting the station`,
    );
  }

  private codeOf(e: unknown) {
    return (e as { code?: string } | null)?.code;
  }

  private notFound(id: string) {
    return new NotFoundException(`Station ${id} not found`);
  }

  private mapError(e: unknown, id: string) {
    return this.codeOf(e) === RECORD_NOT_FOUND ? this.notFound(id) : e;
  }
}
