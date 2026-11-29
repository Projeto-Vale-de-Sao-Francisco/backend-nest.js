import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';

// All account/team mutations take user locks first, then property locks.
// Locking the target user also prevents a new ownership link during discovery.
export async function lockOwnershipUsers(tx: Prisma.TransactionClient, ids: number[]) {
  for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
    await tx.$queryRaw`SELECT id FROM "Usuario" WHERE id = ${id} FOR UPDATE`;
  }
}

export async function assertOtherActiveOwner(tx: Prisma.TransactionClient, propertyId: number, userId: number) {
  const remaining = await tx.usuario_Propriedade.count({
    where: {
      propriedade_id: propertyId, usuario_id: { not: userId }, papel_vinculo: 'PROPRIETARIO',
      status: { equals: 'ativo', mode: 'insensitive' },
      usuario: { status: 'ATIVO', tipo: { not: 'COMUM' } },
    },
  });
  if (!remaining) throw new ConflictException('A propriedade deve manter ao menos um proprietário ativo e classificado');
}

export async function protectUserOwnership(tx: Prisma.TransactionClient, userId: number) {
  const links = await tx.usuario_Propriedade.findMany({
    where: { usuario_id: userId, papel_vinculo: 'PROPRIETARIO', status: { equals: 'ativo', mode: 'insensitive' } },
    select: { propriedade_id: true },
  });
  const propertyIds = [...new Set(links.map((link) => link.propriedade_id))].sort((a, b) => a - b);
  for (const propertyId of propertyIds) {
    await tx.$queryRaw`SELECT id FROM "Propriedade" WHERE id = ${propertyId} FOR UPDATE`;
  }
  for (const propertyId of propertyIds) await assertOtherActiveOwner(tx, propertyId, userId);
}
