import { Test } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { AuthorizationService } from '../../auth/authorization.service.js';
import type { AuthenticatedUser } from '../../auth/auth.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EquipeService } from './equipe.service.js';
import { UsuariosService } from '../../usuarios/usuarios.service.js';

// Stateful isolated persistence boundary. JWT, central authorization and all services
// are real. Selection, rollback and serialized writes are modeled here, not in production.
function fixture() {
  const state = {
    users: ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM', 'PRODUTOR', 'PROPRIETARIO', 'PROPRIETARIO', 'PRODUTOR']
      .map((tipo, i) => ({ id: i + 1, nome: `Pessoa ${i + 1}`, tipo, status: i === 8 ? 'INATIVO' : 'ATIVO', tokenVersion: 0, email: `p${i + 1}@example.com`, senha: 'NUNCA-EXPOR', cpf: 'NUNCA-EXPOR', telefone: 'NUNCA-EXPOR' })),
    properties: [10, 20, 30].map((id) => ({ id, nome: `Fazenda ${id}`, empresa_id: 1, municipio: 'Petrolina', estado: 'PE', area_total: 10, latitude: null, longitude: null, status: 'ativo', empresa: { id: 1, razao_social: 'Empresa teste', nome_fantasia: null } })),
    links: [] as any[],
    audits: [] as any[],
  };
  const link = (propertyId: number, userId: number, role: string, status = 'ativo') => ({
    id: propertyId * 100 + userId, propriedade_id: propertyId, usuario_id: userId,
    papel_vinculo: role, status, data_vinculo: new Date('2026-01-01T00:00:00Z'),
  });
  state.links = [link(10, 2, 'PROPRIETARIO'), link(10, 7, 'PROPRIETARIO'), link(10, 3, 'PRODUTOR'), link(10, 4, 'AGRONOMO'), link(10, 6, 'PRODUTOR', 'inativo'), link(20, 8, 'PROPRIETARIO'), link(20, 3, 'AGRONOMO')];
  function matches(row: any, where: any = {}): boolean {
    return Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'AND') return value.every((part: any) => matches(row, part));
      if (key === 'NOT') return !matches(row, value);
      if (key === 'usuario_id_propriedade_id') return matches(row, value);
      if (key === 'usuario') return matches(state.users.find((user) => user.id === row.usuario_id), value);
      if (row === undefined) return false;
      if (value && typeof value === 'object') {
        if ('equals' in value) return value.mode === 'insensitive' ? String(row[key]).toLowerCase() === value.equals.toLowerCase() : row[key] === value.equals;
        if ('not' in value) return row[key] !== value.not;
        if ('in' in value) return value.in.includes(row[key]);
        throw new Error(`Mock não suporta predicado ${key}`);
      }
      return row[key] === value;
    });
  }
  function select(row: any, fields: any): any {
    if (!row) return null;
    if (!fields) return structuredClone(row);
    return Object.fromEntries(Object.entries(fields).map(([key, field]: [string, any]) => {
      if (field === true) return [key, row[key]];
      if (key === 'usuario') return [key, select(state.users.find((user) => user.id === row.usuario_id), field.select)];
      if (key === 'propriedade') return [key, select(state.properties.find((p) => p.id === row.propriedade_id), field.select)];
      if (key === 'empresa') return [key, select(row.empresa, field.select)];
      throw new Error(`Mock não suporta seleção ${key}`);
    }));
  }
  const db = {
    usuario: {
      count: vi.fn(async ({ where }: any) => state.users.filter((row) => matches(row, where)).length),
      findUnique: vi.fn(async ({ where, select: fields }: any) => select(state.users.find((row) => matches(row, where)), fields)),
      update: vi.fn(async ({ where, data, select: fields }: any) => {
        // Exercised only by the existing ADMIN classification endpoint.
        const user = state.users.find((row) => matches(row, where))!;
        for (const [key, value] of Object.entries(data) as [string, any][]) {
          (user as any)[key] = value && typeof value === 'object' && 'increment' in value ? (user as any)[key] + value.increment : value;
        }
        return select(user, fields);
      }),
    },
    propriedade: {
      findUnique: vi.fn(async ({ where, select: fields }: any) => select(state.properties.find((row) => matches(row, where)), fields)),
      findFirst: vi.fn(async ({ where, select: fields }: any) => select(state.properties.find((row) => matches(row, where)), fields)),
    },
    usuario_Propriedade: {
      findFirst: vi.fn(async ({ where, select: fields }: any) => select(state.links.find((row) => matches(row, where)), fields)),
      findUnique: vi.fn(async ({ where, select: fields }: any) => select(state.links.find((row) => matches(row, where)), fields)),
      findMany: vi.fn(async ({ where, select: fields }: any) => state.links.filter((row) => matches(row, where)).sort((a, b) => a.usuario_id - b.usuario_id).map((row) => select(row, fields))),
      count: vi.fn(async ({ where }: any) => state.links.filter((row) => matches(row, where)).length),
      create: vi.fn(async ({ data, select: fields }: any) => {
        if (state.links.some((row) => row.usuario_id === data.usuario_id && row.propriedade_id === data.propriedade_id)) throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' });
        const row = { id: 9000 + state.links.length, ...data };
        state.links.push(row);
        return select(row, fields);
      }),
      update: vi.fn(async ({ where, data, select: fields }: any) => {
        const row = state.links.find((item) => matches(item, where));
        if (!row) throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' });
        Object.assign(row, data);
        return select(row, fields);
      }),
      delete: vi.fn(),
    },
    audit_Log: { create: vi.fn(async ({ data }: any) => { state.audits.push(data); return { id: state.audits.length }; }) },
    $queryRaw: vi.fn(async (_strings: TemplateStringsArray, propertyId: number) => state.properties.filter((row) => row.id === propertyId).map((row) => ({ id: row.id }))),
    $transaction: vi.fn(),
  };
  let tail = Promise.resolve();
  db.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => {
    const operation = tail.then(async () => {
      const snapshot = structuredClone({ links: state.links, audits: state.audits, users: state.users });
      try { return await callback(db); }
      catch (error) { state.links = snapshot.links; state.audits = snapshot.audits; state.users = snapshot.users; throw error; }
    });
    tail = operation.then(() => undefined, () => undefined);
    return operation;
  });
  const prisma = db as unknown as PrismaService;
  const authorization = new AuthorizationService(prisma);
  const service = new EquipeService(prisma, authorization);
  const actor = (id: number): AuthenticatedUser => {
    const user = state.users.find((row) => row.id === id)!;
    return { id, nome: user.nome, email: user.email, tipo: user.tipo as AuthenticatedUser['tipo'] };
  };
  return { db, state, service, authorization, actor };
}

describe('EquipeService', () => {
  let f: ReturnType<typeof fixture>;
  beforeEach(() => { f = fixture(); });

  it('ADMIN consulta qualquer equipe; proprietário consulta somente sua propriedade', async () => {
    expect(await f.service.findAll(f.actor(1), 20)).toHaveLength(2);
    expect(await f.service.findAll(f.actor(2), 10)).toHaveLength(5);
    await expect(f.service.findAll(f.actor(2), 20)).rejects.toThrow(ForbiddenException);
    expect(await f.service.findAll(f.actor(1), 30)).toEqual([]);
  });
  it.each([3, 4, 5, 6])('usuário %i sem papel local de proprietário não gerencia equipe', async (id) => {
    await expect(f.service.findAll(f.actor(id), 10)).rejects.toThrow(ForbiddenException);
    await expect(f.service.create(f.actor(id), 10, { usuario_id: 9, papel_vinculo: 'PRODUTOR' })).rejects.toThrow(ForbiddenException);
    expect(f.db.usuario_Propriedade.create).not.toHaveBeenCalled();
    expect(f.db.audit_Log.create).not.toHaveBeenCalled();
  });
  it('revalida vínculo do ator dentro da transação', async () => {
    f.state.links.find((row) => row.usuario_id === 2)!.status = 'INATIVO';
    await expect(f.service.remove(f.actor(2), 10, 3)).rejects.toThrow(ForbiddenException);
    expect(f.db.usuario_Propriedade.update).not.toHaveBeenCalled();
  });
  it('proprietário adiciona usuário classificado sem promover perfil global', async () => {
    const result = await f.service.create(f.actor(2), 30, { usuario_id: 6, papel_vinculo: 'AGRONOMO' }).catch((error) => error);
    expect(result).toBeInstanceOf(ForbiddenException);
    const created = await f.service.create(f.actor(2), 10, { usuario_id: 8, papel_vinculo: 'AGRONOMO' });
    expect(created.usuario).toEqual({ id: 8, nome: 'Pessoa 8' });
    expect(f.state.users[7].tipo).toBe('PROPRIETARIO');
    expect(f.db.usuario.update).not.toHaveBeenCalled();
    expect(f.state.audits[0]).toMatchObject({ usuario_id: 2, acao: 'VINCULO_CRIADO', recurso: 'Usuario_Propriedade' });
  });
  it('ADMIN pode atribuir proprietário e iniciar equipe sem proprietário prévio', async () => {
    const row = await f.service.create(f.actor(1), 30, { usuario_id: 6, papel_vinculo: 'PROPRIETARIO' });
    expect(row.papel_vinculo).toBe('PROPRIETARIO');
    expect(f.state.users[5].tipo).toBe('PRODUTOR');
  });
  it('não ADMIN não atribui proprietário', async () => {
    await expect(f.service.create(f.actor(2), 10, { usuario_id: 8, papel_vinculo: 'PROPRIETARIO' })).rejects.toThrow(ForbiddenException);
    await expect(f.service.update(f.actor(2), 10, 3, { papel_vinculo: 'PROPRIETARIO' })).rejects.toThrow(ForbiddenException);
    expect(f.state.audits).toEqual([]);
  });
  it('proprietário não altera/inativa outros proprietários nem a si mesmo', async () => {
    await expect(f.service.remove(f.actor(2), 10, 7)).rejects.toThrow(ForbiddenException);
    await expect(f.service.remove(f.actor(2), 10, 2)).rejects.toThrow(ForbiddenException);
    await expect(f.service.update(f.actor(2), 10, 7, { papel_vinculo: 'PRODUTOR' })).rejects.toThrow(ForbiddenException);
  });
  it('proprietário não gerencia vínculo de administrador', async () => {
    await expect(f.service.create(f.actor(2), 10, { usuario_id: 1, papel_vinculo: 'PRODUTOR' })).rejects.toThrow(ForbiddenException);
  });
  it.each([3, 6])('POST não duplica vínculo ativo ou inativo (usuário %i)', async (userId) => {
    await expect(f.service.create(f.actor(2), 10, { usuario_id: userId, papel_vinculo: 'PRODUTOR' })).rejects.toThrow(ConflictException);
    expect(f.db.usuario_Propriedade.create).not.toHaveBeenCalled();
  });
  it('COMUM precisa ser classificado explicitamente por ADMIN antes da concessão', async () => {
    await expect(f.service.create(f.actor(1), 10, { usuario_id: 5, papel_vinculo: 'PRODUTOR' })).rejects.toThrow(ConflictException);
    await expect(f.service.create(f.actor(2), 10, { usuario_id: 5, papel_vinculo: 'PRODUTOR' })).rejects.toThrow(ConflictException);
    expect(f.db.usuario.update).not.toHaveBeenCalled();
  });
  it('não ativa usuário globalmente inativo', async () => {
    await expect(f.service.create(f.actor(1), 10, { usuario_id: 9, papel_vinculo: 'PRODUTOR' })).rejects.toThrow(ConflictException);
  });
  it('valida existência da propriedade e do usuário', async () => {
    await expect(f.service.create(f.actor(1), 999, { usuario_id: 6, papel_vinculo: 'PRODUTOR' })).rejects.toThrow(NotFoundException);
    await expect(f.service.create(f.actor(1), 10, { usuario_id: 999, papel_vinculo: 'PRODUTOR' })).rejects.toThrow(NotFoundException);
  });
  it('DELETE inativa e mantém registro, data e histórico auditável', async () => {
    const original = structuredClone(f.state.links.find((row) => row.usuario_id === 3 && row.propriedade_id === 10));
    const result = await f.service.remove(f.actor(2), 10, 3);
    expect(result).toMatchObject({ id: original.id, data_vinculo: original.data_vinculo, status: 'inativo' });
    expect(f.state.links).toHaveLength(7);
    expect(f.db.usuario_Propriedade.delete).not.toHaveBeenCalled();
    expect(f.state.audits[0]).toMatchObject({ acao: 'VINCULO_INATIVADO', dados_antes: { status: 'ativo' }, dados_depois: { status: 'inativo' } });
    await f.service.remove(f.actor(2), 10, 3);
    expect(f.state.audits).toHaveLength(1);
  });
  it('PATCH reativa o mesmo vínculo, mantendo ID e data original', async () => {
    const row = f.state.links.find((item) => item.usuario_id === 6);
    const result = await f.service.update(f.actor(2), 10, 6, { status: 'ativo', papel_vinculo: 'AGRONOMO' });
    expect(result).toMatchObject({ id: row.id, data_vinculo: row.data_vinculo, status: 'ativo', papel_vinculo: 'AGRONOMO' });
    expect(f.state.audits[0].acao).toBe('VINCULO_REATIVADO');
  });
  it('ADMIN não inativa ou rebaixa o último proprietário ativo', async () => {
    f.state.links.find((row) => row.usuario_id === 7)!.status = 'inativo';
    await expect(f.service.remove(f.actor(1), 10, 2)).rejects.toThrow(ConflictException);
    await expect(f.service.update(f.actor(1), 10, 2, { papel_vinculo: 'AGRONOMO' })).rejects.toThrow(ConflictException);
    await expect(f.service.update(f.actor(1), 10, 2, { status: 'inativo' })).rejects.toThrow(ConflictException);
    expect(f.db.usuario_Propriedade.update).not.toHaveBeenCalled();
  });
  it('proprietário COMUM ou globalmente inativo não conta como substituto ativo', async () => {
    f.state.users[6].tipo = 'COMUM';
    await expect(f.service.remove(f.actor(1), 10, 2)).rejects.toThrow(ConflictException);
    f.state.users[6].tipo = 'PROPRIETARIO';
    f.state.users[6].status = 'INATIVO';
    await expect(f.service.remove(f.actor(1), 10, 2)).rejects.toThrow(ConflictException);
  });
  it('ADMIN pode remover um proprietário quando há outro ativo', async () => {
    const result = await f.service.remove(f.actor(1), 10, 2);
    expect(result.status).toBe('inativo');
    expect(f.state.links.find((row) => row.usuario_id === 7)!.status).toBe('ativo');
  });
  it('mutações usam lock parametrizado e operações serializadas preservam último proprietário', async () => {
    const results = await Promise.allSettled([f.service.remove(f.actor(1), 10, 2), f.service.remove(f.actor(1), 10, 7)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(f.state.links.filter((row) => row.propriedade_id === 10 && row.papel_vinculo === 'PROPRIETARIO' && row.status === 'ativo')).toHaveLength(1);
    const propertyLock = f.db.$queryRaw.mock.calls.find(([sql]) => sql.join('').includes('"Propriedade"'))!;
    expect(propertyLock[0].join('?')).toContain('WHERE id = ? FOR UPDATE');
    expect(propertyLock[1]).toBe(10);
  });
  it('falha de auditoria reverte alteração do vínculo na mesma transação', async () => {
    f.db.audit_Log.create.mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(f.service.remove(f.actor(2), 10, 3)).rejects.toThrow('audit unavailable');
    expect(f.state.links.find((row) => row.usuario_id === 3 && row.propriedade_id === 10)!.status).toBe('ativo');
    expect(f.state.audits).toEqual([]);
  });
  it('operações sobre uma propriedade não alteram papéis de outra', async () => {
    await f.service.update(f.actor(2), 10, 3, { papel_vinculo: 'AGRONOMO' });
    expect(f.state.links.find((row) => row.usuario_id === 3 && row.propriedade_id === 20)!.papel_vinculo).toBe('AGRONOMO');
    expect(f.state.audits[0]).toMatchObject({ acao: 'VINCULO_ALTERADO', dados_antes: { papel_vinculo: 'PRODUTOR' }, dados_depois: { papel_vinculo: 'AGRONOMO' } });
    expect(f.db.usuario.update).not.toHaveBeenCalled();
  });
  it.each([0, -1, 1.5, 2147483648])('ID inválido %i não altera vínculos', async (id) => {
    await expect(f.service.findAll(f.actor(1), id)).rejects.toThrow(BadRequestException);
    expect(() => f.service.remove(f.actor(1), 10, id)).toThrow(BadRequestException);
  });
});

describe('Proteção de proprietário nas mutações globais e de equipe', () => {
  let f: ReturnType<typeof fixture>;
  let users: UsuariosService;
  beforeEach(() => {
    f = fixture();
    users = new UsuariosService(f.db as unknown as PrismaService);
  });

  it.each(['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'ADMIN'])('inativação protege proprietário contextual com perfil %s', async (tipo) => {
    f.state.users[7].tipo = tipo;
    await expect(users.updateStatus(1, 8, 'INATIVO')).rejects.toThrow(ConflictException);
    expect(f.db.usuario.update).not.toHaveBeenCalled();
    expect(f.state.users[7]).toMatchObject({ status: 'ATIVO', tokenVersion: 0 });
  });

  it('reclassificação para COMUM protege o único proprietário e reverte toda a edição', async () => {
    await expect(users.update(1, 8, { tipo: 'COMUM', nome: 'Alterado' })).rejects.toThrow(ConflictException);
    expect(f.state.users[7]).toMatchObject({ tipo: 'PROPRIETARIO', nome: 'Pessoa 8', tokenVersion: 0 });
    expect(f.db.usuario.update).not.toHaveBeenCalled();
  });

  it.each(['COMUM', 'INATIVO', 'vinculo-inativo', 'papel-produtor'])('não conta substituto %s', async (caseName) => {
    const substitute = f.state.users[6];
    const link = f.state.links.find((row) => row.usuario_id === 7)!;
    if (caseName === 'COMUM') substitute.tipo = 'COMUM';
    if (caseName === 'INATIVO') substitute.status = 'INATIVO';
    if (caseName === 'vinculo-inativo') link.status = 'INATIVO';
    if (caseName === 'papel-produtor') link.papel_vinculo = 'PRODUTOR';
    await expect(users.updateStatus(1, 2, 'INATIVO')).rejects.toThrow(ConflictException);
    await expect(users.update(1, 2, { tipo: 'COMUM' })).rejects.toThrow(ConflictException);
  });

  it.each(['status', 'tipo'])('permite perda de acesso por %s quando há outro proprietário efetivo', async (operation) => {
    f.state.links.find((row) => row.usuario_id === 7)!.status = 'ATIVO';
    if (operation === 'status') await users.updateStatus(1, 2, 'INATIVO');
    else await users.update(1, 2, { tipo: 'COMUM' });
    expect(f.state.users[1].tokenVersion).toBe(1);
    expect(f.state.links.find((row) => row.usuario_id === 2)!.status).toBe('ativo');
  });

  it.each(['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'] as const)('troca para perfil oficial %s preserva vínculo proprietário', async (tipo) => {
    await users.update(1, 8, { tipo });
    expect(f.state.users[7].tipo).toBe(tipo);
    expect(f.db.usuario_Propriedade.count).not.toHaveBeenCalled();
  });

  it('não impede edição comum ou operações em contas sem propriedade efetiva', async () => {
    await users.update(1, 8, { nome: 'Novo nome' });
    await users.updateStatus(1, 3, 'INATIVO');
    await users.update(1, 5, { tipo: 'PRODUTOR' });
    f.state.users[7].status = 'INATIVO';
    await users.update(1, 8, { tipo: 'COMUM' });
    expect(f.db.usuario_Propriedade.count).not.toHaveBeenCalled();
  });

  it('confere todas as propriedades e bloqueia edição integral se uma ficaria sem proprietário', async () => {
    f.state.links.push({ ...f.state.links[0], id: 2002, propriedade_id: 20 });
    f.state.links.find((row) => row.usuario_id === 8)!.status = 'inativo';
    await expect(users.update(1, 2, { tipo: 'COMUM', nome: 'Alterado' })).rejects.toThrow(ConflictException);
    expect(f.db.usuario_Propriedade.count).toHaveBeenCalledTimes(2);
    expect(f.db.usuario.update).not.toHaveBeenCalled();
    expect(f.state.users[1].nome).toBe('Pessoa 2');
    const locks = f.db.$queryRaw.mock.calls.map(([sql, id]) => [sql.join(''), id]);
    expect(locks.map(([, id]) => id)).toEqual([2, 10, 20]);
    expect(locks[0][0]).toContain('"Usuario"');
    expect(f.db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  });

  it.each(['globais', 'equipe', 'papel-local', 'perfil-global'])('operações concorrentes %s preservam um proprietário', async (kind) => {
    // Run callbacks concurrently. Only conflicting row locks wait; the existing
    // fixture's whole-transaction queue must not hide a missing production lock.
    const locks = new Map<string, Promise<void>>();
    let active = 0;
    let overlap = 0;
    f.db.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => {
      const releases: (() => void)[] = [];
      active++;
      overlap = Math.max(overlap, active);
      const tx = { ...f.db, $queryRaw: async (sql: TemplateStringsArray, id: number) => {
        const table = sql.join('').includes('"Usuario"') ? 'usuario' : 'propriedade';
        const key = `${table}:${id}`;
        const previous = locks.get(key) ?? Promise.resolve();
        let release!: () => void;
        locks.set(key, new Promise<void>((resolve) => { release = resolve; }));
        await previous;
        releases.push(release);
        return [{ id }];
      } };
      try { return await callback(tx); }
      finally { active--; for (const release of releases.reverse()) release(); }
    });
    const second = () => kind === 'globais' ? users.updateStatus(1, 7, 'INATIVO')
      : kind === 'equipe' ? f.service.remove(f.actor(1), 10, 7)
      : kind === 'papel-local' ? f.service.update(f.actor(1), 10, 7, { papel_vinculo: 'AGRONOMO' })
      : users.update(1, 7, { tipo: 'COMUM' });
    const results = await Promise.allSettled([users.updateStatus(1, 2, 'INATIVO'), second()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(overlap).toBe(2);
    const effective = f.state.links.filter((link) => link.propriedade_id === 10 && link.papel_vinculo === 'PROPRIETARIO' && link.status === 'ativo'
      && f.state.users.some((u) => u.id === link.usuario_id && u.status === 'ATIVO' && u.tipo !== 'COMUM'));
    expect(effective).toHaveLength(1);
  });

  it('equipe bloqueia ator e alvo em ordem antes da propriedade, inclusive ao criar vínculo', async () => {
    await f.service.create(f.actor(2), 10, { usuario_id: 8, papel_vinculo: 'PRODUTOR' });
    const locks = f.db.$queryRaw.mock.calls.map(([sql, id]) => [sql.join(''), id]);
    expect(locks.map(([, id]) => id)).toEqual([2, 8, 10]);
    expect(locks.slice(0, 2).every(([sql]) => String(sql).includes('"Usuario"'))).toBe(true);
    expect(locks[2][0]).toContain('"Propriedade"');
  });
});

describe('Equipe HTTP e aplicação imediata das permissões', () => {
  let f: ReturnType<typeof fixture>;
  let app: INestApplication;
  let jwt: JwtService;
  // Stable forwarding boundary: each test gets fresh isolated state.
  let forwardingDb: any;
  const endpoints = [['get', '/propriedades/10/equipe'], ['post', '/propriedades/10/equipe'], ['patch', '/propriedades/10/equipe/3'], ['delete', '/propriedades/10/equipe/3']] as const;
  function req(method: string, path: string, id?: number, body?: object, token?: string) {
    const agent = request(app.getHttpServer());
    const result = method === 'post' ? agent.post(path) : method === 'patch' ? agent.patch(path) : method === 'delete' ? agent.delete(path) : agent.get(path);
    if (id !== undefined) result.set('Authorization', `Bearer ${token ?? jwt.sign({ sub: id, tokenVersion: 0 })}`);
    if (body !== undefined) result.send(body);
    return result;
  }
  beforeAll(async () => {
    forwardingDb = new Proxy({}, { get: (_object, key) => (f.db as any)[key] });
    f = fixture();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(forwardingDb)
      .overrideProvider(ConfigService).useValue({
        getOrThrow: () => 'equipe-test-secret',
        get: (key: string, fallback?: unknown) => key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback,
      }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    jwt = app.get(JwtService);
  });
  beforeEach(() => { f = fixture(); });
  afterAll(async () => { await app?.close(); });

  it('rotas globais retornam 409 para perda do último proprietário', async () => {
    await req('patch', '/users/8', 1, { tipo: 'COMUM', nome: 'Alterado' }).expect(409);
    await req('patch', '/users/8/status', 1, { status: 'INATIVO' }).expect(409);
    expect(f.state.users[7]).toMatchObject({ nome: 'Pessoa 8', tipo: 'PROPRIETARIO', status: 'ATIVO', tokenVersion: 0 });
  });

  it.each([2, 3, 4, 5])('perfil do usuário %i não ganha gestão global', async (id) => {
    await req('patch', '/users/8', id, { tipo: 'COMUM' }).expect(403);
    await req('patch', '/users/8/status', id, { status: 'INATIVO' }).expect(403);
    expect(f.db.usuario.update).not.toHaveBeenCalled();
  });

  it('exclusão global de usuário continua indisponível', async () => {
    await req('delete', '/users/8', 1).expect(404);
    expect(f.state.users).toHaveLength(9);
  });

  it.each(endpoints)('%s %s exige autenticação', async (method, path) => {
    await req(method, path).expect(401);
    expect(f.state.audits).toEqual([]);
  });
  it.each([3, 4, 5, 6])('usuário %i sem papel de proprietário não usa endpoints de equipe', async (id) => {
    for (const [method, path] of endpoints) await req(method, path, id, method === 'post' ? { usuario_id: 8, papel_vinculo: 'PRODUTOR' } : method === 'patch' ? { papel_vinculo: 'AGRONOMO' } : undefined).expect(403);
    expect(f.state.audits).toEqual([]);
  });
  it('ADMIN e proprietário recebem só campos necessários, incluindo vínculos inativos', async () => {
    const res = await req('get', '/propriedades/10/equipe', 2).expect(200);
    expect(res.body).toHaveLength(5);
    expect(res.body[0]).toEqual({ id: 1002, usuario_id: 2, propriedade_id: 10, papel_vinculo: 'PROPRIETARIO', status: 'ativo', data_vinculo: '2026-01-01T00:00:00.000Z', usuario: { id: 2, nome: 'Pessoa 2' } });
    expect(res.body.find((row: any) => row.usuario_id === 6).status).toBe('inativo');
    expect(JSON.stringify(res.body)).not.toMatch(/senha|cpf|email|telefone|tokenVersion|NUNCA-EXPOR/);
    await req('get', '/propriedades/20/equipe', 1).expect(200);
    await req('get', '/propriedades/30/equipe', 1).expect(200).expect([]);
  });
  it.each(['get', 'post', 'patch', 'delete'])('acesso cruzado por %s é negado antes de consultar pessoa alvo', async (method) => {
    await req(method, `/propriedades/20/equipe${['patch', 'delete'].includes(method) ? '/3' : ''}`, 2,
      method === 'post' ? { usuario_id: 6, papel_vinculo: 'PRODUTOR' } : method === 'patch' ? { papel_vinculo: 'PRODUTOR' } : undefined).expect(403);
    expect(f.state.audits).toEqual([]);
    expect(f.db.usuario_Propriedade.create).not.toHaveBeenCalled();
    expect(f.db.usuario_Propriedade.update).not.toHaveBeenCalled();
  });
  it('proprietário com vínculo inativo perde gestão mesmo com JWT anterior', async () => {
    const token = jwt.sign({ sub: 2, tokenVersion: 0 });
    f.state.links.find((row) => row.usuario_id === 2)!.status = 'inativo';
    await req('get', '/propriedades/10/equipe', 2, undefined, token).expect(403);
    await req('delete', '/propriedades/10/equipe/3', 2, undefined, token).expect(403);
  });
  it('POST aceita identificação exata de usuário existente sem alterar perfil global', async () => {
    const result = await req('post', '/propriedades/10/equipe', 2, { usuario_id: 8, papel_vinculo: 'AGRONOMO' }).expect(201);
    expect(result.body).toMatchObject({ usuario_id: 8, propriedade_id: 10, papel_vinculo: 'AGRONOMO', status: 'ativo', usuario: { id: 8, nome: 'Pessoa 8' } });
    expect(f.db.usuario.update).not.toHaveBeenCalled();
  });
  it('POST duplicado ativo/inativo retorna 409; PATCH reativa sem duplicar', async () => {
    await req('post', '/propriedades/10/equipe', 2, { usuario_id: 3, papel_vinculo: 'AGRONOMO' }).expect(409);
    await req('post', '/propriedades/10/equipe', 2, { usuario_id: 6, papel_vinculo: 'AGRONOMO' }).expect(409);
    await req('patch', '/propriedades/10/equipe/6', 2, { status: 'ativo', papel_vinculo: 'AGRONOMO' }).expect(200);
    expect(f.state.links.filter((row) => row.usuario_id === 6 && row.propriedade_id === 10)).toHaveLength(1);
  });
  it('somente ADMIN atribui PROPRIETARIO e proprietário não altera vínculos de ADMIN', async () => {
    await req('post', '/propriedades/10/equipe', 2, { usuario_id: 8, papel_vinculo: 'PROPRIETARIO' }).expect(403);
    await req('patch', '/propriedades/10/equipe/3', 2, { papel_vinculo: 'PROPRIETARIO' }).expect(403);
    await req('post', '/propriedades/10/equipe', 2, { usuario_id: 1, papel_vinculo: 'PRODUTOR' }).expect(403);
    await req('post', '/propriedades/30/equipe', 1, { usuario_id: 6, papel_vinculo: 'PROPRIETARIO' }).expect(201);
  });
  it('COMUM é rejeitado até classificação explícita por ADMIN; equipe não promove conta', async () => {
    await req('post', '/propriedades/10/equipe', 1, { usuario_id: 5, papel_vinculo: 'PRODUTOR' }).expect(409);
    expect(f.state.users[4].tipo).toBe('COMUM');
    expect(f.db.usuario.update).not.toHaveBeenCalled();
  });
  it('ADMIN classifica COMUM pela rota existente antes do vínculo; proprietário não classifica', async () => {
    const oldToken = jwt.sign({ sub: 5, tokenVersion: 0 });
    await req('patch', '/users/5', 2, { tipo: 'PRODUTOR' }).expect(403);
    await req('post', '/propriedades/10/equipe', 2, { usuario_id: 5, papel_vinculo: 'AGRONOMO' }).expect(409);
    await req('patch', '/users/5', 1, { tipo: 'PRODUTOR' }).expect(200);
    expect(f.state.users[4]).toMatchObject({ tipo: 'PRODUTOR', tokenVersion: 1 });
    await req('get', '/auth/me', 5, undefined, oldToken).expect(401);
    const freshToken = jwt.sign({ sub: 5, tokenVersion: 1 });
    const before = await req('get', '/auth/me', 5, undefined, freshToken).expect(200);
    expect(before.body.propriedades).toEqual([]);
    await req('post', '/propriedades/10/equipe', 2, { usuario_id: 5, papel_vinculo: 'AGRONOMO' }).expect(201);
    const after = await req('get', '/auth/me', 5, undefined, freshToken).expect(200);
    expect(after.body.tipo).toBe('PRODUTOR');
    expect(after.body.propriedades[0].papel).toBe('AGRONOMO');
  });
  it('usuário ou propriedade inexistente retorna 404 após autorização', async () => {
    await req('post', '/propriedades/999/equipe', 1, { usuario_id: 6, papel_vinculo: 'PRODUTOR' }).expect(404);
    await req('post', '/propriedades/10/equipe', 1, { usuario_id: 999, papel_vinculo: 'PRODUTOR' }).expect(404);
    await req('get', '/propriedades/999/equipe', 1).expect(404);
    await req('patch', '/propriedades/30/equipe/3', 1, { status: 'inativo' }).expect(404);
  });
  it('DELETE mantém vínculo e auditoria; último proprietário não pode sair', async () => {
    const result = await req('delete', '/propriedades/10/equipe/3', 2).expect(200);
    expect(result.body.status).toBe('inativo');
    expect(f.state.audits[0].acao).toBe('VINCULO_INATIVADO');
    expect(f.db.usuario_Propriedade.delete).not.toHaveBeenCalled();
    await req('delete', '/propriedades/20/equipe/8', 1).expect(409);
    await req('patch', '/propriedades/20/equipe/8', 1, { papel_vinculo: 'PRODUTOR' }).expect(409);
  });
  it('remoção/reclassificação local muda /auth/me e propriedade no mesmo JWT sem afetar outro vínculo', async () => {
    const token = jwt.sign({ sub: 3, tokenVersion: 0 });
    await req('get', '/propriedades/10', 3, undefined, token).expect(200);
    await req('patch', '/propriedades/10/equipe/3', 2, { papel_vinculo: 'AGRONOMO' }).expect(200);
    const updated = await req('get', '/auth/me', 3, undefined, token).expect(200);
    expect(updated.body.propriedades.find((p: any) => p.id === 10).papel).toBe('AGRONOMO');
    expect(updated.body.propriedades.find((p: any) => p.id === 10).permissoes).not.toContain('lotes:editar');
    await req('patch', '/lotes/1', 3, { nome: 'Sem permissão' }, token).expect(403);
    await req('delete', '/propriedades/10/equipe/3', 2).expect(200);
    await req('get', '/propriedades/10', 3, undefined, token).expect(404);
    await req('get', '/propriedades/20', 3, undefined, token).expect(200);
    const removed = await req('get', '/auth/me', 3, undefined, token).expect(200);
    expect(removed.body.propriedades.map((p: any) => p.id)).toEqual([20]);
    await req('patch', '/propriedades/10/equipe/3', 2, { status: 'ativo' }).expect(200);
    await req('get', '/propriedades/10', 3, undefined, token).expect(200);
  });
  it('papéis distintos em propriedades distintas são preservados', async () => {
    await req('patch', '/propriedades/10/equipe/3', 2, { papel_vinculo: 'PRODUTOR' }).expect(200);
    const me = await req('get', '/auth/me', 3).expect(200);
    expect(me.body.propriedades.map((p: any) => [p.id, p.papel])).toEqual([[10, 'PRODUTOR'], [20, 'AGRONOMO']]);
  });
  it.each([
    { usuario_id: '6', papel_vinculo: 'PRODUTOR' }, { usuario_id: 0, papel_vinculo: 'PRODUTOR' },
    { usuario_id: 8, papel_vinculo: 'ADMIN' }, { usuario_id: 8, papel_vinculo: 'COMUM' },
    { usuario_id: 8, papel_vinculo: 'PRODUTOR', tipo: 'ADMIN' },
    { usuario_id: 8, papel_vinculo: 'PRODUTOR', status: 'ativo' },
    { email: 'p6@example.com', papel_vinculo: 'PRODUTOR' }, {},
  ])('POST rejeita identificação/campos inválidos %j', async (body) => {
    await req('post', '/propriedades/10/equipe', 1, body).expect(400);
    expect(f.state.audits).toEqual([]);
  });
  it.each([{}, { papel_vinculo: 'ADMIN' }, { papel_vinculo: null }, { status: null }, { status: 'ATIVO' }, { usuario_id: 8 }, { tipo: 'ADMIN' }])(
    'PATCH rejeita campos inválidos %j', async (body) => {
      await req('patch', '/propriedades/10/equipe/3', 1, body).expect(400);
      expect(f.state.audits).toEqual([]);
    },
  );
  it.each(['0', '-1', '1.5', 'abc', '2147483648'])('IDs inválidos %s retornam 400', async (id) => {
    await req('get', `/propriedades/${id}/equipe`, 1).expect(400);
    await req('delete', `/propriedades/10/equipe/${id}`, 1).expect(400);
  });
  it('payload JWT não promove o ator para ADMIN', async () => {
    const token = jwt.sign({ sub: 3, tipo: 'ADMIN', tokenVersion: 0 });
    await req('get', '/propriedades/10/equipe', 3, undefined, token).expect(403);
  });
});
