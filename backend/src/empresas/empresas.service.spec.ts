import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthorizationService } from '../auth/authorization.service.js';
import type { AuthenticatedUser } from '../auth/auth.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmpresasService } from './empresas.service.js';

describe('EmpresasService', () => {
  const admin: AuthenticatedUser = { id: 1, nome: 'Admin', email: 'admin@example.com', tipo: 'ADMIN' };
  const dto = { razao_social: 'Empresa exemplo', cpf_cnpj: '11222333000181', tipo: 'produtora', status: 'ativo' };
  const empresa = { id: 10, ...dto, nome_fantasia: null, telefone: null, email: null };
  let db: ReturnType<typeof mockDb>;
  let service: EmpresasService;
  function mockDb() {
    return {
      empresa: {
        findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(empresa),
        create: vi.fn().mockResolvedValue(empresa), update: vi.fn().mockResolvedValue(empresa),
      },
      usuario_Propriedade: { findMany: vi.fn().mockResolvedValue([]) },
    };
  }
  beforeEach(() => {
    db = mockDb();
    const prisma = db as unknown as PrismaService;
    service = new EmpresasService(prisma, new AuthorizationService(prisma));
  });

  it('ADMIN lista globalmente e recebe array vazio quando não há empresas', async () => {
    await expect(service.findAll(admin)).resolves.toEqual([]);
    expect(db.empresa.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {}, orderBy: [{ razao_social: 'asc' }, { id: 'asc' }] }));
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
  });
  it('ADMIN consulta por ID sem exigir vínculos', async () => {
    await expect(service.findOne(admin, 10)).resolves.toEqual(empresa);
    expect(db.empresa.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { AND: [{ id: 10 }, {}] } }));
  });
  it.each(['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'] as const)('%s reutiliza vínculo ativo e restringe empresas pelas propriedades', async (tipo) => {
    db.usuario_Propriedade.findMany.mockResolvedValue([
      { propriedade_id: 20, papel_vinculo: tipo },
      { propriedade_id: 20, papel_vinculo: tipo },
      { propriedade_id: 30, papel_vinculo: 'DESCONHECIDO' },
    ]);
    await service.findAll({ ...admin, id: 2, tipo });
    expect(db.usuario_Propriedade.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { usuario_id: 2, status: { equals: 'ativo', mode: 'insensitive' } },
    }));
    expect(db.empresa.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { propriedades: { some: { id: { in: [20] } } } },
    }));
  });
  it('sem vínculo nunca utiliza filtro global', async () => {
    await service.findAll({ ...admin, tipo: 'PROPRIETARIO' });
    expect(db.empresa.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { propriedades: { some: { id: { in: [] } } } },
    }));
  });
  it('COMUM não recebe acesso mesmo que existam vínculos no banco', async () => {
    await service.findAll({ ...admin, tipo: 'COMUM' });
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
    expect(db.empresa.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { propriedades: { some: { id: { in: [] } } } } }));
  });
  it('empresa inexistente ou fora do escopo retorna 404 na consulta filtrada', async () => {
    db.empresa.findFirst.mockResolvedValue(null);
    await expect(service.findOne({ ...admin, tipo: 'PRODUTOR' }, 10)).rejects.toThrow(NotFoundException);
    expect(db.empresa.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { AND: [{ id: 10 }, { propriedades: { some: { id: { in: [] } } } }] },
    }));
  });
  it('seleciona somente campos da empresa, sem expor relações', async () => {
    await service.findAll(admin);
    expect(db.empresa.findMany.mock.calls[0][0].select).toEqual({
      id: true, razao_social: true, nome_fantasia: true, cpf_cnpj: true, telefone: true, email: true, tipo: true, status: true,
    });
    expect(db.empresa.findMany.mock.calls[0][0]).not.toHaveProperty('include');
  });
  it('ADMIN cria empresa usando persistência Prisma sem criar vínculos', async () => {
    await expect(service.create(admin, dto)).resolves.toEqual(empresa);
    expect(db.empresa.create).toHaveBeenCalledWith(expect.objectContaining({ data: dto }));
  });
  it('ADMIN atualiza somente os campos enviados, permitindo limpar campos opcionais', async () => {
    await service.update(admin, 10, { nome_fantasia: null, email: null });
    expect(db.empresa.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 10 }, data: { nome_fantasia: null, email: null } }));
  });
  it.each(['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'] as const)('serviço também nega escrita de %s', async (tipo) => {
    await expect(service.create({ ...admin, tipo }, dto)).rejects.toThrow(ForbiddenException);
    await expect(service.update({ ...admin, tipo }, 10, { status: 'inativo' })).rejects.toThrow(ForbiddenException);
    expect(db.empresa.create).not.toHaveBeenCalled();
    expect(db.empresa.update).not.toHaveBeenCalled();
  });
  it('PATCH vazio não grava', async () => {
    await expect(service.update(admin, 10, {})).rejects.toThrow(BadRequestException);
    expect(db.empresa.update).not.toHaveBeenCalled();
  });
  it.each([0, -1, 1.5, 2147483648])('ID inválido %s não consulta ou grava', async (id) => {
    await expect(service.findOne(admin, id)).rejects.toThrow(BadRequestException);
    await expect(service.update(admin, id, { status: 'inativo' })).rejects.toThrow(BadRequestException);
    expect(db.empresa.findFirst).not.toHaveBeenCalled();
    expect(db.empresa.update).not.toHaveBeenCalled();
  });
  it.each(['create', 'update'] as const)('%s traduz CPF/CNPJ duplicado em 409', async (method) => {
    db.empresa[method].mockRejectedValue(new Prisma.PrismaClientKnownRequestError('unique constraint', { code: 'P2002', clientVersion: 'test' }));
    const result = method === 'create' ? service.create(admin, dto) : service.update(admin, 10, dto);
    await expect(result).rejects.toThrow(ConflictException);
  });
  it('PATCH traduz registro inexistente em 404', async () => {
    db.empresa.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' }));
    await expect(service.update(admin, 999, dto)).rejects.toThrow(NotFoundException);
  });
});
