import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from './auth.service.js';
import { AuthorizationService, propertyWhere } from './authorization.service.js';

type Link = {
  usuario_id: number;
  propriedade_id: number;
  papel_vinculo: string;
  status: string;
};

describe('AuthorizationService', () => {
  let service: AuthorizationService;
  let links: Link[];
  const db = {
    usuario_Propriedade: { findMany: vi.fn(), findFirst: vi.fn() },
    talhao: { findUnique: vi.fn() },
    dispositivo: { findUnique: vi.fn() },
    sensor: { findUnique: vi.fn() },
    alerta: { findUnique: vi.fn() },
    colheita: { findUnique: vi.fn() },
  };
  const user = (tipo: AuthenticatedUser['tipo']): AuthenticatedUser => ({
    id: 7, nome: 'Ana', email: 'ana@example.com', tipo,
  });
  const link = (propriedade_id: number, papel_vinculo: string, status = 'ativo', usuario_id = 7): Link => ({
    usuario_id, propriedade_id, papel_vinculo, status,
  });

  beforeEach(() => {
    vi.resetAllMocks();
    links = [];
    // In-memory Prisma boundary: honor the actual predicates passed by the service.
    // Separate assertions below verify that both user and active-status predicates exist.
    db.usuario_Propriedade.findMany.mockImplementation(async ({ where }) =>
      links.filter((item) =>
        item.usuario_id === where.usuario_id &&
        (where.status.mode === 'insensitive'
          ? item.status.toLowerCase() === where.status.equals.toLowerCase()
          : item.status === where.status.equals),
      ).map((item) => ({
        propriedade_id: item.propriedade_id,
        papel_vinculo: item.papel_vinculo,
        propriedade: { id: item.propriedade_id, nome: `Propriedade ${item.propriedade_id}` },
      })),
    );
    service = new AuthorizationService(db as unknown as PrismaService);
  });

  it('ADMIN recebe escopo global sem precisar de vínculo', async () => {
    await expect(service.scope(user('ADMIN'), 'devices:editar')).resolves.toBeNull();
    expect(() => service.assertProperty(null, 999)).not.toThrow();
    await expect(service.assertResource(null, 'lotes', 999)).resolves.toBeUndefined();
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
    expect(db.talhao.findUnique).not.toHaveBeenCalled();
  });
  it.each(['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'] as const)('%s possui capacidade global de qualidade da uva sem vínculo', async (tipo) => {
    expect(() => service.assertGlobalOperation(user(tipo), 'ia:qualidade-uva')).not.toThrow();
    expect((await service.profile(user(tipo))).permissoesGlobais).toContain('ia:qualidade-uva');
  });
  it('COMUM não possui capacidade de qualidade da uva, mesmo com vínculo privilegiado', async () => {
    links = [link(10, 'PROPRIETARIO')];
    expect(() => service.assertGlobalOperation(user('COMUM'), 'ia:qualidade-uva')).toThrow(ForbiddenException);
    expect((await service.profile(user('COMUM'))).permissoesGlobais).not.toContain('ia:qualidade-uva');
  });
  it.each(['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'] as const)('%s não recebe outras operações globais por padrão', (tipo) => {
    expect(() => service.assertGlobalOperation(user(tipo), 'ia:preco-mercado')).toThrow(ForbiddenException);
  });

  it.each(['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'] as const)('%s recebe predicoes:consultar no vínculo e metadados globais', async (tipo) => {
    links = [link(10, tipo)];
    await expect(service.scope(user(tipo), 'predicoes:consultar')).resolves.toEqual([10]);
    const profile = await service.profile(user(tipo));
    expect(profile.propriedades[0].permissoes).toContain('predicoes:consultar');
    expect(profile.permissoesGlobais).toContain('predicoes:consultar');
  });
  it('ADMIN possui capacidade global de predições e COMUM continua bloqueado', async () => {
    await expect(service.scope(user('ADMIN'), 'predicoes:consultar')).resolves.toBeNull();
    expect((await service.profile(user('ADMIN'))).permissoesGlobais).toContain('predicoes:consultar');
    await expect(service.scope(user('COMUM'), 'predicoes:consultar')).rejects.toThrow(ForbiddenException);
  });

  it('ADMIN administra equipe globalmente sem vínculo', async () => {
    await expect(service.assertTeamManager(user('ADMIN'), 20)).resolves.toBeUndefined();
    expect(db.usuario_Propriedade.findFirst).not.toHaveBeenCalled();
  });

  it('gestão de equipe exige vínculo proprietário ativo na propriedade exata', async () => {
    db.usuario_Propriedade.findFirst.mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce(null);
    await expect(service.assertTeamManager(user('PROPRIETARIO'), 10)).resolves.toBeUndefined();
    await expect(service.assertTeamManager(user('PROPRIETARIO'), 20)).rejects.toThrow(ForbiddenException);
    expect(db.usuario_Propriedade.findFirst).toHaveBeenCalledWith({
      where: { usuario_id: 7, propriedade_id: 20, papel_vinculo: 'PROPRIETARIO', status: { equals: 'ativo', mode: 'insensitive' } },
      select: { id: true },
    });
  });

  it('COMUM não gerencia equipe mesmo com vínculo proprietário', async () => {
    db.usuario_Propriedade.findFirst.mockResolvedValue({ id: 1 });
    await expect(service.assertTeamManager(user('COMUM'), 10)).rejects.toThrow(ForbiddenException);
    expect(db.usuario_Propriedade.findFirst).not.toHaveBeenCalled();
  });

  it('gestão de equipe usa cliente transacional para verificar revogação atual', async () => {
    const tx = { usuario_Propriedade: { findFirst: vi.fn().mockResolvedValue(null) } };
    await expect(service.assertTeamManager(user('PROPRIETARIO'), 10, tx as unknown as Parameters<AuthorizationService['assertTeamManager']>[2])).rejects.toThrow(ForbiddenException);
    expect(tx.usuario_Propriedade.findFirst).toHaveBeenCalledOnce();
    expect(db.usuario_Propriedade.findFirst).not.toHaveBeenCalled();
  });

  it('PROPRIETARIO gerencia somente vínculos ativos de proprietário', async () => {
    links = [
      link(10, 'PROPRIETARIO'), link(20, 'PRODUTOR'),
      link(30, 'PROPRIETARIO', 'inativo'), link(40, 'PROPRIETARIO', 'ativo', 99),
    ];
    const scope = await service.scope(user('PROPRIETARIO'), 'devices:editar');
    expect(scope).toEqual([10]);
    expect(() => service.assertProperty(scope, 10)).not.toThrow();
    for (const id of [20, 30, 40]) {
      expect(() => service.assertProperty(scope, id)).toThrow(ForbiddenException);
    }
    expect(db.usuario_Propriedade.findMany).toHaveBeenCalledWith({
      where: { usuario_id: 7, status: { equals: 'ativo', mode: 'insensitive' } },
      select: {
        propriedade_id: true, papel_vinculo: true,
        propriedade: { select: { id: true, nome: true } },
      },
    });
  });

  it.each(['lotes:editar', 'alerts:visualizar', 'readings:consultar'])(
    'PRODUTOR pode executar %s na propriedade vinculada', async (operation) => {
      links = [link(10, 'PRODUTOR')];
      await expect(service.scope(user('PRODUTOR'), operation)).resolves.toEqual([10]);
    },
  );

  it.each(['devices:editar', 'alerts:resolver'])(
    'PRODUTOR não recebe automaticamente %s', async (operation) => {
      links = [link(10, 'PRODUTOR')];
      await expect(service.scope(user('PRODUTOR'), operation)).rejects.toThrow(ForbiddenException);
    },
  );

  it.each(['alerts:resolver', 'alerts:visualizar', 'readings:consultar', 'dashboard:consultar'])(
    'AGRONOMO pode executar %s na propriedade vinculada', async (operation) => {
      links = [link(20, 'AGRONOMO')];
      await expect(service.scope(user('AGRONOMO'), operation)).resolves.toEqual([20]);
    },
  );

  it.each(['lotes:editar', 'devices:editar'])(
    'AGRONOMO não recebe a operação %s', async (operation) => {
      links = [link(20, 'AGRONOMO')];
      await expect(service.scope(user('AGRONOMO'), operation)).rejects.toThrow(ForbiddenException);
    },
  );

  it('COMUM permanece sem acesso mesmo com vínculo privilegiado', async () => {
    links = [link(10, 'PROPRIETARIO')];
    await expect(service.scope(user('COMUM'), 'lotes:consultar')).rejects.toThrow(ForbiddenException);
    await expect(service.profile(user('COMUM'))).resolves.toMatchObject({
      tipo: 'COMUM', acessoGlobal: false, propriedades: [], permissoesGlobais: [],
    });
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
  });

  it.each(['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'] as const)(
    '%s sem vínculo não recebe acesso global', async (tipo) => {
      await expect(service.scope(user(tipo), 'lotes:consultar')).rejects.toThrow(ForbiddenException);
      await expect(service.profile(user(tipo))).resolves.toMatchObject({ acessoGlobal: false, propriedades: [] });
    },
  );

  it('vínculos inativos não concedem acesso nem aparecem no perfil', async () => {
    links = [link(10, 'PROPRIETARIO', 'INATIVO')];
    await expect(service.scope(user('PROPRIETARIO'), 'lotes:consultar')).rejects.toThrow(ForbiddenException);
    await expect(service.profile(user('PROPRIETARIO'))).resolves.toMatchObject({ propriedades: [] });
  });

  it('a consulta reconhece status ativo sem diferenciar maiúsculas', async () => {
    links = [link(10, 'PRODUTOR', 'ATIVO')];
    await expect(service.scope(user('PRODUTOR'), 'lotes:editar')).resolves.toEqual([10]);
  });

  it('perfil global de proprietário não substitui o papel local de agrônomo', async () => {
    links = [link(10, 'AGRONOMO')];
    await expect(service.scope(user('PROPRIETARIO'), 'lotes:editar')).rejects.toThrow(ForbiddenException);
    await expect(service.scope(user('PROPRIETARIO'), 'alerts:resolver')).resolves.toEqual([10]);
  });

  it('resolve papéis diferentes por propriedade sem propagar privilégios', async () => {
    links = [link(10, 'PROPRIETARIO'), link(20, 'AGRONOMO')];
    await expect(service.scope(user('PRODUTOR'), 'devices:editar')).resolves.toEqual([10]);
    await expect(service.scope(user('PRODUTOR'), 'alerts:resolver')).resolves.toEqual([10, 20]);
  });

  it.each(['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'] as const)(
    '%s não recebe operações inexistentes por padrão', async (tipo) => {
      links = [link(10, 'PROPRIETARIO')];
      await expect(service.scope(user(tipo), 'equipe:promover-admin')).rejects.toThrow(ForbiddenException);
    },
  );

  it.each(['DESCONHECIDO', 'ADMIN', 'toString', '__proto__'])(
    'papel local inválido %s não concede permissões', async (role) => {
      links = [link(10, role)];
      expect(service.permissions(role)).toEqual([]);
      await expect(service.scope(user('PROPRIETARIO'), 'lotes:consultar')).rejects.toThrow(ForbiddenException);
    },
  );

  it('perfil informa permissões locais sem elevar o acesso global', async () => {
    links = [link(10, 'AGRONOMO'), link(20, 'DESCONHECIDO')];
    const profile = await service.profile(user('AGRONOMO'));
    expect(profile.acessoGlobal).toBe(false);
    expect(profile.propriedades).toHaveLength(1);
    expect(profile.propriedades[0]).toMatchObject({ id: 10, papel: 'AGRONOMO' });
    expect(profile.propriedades[0].permissoes).toContain('alerts:resolver');
    expect(profile.propriedades[0].permissoes).not.toContain('devices:editar');
    expect(profile.permissoesGlobais).not.toContain('users:administrar');
  });

  const resources = [
    { resource: 'lotes', model: 'talhao', result: (id: number) => ({ propriedade_id: id }) },
    { resource: 'devices', model: 'dispositivo', result: (id: number) => ({ talhao: { propriedade_id: id } }) },
    { resource: 'sensor', model: 'sensor', result: (id: number) => ({ dispositivo: { talhao: { propriedade_id: id } } }) },
    { resource: 'alerts', model: 'alerta', result: (id: number) => ({ medicao: { sensor: { dispositivo: { talhao: { propriedade_id: id } } } } }) },
    { resource: 'colheita', model: 'colheita', result: (id: number) => ({ talhao_cultura: { talhao: { propriedade_id: id } } }) },
  ] as const;

  it.each(resources)('autoriza $resource pela propriedade persistida e rejeita terceiros', async ({ resource, model, result }) => {
    db[model].findUnique.mockResolvedValueOnce(result(10)).mockResolvedValueOnce(result(99));
    await expect(service.assertResource([10], resource, '123')).resolves.toBeUndefined();
    await expect(service.assertResource([10], resource, '123')).rejects.toThrow(ForbiddenException);
    expect(db[model].findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 123 } }));
  });

  it.each(resources)('nega $resource inexistente', async ({ resource, model }) => {
    db[model].findUnique.mockResolvedValue(null);
    await expect(service.assertResource([10], resource, 123)).rejects.toThrow(NotFoundException);
  });

  it('escopo vazio nunca autoriza uma propriedade', () => {
    expect(() => service.assertProperty([], 10)).toThrow(ForbiddenException);
  });

  it.each([0, -1, 1.5, 'abc', null, undefined])('rejeita identificador inválido %s mesmo para ADMIN', async (id) => {
    await expect(service.assertResource(null, 'lotes', id)).rejects.toThrow(BadRequestException);
  });

  it('erro do Prisma não resulta em acesso global', async () => {
    db.usuario_Propriedade.findMany.mockRejectedValue(new Error('Banco indisponível no mock'));
    await expect(service.scope(user('PROPRIETARIO'), 'lotes:consultar')).rejects.toThrow('Banco indisponível no mock');
  });

  it('filtros vazios ou ausentes negam todos; somente null explícito libera o escopo', () => {
    expect(propertyWhere(undefined, 'lotes')).toEqual({ propriedade_id: { in: [] } });
    expect(propertyWhere([], 'readings')).toEqual({ sensor: { dispositivo: { talhao: { propriedade_id: { in: [] } } } } });
    expect(propertyWhere([10], 'devices')).toEqual({ talhao: { propriedade_id: { in: [10] } } });
    expect(propertyWhere(null, 'lotes')).toEqual({});
  });
  it.each(['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'] as const)(
    '%s does not receive retired logistics permissions', async (tipo) => {
      links = [link(10, 'PROPRIETARIO')];
      for (const operation of ['logistica:consultar', 'logistica:editar']) {
        await expect(service.scope(user(tipo), operation)).rejects.toThrow(ForbiddenException);
      }
      const profile = await service.profile(user(tipo));
      expect(profile.permissoesGlobais.some((key) => key.startsWith('logistica:'))).toBe(false);
      for (const property of profile.propriedades) {
        expect(property.permissoes.some((key) => key.startsWith('logistica:'))).toBe(false);
      }
    },
  );

});
