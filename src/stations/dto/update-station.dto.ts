import { PartialType } from '@nestjs/swagger';
import { CreateStationDto } from './create-station.dto';

/** PATCH: every field is optional, but the same rules apply to those sent. */
export class UpdateStationDto extends PartialType(CreateStationDto) {}
