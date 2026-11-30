import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../src/auth/auth.service.js';
import { AuthorizationService } from '../../src/auth/authorization.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { EquipeService } from '../../src/propriedades/equipe/equipe.service.js';
import { UsuariosService } from '../../src/usuarios/usuarios.service.js';
import { OwnershipDatabase, contendOnProperty } from './ownership-database.js';

const propertyId = 910101;
const secondPropertyId = 910102;
const adminIds = [910011, 910012];
const ownerIds = [910013, 910014];
const userIds = [...adminIds, ...ownerIds];
const propertyIds = [propertyId, secondPropertyId];
const companyId = 910001;
const label = `sivale-ownership-${randomUUID()}`;
const a = new OwnershipDatabase(`${label}-a`);
const b = new OwnershipDatabase(`${label}-b`);
const gate = new OwnershipDatabase(`${label}-gate`);
const observer = new OwnershipDatabase(`${label}-observer`);
const clients = [a, b, gate, observer];
let ownsFixtures = false;

const actor = (id: number): AuthenticatedUser => ({ id, nome: 'CI admin', email: 'ci@ownership.invalid', tipo: 'ADMIN' });
const team = (client: PrismaService) => new EquipeService(client, new AuthorizationService(client));

async function analyticsSnapshot() {
  const tables = await observer.$queryRaw<{ name: string }[]>`
    SELECT table_name::text AS name FROM information_schema.tables
    WHERE table_schema = 'analytics' AND table_type = 'BASE TABLE' ORDER BY table_name`;
  const snapshot = [];
  for (const { name } of tables) {
    assert(/^[a-z_]+$/.test(name), 'Unexpected analytics identifier');
    // Identifiers come only from the verified local catalog, never test input.
    const rows = await observer.$queryRawUnsafe(`
      SELECT count(*)::text AS count,
             md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY row_to_json(t)::text), '')) AS fingerprint
      FROM analytics."${name}" t`);
    snapshot.push({ name, rows });
  }
  return snapshot;
}
let originalAnalytics: Awaited<ReturnType<typeof analyticsSnapshot>>;

async function cleanupOwnedFixtures() {
  if (!ownsFixtures) return;
  // Exact reserved IDs only. No TRUNCATE, sequence reset, analytics cleanup or
  // deletion of unrelated catalogs; required regardless of suite ordering.
  await observer.audit_Log.deleteMany({ where: { usuario_id: { in: userIds } } });
  await observer.usuario_Propriedade.deleteMany({ where: { propriedade_id: { in: propertyIds }, usuario_id: { in: userIds } } });
  await observer.propriedade.deleteMany({ where: { id: { in: propertyIds } } });
  await observer.usuario.deleteMany({ where: { id: { in: userIds } } });
  await observer.empresa.deleteMany({ where: { id: companyId } });
}

beforeAll(async () => {
  const pids = await Promise.all(clients.map((client) => client.verifyIdentity()));
  expect(new Set(pids).size).toBe(4);
  const migrations = await observer.$queryRaw<{ total: bigint; complete: bigint }[]>`
    SELECT count(*) AS total, count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS complete
    FROM public._prisma_migrations`;
  assert(migrations[0].total === 5n && migrations[0].complete === 5n, 'Five completed migrations required');
  const existing = await Promise.all([
    observer.empresa.count({ where: { id: companyId } }),
    observer.propriedade.count({ where: { id: { in: propertyIds } } }),
    observer.usuario.count({ where: { id: { in: userIds } } }),
    observer.usuario_Propriedade.count({ where: { id: { in: [910201, 910202] } } }),
  ]);
  assert(existing.every((count) => count === 0), 'Reserved fixture IDs already exist; refusing to overwrite them');
  originalAnalytics = await analyticsSnapshot();
  ownsFixtures = true;
});

beforeEach(async () => {
  await cleanupOwnedFixtures();
  const sql = readFileSync(new URL('./fixtures/ownership.sql', import.meta.url), 'utf8');
  for (const statement of sql.split(/^-- statement-breakpoint\s*$/m)) {
    if (statement.trim()) await observer.$executeRawUnsafe(statement);
  }
});

afterAll(async () => {
  try {
    await cleanupOwnedFixtures();
    if (ownsFixtures) expect(await analyticsSnapshot()).toEqual(originalAnalytics);
  } finally {
    await Promise.all(clients.map((client) => client.$disconnect()));
  }
});

async function snapshot() {
  const users = await observer.usuario.findMany({ where: { id: { in: userIds } }, orderBy: { id: 'asc' },
    select: { id: true, tipo: true, status: true, tokenVersion: true, updatedAt: true } });
  const links = await observer.usuario_Propriedade.findMany({ where: { propriedade_id: { in: propertyIds } }, orderBy: { id: 'asc' } });
  const audits = await observer.audit_Log.findMany({ where: { usuario_id: { in: userIds } }, orderBy: { id: 'asc' } });
  return { users, links, audits };
}

async function effectiveOwners(id = propertyId) {
  return observer.usuario_Propriedade.findMany({ where: {
    propriedade_id: id, papel_vinculo: 'PROPRIETARIO', status: { equals: 'ativo', mode: 'insensitive' },
    usuario: { status: 'ATIVO', tipo: { not: 'COMUM' } },
  }, select: { usuario_id: true } });
}

async function snapshotWithExistingAudit() {
  await observer.audit_Log.create({ data: {
    usuario_id: adminIds[0], acao: 'CI_BASELINE', recurso: 'CI_FIXTURE', recurso_id: String(propertyId),
  } });
  return snapshot();
}

type Change = 'remove' | 'inactivate' | 'unclassify' | 'local-role';
function operation(client: OwnershipDatabase, admin: number, owner: number, change: Change): Promise<unknown> {
  if (change === 'remove') return team(client).remove(actor(admin), propertyId, owner);
  if (change === 'local-role') return team(client).update(actor(admin), propertyId, owner, { papel_vinculo: 'AGRONOMO' });
  if (change === 'inactivate') return new UsuariosService(client).updateStatus(admin, owner, 'INATIVO');
  return new UsuariosService(client).update(admin, owner, { tipo: 'COMUM' });
}

const races: { label: string; changes: [Change, Change] }[] = [
  { label: 'two team removals', changes: ['remove', 'remove'] },
  { label: 'two global inactivations', changes: ['inactivate', 'inactivate'] },
  { label: 'COMUM reclassification versus local role change', changes: ['unclassify', 'local-role'] },
  { label: 'global inactivation versus team removal', changes: ['inactivate', 'remove'] },
];

describe('Real PostgreSQL ownership contention', () => {
  it.each(races.flatMap((race) => [false, true].map((reverse) => ({ ...race, reverse }))))('$label (reverse launch=$reverse)', async ({ changes, reverse }) => {
    const before = await snapshot();
    const operations: [() => Promise<unknown>, () => Promise<unknown>] = [
      () => operation(a, adminIds[0], ownerIds[0], changes[0]),
      () => operation(b, adminIds[1], ownerIds[1], changes[1]),
    ];
    if (reverse) operations.reverse();
    const results = await contendOnProperty(gate, observer, propertyId, [a.applicationName, b.applicationName], operations);
    if (reverse) results.reverse();
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(rejected).toHaveLength(1);
    if (rejected[0].status === 'rejected') expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect(await effectiveOwners()).toHaveLength(1);
    const after = await snapshot();
    expect(after.links).toHaveLength(2); // DELETE is a soft membership removal.
    let auditCount = 0;
    for (let i = 0; i < 2; i++) {
      const changed = results[i].status === 'fulfilled';
      const kind = changes[i];
      const account = after.users.find((row) => row.id === ownerIds[i])!;
      const oldAccount = before.users.find((row) => row.id === ownerIds[i])!;
      const oldLink = before.links.find((row) => row.usuario_id === ownerIds[i])!;
      const link = after.links.find((row) => row.usuario_id === ownerIds[i])!;
      expect(account).toMatchObject({
        id: oldAccount.id,
        tipo: changed && kind === 'unclassify' ? 'COMUM' : oldAccount.tipo,
        status: changed && kind === 'inactivate' ? 'INATIVO' : oldAccount.status,
        tokenVersion: oldAccount.tokenVersion + (changed && ['inactivate', 'unclassify'].includes(kind) ? 1 : 0),
      });
      if (!changed) expect(account).toEqual(oldAccount);
      expect(link).toEqual({ ...oldLink,
        status: changed && kind === 'remove' ? 'inativo' : oldLink.status,
        papel_vinculo: changed && kind === 'local-role' ? 'AGRONOMO' : oldLink.papel_vinculo,
      });
      if (changed && ['remove', 'local-role'].includes(kind)) {
        auditCount++;
        expect(after.audits).toContainEqual(expect.objectContaining({
          usuario_id: adminIds[i], recurso: 'Usuario_Propriedade', recurso_id: String(oldLink.id),
          acao: kind === 'remove' ? 'VINCULO_INATIVADO' : 'VINCULO_ALTERADO',
          dados_antes: expect.objectContaining({ status: 'ativo', papel_vinculo: 'PROPRIETARIO', usuario_id: ownerIds[i] }),
          dados_depois: expect.objectContaining({ status: link.status, papel_vinculo: link.papel_vinculo }),
        }));
      }
    }
    // Global account changes retain their existing lack of Audit_Log events.
    expect(after.audits).toHaveLength(auditCount);
    expect(after.users.filter((user) => adminIds.includes(user.id))).toEqual(before.users.filter((user) => adminIds.includes(user.id)));
  });

  it('rejects a global edit atomically when the user is the sole owner of another property', async () => {
    await observer.usuario_Propriedade.create({ data: {
      usuario_id: ownerIds[0], propriedade_id: secondPropertyId, papel_vinculo: 'PROPRIETARIO',
      status: 'ativo', data_vinculo: new Date('2026-01-01T00:00:00Z'),
    } });
    const before = await snapshot();
    await expect(new UsuariosService(a).update(adminIds[0], ownerIds[0], { tipo: 'COMUM', nome: 'Must not persist' })).rejects.toBeInstanceOf(ConflictException);
    expect(await snapshot()).toEqual(before);
    expect((await observer.usuario.findUniqueOrThrow({ where: { id: ownerIds[0] } })).nome).toBe('CI owner A');
    expect(await effectiveOwners()).toHaveLength(2);
    expect(await effectiveOwners(secondPropertyId)).toHaveLength(1);
  });
});

describe('Real PostgreSQL rollback after controlled post-write failure', () => {
  it.each(['remove', 'local-role'] as const)('rolls back membership and its inserted audit after %s', async (change) => {
    const before = await snapshotWithExistingAudit();
    let insertedAudit: number | undefined;
    // Fault injection only: execute the ORIGINAL query in the real transaction,
    // then fail. No persistence result or PostgreSQL lock is mocked/replaced.
    const failing = a.$extends({ query: { audit_Log: { async create({ args, query }) {
      const inserted = await query(args);
      insertedAudit = inserted.id;
      throw new Error('CI_CONTROLLED_AFTER_AUDIT_WRITE');
    } } } });
    const service = team(failing as unknown as PrismaService);
    const work = change === 'remove' ? service.remove(actor(adminIds[0]), propertyId, ownerIds[0])
      : service.update(actor(adminIds[0]), propertyId, ownerIds[0], { papel_vinculo: 'AGRONOMO' });
    await expect(work).rejects.toThrow('CI_CONTROLLED_AFTER_AUDIT_WRITE');
    expect(insertedAudit).toBeDefined();
    expect(await observer.audit_Log.findUnique({ where: { id: insertedAudit! } })).toBeNull();
    expect(await snapshot()).toEqual(before);
    expect(await effectiveOwners()).toHaveLength(2);
  });

  it.each(['inactivate', 'unclassify'] as const)('rolls back global %s including tokenVersion', async (change) => {
    const before = await snapshotWithExistingAudit();
    let wroteAccount = false;
    const failing = a.$extends({ query: { usuario: { async update({ args, query }) {
      const updated = await query(args);
      wroteAccount = updated.id === ownerIds[0] && (updated.status === 'INATIVO' || updated.tipo === 'COMUM');
      throw new Error('CI_CONTROLLED_AFTER_ACCOUNT_WRITE');
    } } } });
    const service = new UsuariosService(failing as unknown as PrismaService);
    const work = change === 'inactivate' ? service.updateStatus(adminIds[0], ownerIds[0], 'INATIVO')
      : service.update(adminIds[0], ownerIds[0], { tipo: 'COMUM' });
    await expect(work).rejects.toThrow('CI_CONTROLLED_AFTER_ACCOUNT_WRITE');
    expect(wroteAccount).toBe(true);
    expect(await snapshot()).toEqual(before);
    expect(await effectiveOwners()).toHaveLength(2);
  });
});
