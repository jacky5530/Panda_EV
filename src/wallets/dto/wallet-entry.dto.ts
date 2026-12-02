import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Body for both POST /wallets/:id/topup and POST /wallets/:id/charge. */
export class WalletEntryDto {
  @ApiProperty({
    description: 'Whole kip (LAK). No decimals.',
    example: 50000,
    minimum: 1,
    maximum: 10_000_000,
  })
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  amount: number;

  @ApiProperty({
    description:
      'Idempotency key. Sending the same referenceId again never moves money twice.',
    example: 'topup-001',
    maxLength: 100,
  })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'referenceId must not be blank' })
  @MaxLength(100)
  referenceId: string;
}
