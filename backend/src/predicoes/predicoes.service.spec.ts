import { NotFoundException, ServiceUnavailableException, BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { analyticsJson, PredicoesService } from './predicoes.service.js';

describe('PredicoesService (Prisma simulado)', () => {
  let service: PredicoesService;
  const db = { talhao: { findMany: vi.fn() }, $queryRaw: vi.fn() };
  beforeEach(() => {
    vi.resetAllMocks();
    db.talhao.findMany.mockResolvedValue([{ codigo: 'T-01' }]);
    db.$queryRaw.mockResolvedValue([]);
    service = new PredicoesService(db as unknown as PrismaService);
  });

  it('ADMIN consulta analytics globalmente sem depender do cadastro importado', async () => {
    await service.talhoes(null);
    const sql = db.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(sql.sql).toContain('FROM analytics.predicoes_talhao');
    expect(sql.sql).not.toContain('WHERE');
    expect(db.talhao.findMany).not.toHaveBeenCalled();
  });
  it('escopo contextual e filtro são intersectados antes do SQL analítico', async () => {
    await service.janelas([101], 'T-01,BV-03');
    expect(db.talhao.findMany).toHaveBeenCalledWith({ where: { AND: [{ propriedade_id: { in: [101] } }, { codigo: { not: null } }, { codigo: { in: ['T-01', 'BV-03'] } }] }, select: { codigo: true } });
    const sql = db.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(sql.values).toEqual(['T-01']);
    expect(sql.sql).toContain('WHERE talhao_codigo IN (?)');
    expect(sql.sql).not.toContain('T-01');
    expect(sql.sql).not.toContain('fazenda_id =');
    expect(sql.sql).toContain('destino_exportacao AS destino');
  });
  it('filtro também restringe ADMIN e normaliza/deduplica códigos', async () => {
    await service.talhoes(null, ' t-01 ,T-01, bv-03 ');
    expect(db.$queryRaw.mock.calls[0][0].values).toEqual(['T-01', 'BV-03']);
  });
  it.each(['janelas', 'talhoes', 'risco'] as const)('%s sem códigos cadastrados não consulta analytics nem amplia acesso', async (method) => {
    db.talhao.findMany.mockResolvedValue([]);
    const result = await service[method]([101]);
    expect(result).toEqual(method === 'risco' ? { fazendas: [], talhoes: [] } : []);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it.each(['janelas', 'talhoes', 'risco'] as const)('%s sem escopo não assume ADMIN', async (method) => {
    await service[method]();
    expect(db.talhao.findMany).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('vigor fora do escopo é 404, sem consultar séries analíticas', async () => {
    db.talhao.findMany.mockResolvedValue([]);
    await expect(service.vigor('BV-03', [101])).rejects.toThrow(NotFoundException);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('filtro de vigor exclui o código autorizado sem incluir outros talhões', async () => {
    expect(await service.vigor('T-01', [101], 'BV-03')).toEqual({ medido: [], previsto: [] });
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('vigor parametriza o mesmo código nas duas séries e ordena por data', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ data: new Date('2026-11-20Z'), vigor: new Prisma.Decimal('0.59'), observado: false }]).mockResolvedValueOnce([{ data: new Date('2026-12-01Z'), vigor_previsto: null, vigor_p05: 0, vigor_p95: 0.66 }]);
    expect(await service.vigor('T-01', [101])).toEqual({ medido: [{ data: '2026-11-20', vigor: 0.59, observado: false }], previsto: [{ data: '2026-12-01', vigor_previsto: null, vigor_p05: 0, vigor_p95: 0.66 }] });
    expect(db.$queryRaw.mock.calls.map(([sql]) => sql.values)).toEqual([['T-01'], ['T-01']]);
    for (const [sql] of db.$queryRaw.mock.calls) expect(sql.sql).toContain('ORDER BY data');
  });
  it('vigor sem dados retorna as duas listas vazias', async () => {
    expect(await service.vigor('T-01', null)).toEqual({ medido: [], previsto: [] });
  });
  it('fatores usa somente o modelo global, ordem e limite do contrato', async () => {
    db.$queryRaw.mockResolvedValue([{ fator: 'Temperatura', peso_pct: new Prisma.Decimal('40.5') }]);
    expect(await service.fatores()).toEqual([{ fator: 'Temperatura', peso_pct: 40.5 }]);
    expect(db.$queryRaw.mock.calls[0][0].sql).toContain('ORDER BY peso_pct DESC LIMIT 5');
    expect(db.talhao.findMany).not.toHaveBeenCalled();
  });
  it('metadados preservam contagens e timestamp, sem inventar modelo', async () => {
    db.$queryRaw.mockResolvedValue([{ n_safras: 120n, n_sensores: 36n, treinado_em: new Date('2026-11-27T09:00:00.123Z') }]);
    expect(await service.modelo()).toEqual({ n_safras: 120, n_sensores: 36, treinado_em: '2026-11-27T09:00:00.123Z' });
    db.$queryRaw.mockResolvedValue([{ n_safras: null, n_sensores: null, treinado_em: null }]);
    expect(await service.modelo()).toEqual({ n_safras: null, n_sensores: null, treinado_em: null });
    db.$queryRaw.mockResolvedValue([]);
    expect(await service.modelo()).toEqual({ n_safras: null, n_sensores: null, treinado_em: null });
  });
  it('risco agrega somente linhas permitidas, preserva timestamp e não lê resumo global', async () => {
    db.$queryRaw.mockResolvedValue([
      { talhao_codigo: 'T-01', fazenda_id: 1n, nivel: 'Moderado', gerado_em: new Date('2026-11-27T09:00:00Z') },
      { talhao_codigo: 'T-02', fazenda_id: 1n, nivel: 'Baixo', gerado_em: null },
      { talhao_codigo: 'BV-01', fazenda_id: 2n, nivel: 'Alto', gerado_em: new Date('2026-11-26T09:00:00Z') },
    ]);
    const result = await service.risco(null) as any;
    expect(result.talhoes.map((r: any) => r.talhao_codigo)).toEqual(['T-01', 'BV-01']);
    expect(result.fazendas).toEqual([
      { fazenda_id: 1, nivel: 'Moderado', talhoes_em_risco: 'T-01', resumo: null, gerado_em: '2026-11-27T09:00:00.000Z' },
      { fazenda_id: 2, nivel: 'Alto', talhoes_em_risco: 'BV-01', resumo: null, gerado_em: '2026-11-26T09:00:00.000Z' },
    ]);
    expect(db.$queryRaw.mock.calls[0][0].sql).not.toContain('FROM analytics.risco_climatico_fazenda');
  });
  it('mantém valores nulos e distingue dados ausentes de risco baixo', async () => {
    db.$queryRaw.mockResolvedValue([{ talhao_codigo: 'T-01', fazenda_id: 1, nivel: null, pontos: null, gerado_em: null }]);
    expect(await service.risco(null)).toEqual({ fazendas: [{ fazenda_id: 1, nivel: null, talhoes_em_risco: '', resumo: null, gerado_em: null }], talhoes: [] });
  });
  it('resumo de risco mantém o timestamp mais recente com precisão de milissegundos', async () => {
    db.$queryRaw.mockResolvedValue([
      { talhao_codigo: 'T-01', fazenda_id: 1, nivel: 'Baixo', gerado_em: new Date('2026-11-27T09:00:00.001Z') },
      { talhao_codigo: 'T-02', fazenda_id: 1, nivel: 'Baixo', gerado_em: new Date('2026-11-27T09:00:00.999Z') },
    ]);
    expect((await service.risco(null) as any).fazendas[0].gerado_em).toBe('2026-11-27T09:00:00.999Z');
  });
  it.each(['janelas', 'talhoes', 'risco', 'fatores', 'modelo'] as const)('%s retorna 503 quando analytics está indisponível', async (method) => {
    db.$queryRaw.mockRejectedValue({ code: 'P2010', meta: { code: '42P01', message: 'sensitive driver details' } });
    const operation = ['fatores', 'modelo'].includes(method) ? (service[method] as () => Promise<unknown>)() : (service[method] as (scope: null) => Promise<unknown>)(null);
    await expect(operation).rejects.toThrow(ServiceUnavailableException);
    await expect(operation).rejects.not.toThrow('sensitive driver details');
  });
  it('falha de uma série de vigor não retorna resultado parcial inventado', async () => {
    db.$queryRaw.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('permission denied'));
    await expect(service.vigor('T-01', null)).rejects.toThrow(ServiceUnavailableException);
  });
  it.each(['', 'T-01,,BV-03', "T-01'); DROP TABLE x;--", 'x'.repeat(4097)])('rejeita filtro inválido %s', async (filter) => {
    await expect(service.talhoes(null, filter)).rejects.toThrow(BadRequestException);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('converte BigInt sem perda silenciosa, Decimal e datas, mantendo null/zero/false', () => {
    expect(analyticsJson({ n: 9007199254740993n, small: 3n, weight: new Prisma.Decimal('0.25'), data: new Date('2026-12-01Z'), gerado_em: new Date('2026-11-27T09:00:00Z'), motivo: null, zero: 0, observado: false })).toEqual({ n: '9007199254740993', small: 3, weight: 0.25, data: '2026-12-01', gerado_em: '2026-11-27T09:00:00.000Z', motivo: null, zero: 0, observado: false });
  });
});
