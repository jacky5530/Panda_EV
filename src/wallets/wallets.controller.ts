import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateWalletDto } from './dto/create-wallet.dto';
import { WalletEntryDto } from './dto/wallet-entry.dto';
import { WalletsService } from './wallets.service';

@ApiTags('Wallets')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid token' })
@UseGuards(JwtAuthGuard) // every wallet endpoint needs a JWT
@Controller('wallets')
export class WalletsController {
  constructor(private readonly wallets: WalletsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a wallet (balance 0) for a user' })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiConflictResponse({ description: 'This user already has a wallet' })
  create(@Body() dto: CreateWalletDto) {
    return this.wallets.create(dto.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Balance + the 20 newest transactions' })
  @ApiBadRequestResponse({ description: 'id is not a UUID' })
  @ApiNotFoundResponse({ description: 'Wallet not found' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.wallets.findOne(id);
  }

  @Post(':id/topup')
  @ApiOperation({ summary: 'Add money (idempotent by referenceId)' })
  @ApiBadRequestResponse({ description: 'Invalid id or body' })
  @ApiNotFoundResponse({ description: 'Wallet not found' })
  @ApiConflictResponse({
    description: 'referenceId reused for a different request, or limit reached',
  })
  topup(@Param('id', ParseUUIDPipe) id: string, @Body() dto: WalletEntryDto) {
    return this.wallets.topup(id, dto);
  }

  @Post(':id/charge')
  @ApiOperation({ summary: 'Take money (idempotent by referenceId)' })
  @ApiBadRequestResponse({ description: 'Invalid id or body' })
  @ApiNotFoundResponse({ description: 'Wallet not found' })
  @ApiConflictResponse({
    description: 'Insufficient balance, or referenceId reused differently',
  })
  charge(@Param('id', ParseUUIDPipe) id: string, @Body() dto: WalletEntryDto) {
    return this.wallets.charge(id, dto);
  }
}
