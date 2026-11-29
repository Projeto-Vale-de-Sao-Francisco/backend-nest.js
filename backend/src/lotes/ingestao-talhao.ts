import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

// Keep the active-status decision and insert in the same transaction. FOR SHARE
// serializes against a status UPDATE, including DELETE /lotes/:id (logical delete).
export async function assertTalhaoRecebeLeituras(tx: Prisma.TransactionClient, sensorId: number) {
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT t.status FROM "Talhao" t
    JOIN "Dispositivo" d ON d.talhao_id = t.id
    JOIN "Sensor" s ON s.dispositivo_id = d.id
    WHERE s.id = ${sensorId} FOR SHARE OF t
  `;
  if (!rows.length) throw new NotFoundException('Talhão do sensor não encontrado');
  if (rows[0].status.toLowerCase() !== 'ativo') throw new BadRequestException('Talhão inativo. Novas leituras rejeitadas');
}
