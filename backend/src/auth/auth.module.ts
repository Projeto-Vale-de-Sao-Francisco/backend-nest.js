import { AuthorizationService } from './authorization.service.js';
import { PropertyGuard } from './guards/property.guard.js';
import { ClassifiedGuard } from './guards/classified.guard.js';
import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';
import { RolesGuard } from './guards/roles.guard.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { APP_GUARD } from '@nestjs/core';
import { VisitorController } from './visitor.controller.js';
import { VisitorService } from './visitor.service.js';
import { VisitorRateGuard } from './visitor-rate.guard.js';
import { VisitorBoundaryGuard } from './visitor-boundary.guard.js';

@Global()
@Module({
  imports: [
    ConfigModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: configService.get<string>('JWT_EXPIRES_IN', '1h') as never,
        },
      }),
    }),
  ],
  controllers: [AuthController, VisitorController],
  providers: [AuthService, JwtStrategy, JwtAuthGuard, RolesGuard, AuthorizationService, PropertyGuard, ClassifiedGuard,
    VisitorService, VisitorRateGuard, { provide: APP_GUARD, useClass: VisitorBoundaryGuard }],
  exports: [AuthService, JwtModule, PassportModule, JwtAuthGuard, RolesGuard, AuthorizationService, PropertyGuard, ClassifiedGuard],
})
export class AuthModule {}
