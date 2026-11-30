import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'intern' })
  @IsString()
  @IsNotEmpty()
  username: string;

  @ApiProperty({ example: 'intern123' })
  @IsString()
  @IsNotEmpty()
  password: string;
}
