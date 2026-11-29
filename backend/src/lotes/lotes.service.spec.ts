import { BadRequestException, ConflictException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LotesService } from './lotes.service.js';
import { CreateLoteDto } from './dto/create-lote.dto.js';
import { UpdateLoteDto } from './dto/update-lote.dto.js';
import { ListLotesDto } from './dto/list-lotes.dto.js';
import { Prisma } from '../generated/prisma/client.js';

const propriedade = { id: 1, area_total: 10 };
const detalhe = {
  id: 10,
  propriedade_id: 1,
  nome: 'Lote MVP',
  area: 3,
  status: 'ativo',
  culturas: [],
};

describe('LotesService', () => {
  let tx: {
    propriedade: { findUnique: ReturnType<typeof vi.fn> };
    cultura: { findUnique: ReturnType<typeof vi.fn> };
    talhao: {
      findFirst: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    talhao_Cultura: {
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    colheita: {
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };
  let db: { $transaction: ReturnType<typeof vi.fn>; talhao: object };
  let service: LotesService;

  beforeEach(() => {
    tx = {
      propriedade: { findUnique: vi.fn().mockResolvedValue(propriedade) },
      cultura: { findUnique: vi.fn().mockResolvedValue({ id: 2 }) },
      talhao: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(detalhe),
        create: vi.fn().mockResolvedValue({ id: 10 }),
        update: vi.fn(),
      },
      talhao_Cultura: {
        create: vi.fn().mockResolvedValue({ id: 20 }),
        update: vi.fn(),
      },
      colheita: { create: vi.fn(), update: vi.fn() },
    };
    db = {
      $transaction: vi
        .fn()
        .mockImplementation((callback: (client: typeof tx) => unknown) =>
          callback(tx),
        ),
      talhao: tx.talhao,
    };
    service = new LotesService(db as unknown as PrismaService);
  });

  it('cadastra lote, plantio e previsão na mesma transação', async () => {
    const poligono = [
      [-9.39, -40.5],
      [-9.39, -40.49],
      [-9.4, -40.49],
    ];
    const resultado = await service.create({
      nome: 'Lote MVP',
      propriedade_id: 1,
      cultura_id: 2,
      area: 3,
      poligono,
      data_plantio: '2026-10-01',
      previsao_colheita: '2027-01-15',
      situacao: 'ativo',
    } as Parameters<LotesService['create']>[0]);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.talhao.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ poligono }),
    });
    expect(tx.talhao_Cultura.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ talhao_id: 10, cultura_id: 2 }),
    });
    expect(tx.colheita.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        talhao_cultura_id: 20,
        status: 'PLANEJADA',
      }),
    });
    expect(resultado).toEqual(detalhe);
  });

  it('rejeita novo lote com área superior à área total da propriedade', async () => {
    await expect(service.create({
      nome: 'Área ampliada',
      propriedade_id: 1,
      cultura_id: 2,
      area: 11,
      data_plantio: '2026-10-01',
      situacao: 'ativo',
    })).rejects.toThrow(BadRequestException);
    expect(tx.talhao.create).not.toHaveBeenCalled();
  });

  it('rejeita previsão anterior ao plantio antes de abrir transação', async () => {
    expect(() =>
      service.create({
        nome: 'Datas inválidas',
        propriedade_id: 1,
        cultura_id: 2,
        area: 1,
        data_plantio: '2026-10-10',
        previsao_colheita: '2026-10-01',
        situacao: 'ativo',
      }),
    ).toThrow(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('não permite substituir a cultura de plantio existente', async () => {
    tx.talhao.findUnique.mockResolvedValueOnce({
      ...detalhe,
      culturas: [
        {
          id: 20,
          cultura_id: 2,
          data_plantio: new Date('2026-10-01T00:00:00Z'),
          status: 'ativo',
          colheitas: [],
        },
      ],
    });
    await expect(service.update(10, { cultura_id: 3 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.talhao.update).not.toHaveBeenCalled();
  });

  it('DELETE inativa somente talhão, sem alterar ou remover relações', async () => {
    tx.talhao.update.mockResolvedValue({ ...detalhe, status: 'inativo' });
    const result = await service.remove(10, [1]);
    expect(result.status).toBe('inativo');
    expect(tx.talhao.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 10, AND: [{ propriedade_id: { in: [1] } }] }, data: { status: 'inativo' },
    }));
    expect(tx.talhao_Cultura.update).not.toHaveBeenCalled();
    expect(tx.colheita.update).not.toHaveBeenCalled();
    expect(tx.talhao_Cultura.create).not.toHaveBeenCalled();
    expect(tx.colheita.create).not.toHaveBeenCalled();
  });
  it('DELETE sem registro autorizado não grava', async () => {
    tx.talhao.findUnique.mockResolvedValue(null);
    await expect(service.remove(10, [])).rejects.toThrow(NotFoundException);
    expect(tx.talhao.update).not.toHaveBeenCalled();
  });
  it('valida a existência da propriedade e da cultura no cadastro', async () => {
    const dto = { nome: 'Teste', propriedade_id: 1, cultura_id: 2, area: 2, data_plantio: '2026-01-01', situacao: 'ativo' } as const;
    tx.propriedade.findUnique.mockResolvedValueOnce(null);
    await expect(service.create(dto)).rejects.toThrow(NotFoundException);
    tx.cultura.findUnique.mockResolvedValueOnce(null);
    await expect(service.create(dto)).rejects.toThrow(NotFoundException);
    expect(tx.talhao.create).not.toHaveBeenCalled();
  });
  it.each([0, -1, NaN, Infinity])('rejeita área não positiva/finita %s', async (area) => {
    await expect(service.create({ nome: 'Teste', propriedade_id: 1, cultura_id: 2, area, data_plantio: '2026-01-01', situacao: 'ativo' })).rejects.toThrow(BadRequestException);
    expect(tx.talhao.create).not.toHaveBeenCalled();
  });
  it('não altera coordenadas nem inventa polígono no cadastro sem geometria', async () => {
    await service.create({ nome: 'Teste', propriedade_id: 1, cultura_id: 2, area: 2, data_plantio: '2026-01-01', situacao: 'ativo' });
    const data = tx.talhao.create.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('poligono');
    expect(data).not.toHaveProperty('latitude');
    expect(data).not.toHaveProperty('longitude');
  });
  it('poligono null é persistido como SQL NULL', async () => {
    await service.create({ nome: 'Teste', propriedade_id: 1, cultura_id: 2, area: 2, poligono: null, data_plantio: '2026-01-01', situacao: 'ativo' });
    expect(tx.talhao.create.mock.calls[0][0].data.poligono).toBe(Prisma.DbNull);
  });
  it('PATCH de registro legado com área excedente permite renomear sem converter a área', async () => {
    tx.talhao.findUnique.mockResolvedValue({ ...detalhe, area: 11, culturas: [{ id: 20, cultura_id: 2, data_plantio: new Date('2026-01-01'), status: 'ativo', colheitas: [] }] });
    await service.update(10, { nome: 'Nome novo' });
    expect(tx.talhao.update.mock.calls[0][0].data).toEqual({ nome: 'Nome novo' });
    await expect(service.update(10, { area: 11 })).rejects.toThrow(BadRequestException);
  });

  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const codigoInput = { nome: 'Teste', propriedade_id: 1, cultura_id: 2, area: 2, data_plantio: '2026-01-01', situacao: 'ativo' } as const;
  const comPlantio = (codigo: string | null) => ({ ...detalhe, codigo, culturas: [{ id: 20, cultura_id: 2, data_plantio: new Date('2026-01-01'), status: 'ativo', colheitas: [] }] });
  it.each([CreateLoteDto, UpdateLoteDto, ListLotesDto])('normaliza codigo no DTO %s', async (metatype) => {
    const dto = await pipe.transform({ ...(metatype === CreateLoteDto ? codigoInput : {}), codigo: ' bv-03 ' }, { type: 'body', metatype });
    expect(dto.codigo).toBe('BV-03');
  });
  it.each([null, '', '   ', 123, ['T-01']])('rejeita código inválido %j em cadastro, edição e filtro', async (codigo) => {
    for (const metatype of [CreateLoteDto, UpdateLoteDto, ListLotesDto]) {
      await expect(pipe.transform({ ...(metatype === CreateLoteDto ? codigoInput : {}), codigo }, { type: 'body', metatype })).rejects.toThrow(BadRequestException);
    }
  });
  it('persiste código normalizado e não gera código quando omitido', async () => {
    await service.create({ ...codigoInput, codigo: ' t-01 ' }, [1]);
    expect(tx.talhao.create.mock.calls[0][0].data.codigo).toBe('T-01');
    await service.create(codigoInput, [1]);
    expect(tx.talhao.create.mock.calls[1][0].data).not.toHaveProperty('codigo');
  });
  it('permite primeira atribuição e reenvio do código sem sobrescrever atribuição concorrente', async () => {
    tx.talhao.findUnique.mockResolvedValue(comPlantio(null));
    await service.update(10, { codigo: ' ti-02 ' }, [1]);
    expect(tx.talhao.update).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: 10, AND: [{ propriedade_id: { in: [1] } }, { codigo: null }] }, data: { codigo: 'TI-02' } }));
    tx.talhao.findUnique.mockResolvedValue(comPlantio('TI-02'));
    await service.update(10, { codigo: ' ti-02 ' }, [1]);
    await expect(service.update(10, { codigo: 'TI-03' }, [1])).rejects.toThrow(ConflictException);
    expect(tx.talhao.update).toHaveBeenCalledTimes(2);
  });
  it('traduz violação PostgreSQL/Prisma P2002 em conflito no cadastro e edição', async () => {
    const unique = new Prisma.PrismaClientKnownRequestError('unique violation', { code: 'P2002', clientVersion: 'test', meta: { target: ['codigo'] } });
    tx.talhao.create.mockRejectedValueOnce(unique);
    await expect(service.create({ ...codigoInput, codigo: 'T-01' }, [1])).rejects.toThrow(ConflictException);
    tx.talhao.findUnique.mockResolvedValue(comPlantio(null));
    tx.talhao.update.mockRejectedValueOnce(unique);
    await expect(service.update(10, { codigo: 'T-01' }, [1])).rejects.toThrow(ConflictException);
  });
  it('nega atribuição concorrente sem substituir o código que já foi salvo', async () => {
    tx.talhao.findUnique.mockResolvedValue(comPlantio(null));
    tx.talhao.update.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('changed', { code: 'P2025', clientVersion: 'test' }));
    await expect(service.update(10, { codigo: 'T-01' }, [1])).rejects.toThrow(ConflictException);
  });
  it('mantém código e escopo no mesmo filtro, incluindo escopo vazio', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    db.talhao = { ...tx.talhao, findMany };
    expect(await service.findAll({ codigo: ' bv-03 ', propriedade_id: 2 }, [1])).toEqual([]);
    expect(findMany.mock.calls[0][0].where.AND).toEqual([{ propriedade_id: { in: [1] } }, { propriedade_id: 2 }, { codigo: 'BV-03' }]);
    await service.findAll({ codigo: 'BV-03' }, []);
    expect(findMany.mock.calls[1][0].where.AND[0]).toEqual({ propriedade_id: { in: [] } });
  });
  it.each([true, false, '', '   '])('DTO não transforma área inválida %j em número válido', async (area) => {
    await expect(pipe.transform({ nome: 'Teste', propriedade_id: 1, cultura_id: 2, area, data_plantio: '2026-01-01', situacao: 'ativo' }, { type: 'body', metatype: CreateLoteDto })).rejects.toThrow(BadRequestException);
  });
  it.each([
    [], [[0, 0], [1, 1]], [[0, 0], [0, 0], [1, 1]],
    [[91, 0], [0, 0], [1, 1]], [[0, 181], [0, 0], [1, 1]],
    [['0', 0], [0, 0], [1, 1]], [[NaN, 0], [0, 0], [1, 1]],
    { type: 'Polygon', coordinates: [] },
  ].map((poligono) => [poligono]))('rejeita polígono inválido %j', async (poligono) => {
    await expect(pipe.transform({ nome: 'Teste', propriedade_id: 1, cultura_id: 2, area: 2, poligono, data_plantio: '2026-01-01', situacao: 'ativo' }, { type: 'body', metatype: CreateLoteDto })).rejects.toThrow(BadRequestException);
  });
  it.each(['nome', 'area', 'cultura_id', 'propriedade_id', 'data_plantio', 'situacao', 'previsao_colheita'])('PATCH não aceita null em %s', async (field) => {
    await expect(pipe.transform({ [field]: null }, { type: 'body', metatype: UpdateLoteDto })).rejects.toThrow(BadRequestException);
  });
});
