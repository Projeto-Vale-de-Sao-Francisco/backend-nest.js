import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'roles';
export type UserRole = 'ADMIN' | 'PROPRIETARIO' | 'PRODUTOR' | 'AGRONOMO' | 'COMUM';

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
