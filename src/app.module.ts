import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { StationsModule } from './stations/stations.module';
import { WalletsModule } from './wallets/wallets.module';

@Module({
  // WEEK 2+: add your modules here (StationsModule, WalletModule, ...)
  imports: [
    PrismaModule,
    HealthModule,
    AuthModule,
    StationsModule,
    WalletsModule,
  ],
})
export class AppModule {}
