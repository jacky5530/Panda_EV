import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class CreateWalletDto {
  @ApiProperty({ example: 'fake-user-1', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'userId must not be blank' })
  @MaxLength(100)
  userId: string;
}
