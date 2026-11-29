import { BadRequestException, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthorizationService } from '../auth/authorization.service.js';
import type { AuthenticatedUser } from '../auth/auth.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CreatePropriedadeDto } from './dto/create-propriedade.dto.js';
import { PropriedadesService } from './propriedades.service.js';

describe('PropriedadesService', () => {
  const admin: AuthenticatedUser = { id: 1, nome: 'Admin', email: 'admin@example.com', tipo: 'ADMIN' };
  const owner: AuthenticatedUser = { ...admin, id: 2, tipo: 'PROPRIETARIO' };
  const input = { empresa_id: 1, nome: 'Fazenda', municipio: 'Petrolina', estado: 'PE', area_total: 20, status: 'ativo' };
  const property = { id: 10, ...input, latitude: null, longitude: null, empresa: { id: 1, razao_social: 'Empresa', nome_fantasia: null } };
  let db: ReturnType<typeof mockDb>;
  let service: PropriedadesService;
  function mockDb() {
    return {
      propriedade: {
        findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(property),
        create: vi.fn().mockResolvedValue(property), update: vi.fn().mockResolvedValue(property),
      },
      empresa: { findUnique: vi.fn().mockResolvedValue({ id: 1 }) },
      usuario_Propriedade: { findMany: vi.fn().mockResolvedValue([{ propriedade_id: 10, papel_vinculo: 'PROPRIETARIO' }]) },
      $transaction: vi.fn(),
    };
  }
  beforeEach(() => {
    db = mockDb();
    db.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(db));
    const prisma = db as unknown as PrismaService;
    service = new PropriedadesService(prisma, new AuthorizationService(prisma));
  });

  it('ADMIN lista globalmente sem vínculos ou filtro por talhões', async () => {
    await expect(service.findAll(admin)).resolves.toEqual([]);
    expect(db.propriedade.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { AND: [{}, {}] } }));
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
    const select = db.propriedade.findMany.mock.calls[0][0].select;
    expect(select).toEqual({
      id: true, empresa_id: true, nome: true, municipio: true, estado: true,
      latitude: true, longitude: true, area_total: true, status: true,
      empresa: { select: { id: true, razao_social: true, nome_fantasia: true } },
    });
  });
  it('combina empresa_id com propriedades autorizadas sem substituir o escopo', async () => {
    await service.findAll(owner, { empresa_id: 2 });
    expect(db.propriedade.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { AND: [{ id: { in: [10] } }, { empresa_id: 2 }] },
    }));
    expect(db.usuario_Propriedade.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { usuario_id: 2, status: { equals: 'ativo', mode: 'insensitive' } },
    }));
  });
  it('sem vínculo mantém escopo vazio, nunca global', async () => {
    db.usuario_Propriedade.findMany.mockResolvedValue([]);
    await service.findAll(owner);
    expect(db.propriedade.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { AND: [{ id: { in: [] } }, {}] } }));
  });
  it('COMUM ignora vínculos e não edita', async () => {
    await service.findAll({ ...owner, tipo: 'COMUM' });
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
    await expect(service.update({ ...owner, tipo: 'COMUM' }, 10, { nome: 'Outro' })).rejects.toThrow(ForbiddenException);
  });
  it('GET inexistente ou fora do escopo retorna 404', async () => {
    db.propriedade.findFirst.mockResolvedValue(null);
    await expect(service.findOne(owner, 20)).rejects.toThrow(NotFoundException);
    expect(db.propriedade.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { AND: [{ id: 20 }, { id: { in: [10] } }] } }));
  });
  it('ADMIN valida empresa e cria sem criar vínculos', async () => {
    await expect(service.create(admin, input)).resolves.toEqual(property);
    expect(db.empresa.findUnique).toHaveBeenCalledWith({ where: { id: 1 }, select: { id: true } });
    expect(db.propriedade.create).toHaveBeenCalledWith(expect.objectContaining({ data: input }));
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
  });
  it('empresa inexistente impede cadastro', async () => {
    db.empresa.findUnique.mockResolvedValue(null);
    await expect(service.create(admin, input)).rejects.toThrow(NotFoundException);
    expect(db.propriedade.create).not.toHaveBeenCalled();
  });
  it.each(['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'] as const)('%s não cadastra propriedades', async (tipo) => {
    await expect(service.create({ ...owner, tipo }, input)).rejects.toThrow(ForbiddenException);
    expect(db.propriedade.create).not.toHaveBeenCalled();
  });
  it('proprietário pode editar com predicado de vínculo ativo na própria escrita', async () => {
    await service.update(owner, 10, { latitude: null, longitude: 0, area_total: 30 });
    expect(db.propriedade.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 10, AND: [{ id: { in: [10] }, usuarios: { some: { usuario_id: 2, papel_vinculo: 'PROPRIETARIO', status: { equals: 'ativo', mode: 'insensitive' } } } }] },
      data: { latitude: null, longitude: 0, area_total: 30 },
    }));
  });
  it.each(['PRODUTOR', 'AGRONOMO', 'DESCONHECIDO'])('papel local %s não edita mesmo com perfil global de proprietário', async (papel_vinculo) => {
    db.usuario_Propriedade.findMany.mockResolvedValue([{ propriedade_id: 10, papel_vinculo }]);
    await expect(service.update(owner, 10, { nome: 'Outro' })).rejects.toThrow(ForbiddenException);
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it.each([1, 2])('proprietário não envia empresa_id=%i, mesmo sem alteração efetiva', async (empresa_id) => {
    await expect(service.update(owner, 10, { empresa_id })).rejects.toThrow(ForbiddenException);
    expect(db.empresa.findUnique).not.toHaveBeenCalled();
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it('ADMIN pode trocar empresa após validar existência', async () => {
    await service.update(admin, 10, { empresa_id: 2 });
    expect(db.empresa.findUnique).toHaveBeenCalledWith({ where: { id: 2 }, select: { id: true } });
    expect(db.propriedade.update).toHaveBeenCalledWith(expect.objectContaining({ data: { empresa_id: 2 } }));
  });
  it('ADMIN não troca para empresa inexistente', async () => {
    db.empresa.findUnique.mockResolvedValue(null);
    await expect(service.update(admin, 10, { empresa_id: 999 })).rejects.toThrow(NotFoundException);
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it('PATCH vazio não grava', async () => {
    await expect(service.update(admin, 10, {})).rejects.toThrow(BadRequestException);
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it.each([0, -1, 1.5, 2147483648])('identificador inválido %s não consulta/grava', async (id) => {
    await expect(service.findOne(admin, id)).rejects.toThrow(BadRequestException);
    await expect(service.update(admin, id, { nome: 'Outro' })).rejects.toThrow(BadRequestException);
    await expect(service.findAll(admin, { empresa_id: id })).rejects.toThrow(BadRequestException);
  });
  it('P2025 em escrita restrita retorna 404', async () => {
    db.propriedade.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' }));
    await expect(service.update(owner, 20, { nome: 'Outro' })).rejects.toThrow(NotFoundException);
  });
  it('P2003 ao perder referência de empresa retorna 400', async () => {
    db.propriedade.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('foreign key', { code: 'P2003', clientVersion: 'test' }));
    await expect(service.create(admin, input)).rejects.toThrow(BadRequestException);
  });
  it.each([{ latitude: NaN }, { longitude: Infinity }, { area_total: Infinity }, { area_total: NaN }])(
    'DTO rejeita números não finitos %j', async (values) => {
      const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
      await expect(pipe.transform({ ...input, ...values }, { type: 'body', metatype: CreatePropriedadeDto })).rejects.toThrow(BadRequestException);
    },
  );
});
