import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';

describe('Predições HTTP (JWT/autorização reais, Prisma simulado)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let links: any[];
  let users: any[];
  let lots: any[];
  let predictions: any[];
  let risk: any[];
  const routes = ['/predicoes/janelas', '/predicoes/talhoes', '/predicoes/vigor/T-01', '/predicoes/fatores', '/predicoes/modelo', '/predicoes/risco'];
  const timestamp = new Date('2026-11-27T09:00:00.123Z');
  const db = { usuario: { findUnique: vi.fn() }, usuario_Propriedade: { findMany: vi.fn() }, talhao: { findMany: vi.fn() }, $queryRaw: vi.fn() };
  const matches = (row: any, where: any): boolean => Object.entries(where).every(([key, value]: [string, any]) => {
    if (key === 'AND') return value.every((part: any) => matches(row, part));
    if (value && typeof value === 'object') {
      if ('not' in value) return row[key] !== value.not;
      if ('in' in value) return value.in.includes(row[key]);
      if ('equals' in value) return value.mode === 'insensitive' ? row[key].toLowerCase() === value.equals.toLowerCase() : row[key] === value.equals;
      throw new Error(`Mock de predicado não implementado: ${key}`);
    }
    return row[key] === value;
  });
  function get(path: string, userId?: number) {
    const req = request(app.getHttpServer()).get(path);
    return userId === undefined ? req : req.set('Authorization', `Bearer ${jwt.sign({ sub: userId, tokenVersion: 0 })}`);
  }
  beforeAll(async () => {
    const secret = randomBytes(32).toString('hex');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({ getOrThrow: () => secret, get: (key: string, fallback?: unknown) => key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init(); jwt = app.get(JwtService);
  });
  beforeEach(() => {
    vi.resetAllMocks();
    users = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM', 'PROPRIETARIO', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'].map((tipo, i) => ({ id: i + 1, tipo, nome: `Pessoa ${i + 1}`, email: `p${i + 1}@example.com`, status: 'ATIVO', tokenVersion: 0 }));
    links = [
      { usuario_id: 2, propriedade_id: 101, papel_vinculo: 'PROPRIETARIO', status: 'ativo' },
      { usuario_id: 3, propriedade_id: 101, papel_vinculo: 'PRODUTOR', status: 'ativo' },
      { usuario_id: 4, propriedade_id: 101, papel_vinculo: 'AGRONOMO', status: 'ativo' },
      { usuario_id: 5, propriedade_id: 101, papel_vinculo: 'PROPRIETARIO', status: 'ativo' },
      { usuario_id: 7, propriedade_id: 202, papel_vinculo: 'PROPRIETARIO', status: 'inativo' },
      { usuario_id: 8, propriedade_id: 101, papel_vinculo: 'ADMIN', status: 'ativo' },
      { usuario_id: 9, propriedade_id: 303, papel_vinculo: 'AGRONOMO', status: 'ativo' },
    ];
    lots = [{ codigo: 'T-01', propriedade_id: 101 }, { codigo: 'T-02', propriedade_id: 202 }, { codigo: 'BV-03', propriedade_id: 202 }, { codigo: null, propriedade_id: 101 }, { codigo: null, propriedade_id: 303 }];
    predictions = ['T-01', 'T-02', 'BV-03', 'TI-02'].map((talhao_codigo) => ({ talhao_codigo, cultura: 'Manga', variedade: 'Palmer', produtividade_prevista: new Prisma.Decimal('20.5'), produtividade_p05: null, produtividade_p95: 25, variacao_safra_anterior_pct: 0, colheita_inicio: new Date('2026-12-08Z'), colheita_fim: null, confianca_colheita_pct: 73, gerado_em: timestamp, exportacao_inicio: new Date('2026-12-15Z'), exportacao_fim: null, destino_exportacao: 'Filadélfia (EUA)', motivo: null }));
    risk = [
      { talhao_codigo: 'T-01', fazenda_id: 1n, nivel: 'Moderado', motivo: 'Risco local autorizado', pontos: 4n, gerado_em: timestamp },
      // Same analytic farm, different Prisma property. Farm-wide text must never leak this plot.
      { talhao_codigo: 'T-02', fazenda_id: 1n, nivel: 'Alto', motivo: 'Informação de terceiro', pontos: 10n, gerado_em: timestamp },
      { talhao_codigo: 'BV-03', fazenda_id: 2n, nivel: 'Baixo', motivo: null, pontos: 0n, gerado_em: timestamp },
      { talhao_codigo: 'TI-02', fazenda_id: 3n, nivel: 'Alto', motivo: null, pontos: 9n, gerado_em: timestamp },
    ];
    db.usuario.findUnique.mockImplementation(async ({ where }) => users.find((u) => u.id === where.id) ?? null);
    db.usuario_Propriedade.findMany.mockImplementation(async ({ where }) => links.filter((l) => matches(l, where)));
    db.talhao.findMany.mockImplementation(async ({ where }) => lots.filter((lot) => matches(lot, where)).map(({ codigo }) => ({ codigo })));
    db.$queryRaw.mockImplementation(async (sql: Prisma.Sql) => {
      // Simulate parameterized SQL at the persistence boundary, including projection/order.
      // Codes must appear only in values, never inside the SQL text.
      const selected = (rows: any[]) => sql.values.length ? rows.filter((row) => sql.values.includes(row.talhao_codigo)) : rows;
      const columns = (rows: any[], keys: string[]) => rows.map((row) => Object.fromEntries(keys.map((key) => [key, row[key]])));
      if (sql.sql.includes('FROM analytics.predicoes_talhao')) {
        const rows = selected(predictions).toSorted((a, b) => a.talhao_codigo.localeCompare(b.talhao_codigo));
        if (sql.sql.includes('AS destino')) return rows.map((r) => ({ ...Object.fromEntries(['talhao_codigo', 'colheita_inicio', 'colheita_fim', 'exportacao_inicio', 'exportacao_fim', 'motivo'].map((key) => [key, r[key]])), destino: r.destino_exportacao, confianca: r.confianca_colheita_pct }));
        return columns(rows, ['talhao_codigo', 'cultura', 'variedade', 'produtividade_prevista', 'produtividade_p05', 'produtividade_p95', 'variacao_safra_anterior_pct', 'colheita_inicio', 'colheita_fim', 'confianca_colheita_pct', 'gerado_em']);
      }
      if (sql.sql.includes('FROM analytics.vigor_medido')) return columns(selected([{ talhao_codigo: 'T-01', data: new Date('2026-11-20Z'), vigor: new Prisma.Decimal('0.59'), observado: false }]), ['data', 'vigor', 'observado']);
      if (sql.sql.includes('FROM analytics.predicoes_vigor_curva')) return columns(selected([{ talhao_codigo: 'T-01', data: new Date('2026-12-01Z'), vigor_previsto: 0.61, vigor_p05: 0.55, vigor_p95: null }]), ['data', 'vigor_previsto', 'vigor_p05', 'vigor_p95']);
      if (sql.sql.includes('FROM analytics.modelo_fatores')) return [{ fator: 'Temperatura', peso_pct: new Prisma.Decimal('40.5') }];
      if (sql.sql.includes('FROM analytics.modelo_metadados')) return [{ n_safras: 120n, n_sensores: 36n, treinado_em: timestamp }];
      if (sql.sql.includes('FROM analytics.risco_climatico_talhao')) return selected(risk).toSorted((a, b) => a.talhao_codigo.localeCompare(b.talhao_codigo));
      throw new Error('Consulta fora do contrato ou tabela global de risco proibida');
    });
  });
  afterAll(async () => { await app?.close(); });

  it.each(routes)('%s exige JWT (chaves técnicas não autenticam)', async (path) => {
    await get(path).expect(401);
    await get(path).set('x-pipeline-key', randomBytes(32).toString('hex')).set('x-api-key', randomBytes(32).toString('hex')).expect(401);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it.each(routes)('%s rejeita COMUM mesmo com vínculo de proprietário', async (path) => {
    await get(path, 5).expect(403);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it.each([2, 3, 4])('perfil classificado %s consulta apenas os códigos das propriedades autorizadas', async (userId) => {
    for (const path of ['/predicoes/janelas', '/predicoes/talhoes']) {
      const result = await get(path, userId).expect(200);
      expect(result.body.map((r: any) => r.talhao_codigo)).toEqual(['T-01']);
    }
    await get('/predicoes/vigor/T-02', userId).expect(404);
    const result = await get('/predicoes/risco', userId).expect(200);
    expect(result.body.fazendas).toEqual([{ fazenda_id: 1, nivel: 'Moderado', talhoes_em_risco: 'T-01', resumo: null, gerado_em: timestamp.toISOString() }]);
    expect(result.body.talhoes.map((r: any) => r.talhao_codigo)).toEqual(['T-01']);
    expect(JSON.stringify(result.body)).not.toContain('Informação de terceiro');
    expect(JSON.stringify(result.body)).not.toContain('T-02');
  });
  it('ADMIN tem acesso global, inclusive códigos ainda não importados', async () => {
    const result = await get('/predicoes/talhoes', 1).expect(200);
    expect(result.body.map((r: any) => r.talhao_codigo)).toEqual(['BV-03', 'T-01', 'T-02', 'TI-02']);
    expect(db.talhao.findMany).not.toHaveBeenCalled();
    const riskResult = await get('/predicoes/risco', 1).expect(200);
    expect(riskResult.body.fazendas).toHaveLength(3);
    expect(riskResult.body.fazendas.find((f: any) => f.fazenda_id === 1).nivel).toBe('Alto');
  });
  it.each(['/predicoes/janelas', '/predicoes/talhoes', '/predicoes/risco'])('filtro só restringe %s, mesmo misturando códigos próprios e de terceiros', async (path) => {
    const mixed = await get(`${path}?talhoes=T-01,T-02,BV-03`, 2).expect(200);
    const rows = path.endsWith('risco') ? mixed.body.talhoes : mixed.body;
    expect(rows.map((r: any) => r.talhao_codigo)).toEqual(['T-01']);
    const third = await get(`${path}?talhoes=T-02`, 2).expect(200);
    expect(third.body).toEqual(path.endsWith('risco') ? { fazendas: [], talhoes: [] } : []);
    const admin = await get(`${path}?talhoes=T-01`, 1).expect(200);
    expect((path.endsWith('risco') ? admin.body.talhoes : admin.body).map((r: any) => r.talhao_codigo)).toEqual(['T-01']);
  });
  it('janelas e vigor mantêm aliases, tipos, datas e nulls do contrato', async () => {
    const result = await get('/predicoes/janelas?talhoes=%20t-01%20', 2).expect(200);
    expect(result.body).toEqual([{ talhao_codigo: 'T-01', colheita_inicio: '2026-12-08', colheita_fim: null, exportacao_inicio: '2026-12-15', exportacao_fim: null, motivo: null, destino: 'Filadélfia (EUA)', confianca: 73 }]);
    const vigor = await get('/predicoes/vigor/t-01', 2).expect(200);
    expect(vigor.body).toEqual({ medido: [{ data: '2026-11-20', vigor: 0.59, observado: false }], previsto: [{ data: '2026-12-01', vigor_previsto: 0.61, vigor_p05: 0.55, vigor_p95: null }] });
    const filtered = await get('/predicoes/vigor/T-01?talhoes=BV-03', 2).expect(200);
    expect(filtered.body).toEqual({ medido: [], previsto: [] });
  });
  it.each([1, 2, 3, 4, 6, 7, 8, 9])('fatores e modelo são globais para perfil classificado %s, mesmo sem vínculo operacional', async (userId) => {
    const factors = await get('/predicoes/fatores?talhoes=T-02', userId).expect(200);
    expect(factors.body).toEqual([{ fator: 'Temperatura', peso_pct: 40.5 }]);
    const model = await get('/predicoes/modelo', userId).expect(200);
    expect(model.body).toEqual({ n_safras: 120, n_sensores: 36, treinado_em: timestamp.toISOString() });
  });
  it.each([6, 7, 8])('sem vínculo ativo válido, usuário %s não consulta dados por talhão', async (userId) => {
    for (const path of ['/predicoes/janelas', '/predicoes/talhoes', '/predicoes/vigor/T-01', '/predicoes/risco']) await get(path, userId).expect(403);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('propriedade autorizada sem códigos importados retorna vazio, nunca global', async () => {
    for (const path of ['/predicoes/janelas', '/predicoes/talhoes']) expect((await get(path, 9).expect(200)).body).toEqual([]);
    expect((await get('/predicoes/risco', 9).expect(200)).body).toEqual({ fazendas: [], talhoes: [] });
    await get('/predicoes/vigor/T-01', 9).expect(404);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('revogação de vínculo vale na requisição seguinte com o mesmo JWT', async () => {
    const token = jwt.sign({ sub: 2, tokenVersion: 0 });
    await request(app.getHttpServer()).get('/predicoes/talhoes').set('Authorization', `Bearer ${token}`).expect(200);
    links[0].status = 'inativo';
    await request(app.getHttpServer()).get('/predicoes/talhoes').set('Authorization', `Bearer ${token}`).expect(403);
  });
  it('tokens inválidos, expirados e revogados são rejeitados', async () => {
    await get('/predicoes/talhoes').set('Authorization', 'Bearer invalido').expect(401);
    await get('/predicoes/talhoes').set('Authorization', `Bearer ${jwt.sign({ sub: 2, tokenVersion: 0 }, { expiresIn: -1 })}`).expect(401);
    users[1].tokenVersion = 1;
    await get('/predicoes/talhoes', 2).expect(401);
  });
  it.each(['talhoes=', 'talhoes=T-01,,T-02', 'talhoes=T-01&talhoes=T-02', 'talhoes=T-01%27%3BSELECT%201', 'fazenda_id=1'])('valida filtros sem injeção ou bypass: %s', async (query) => {
    await get(`/predicoes/talhoes?${query}`, 1).expect(400);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('não aceita código inválido no parâmetro de vigor', async () => {
    await get('/predicoes/vigor/T%27-01', 1).expect(400);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('dados analíticos ausentes não geram fallback simulado', async () => {
    db.$queryRaw.mockResolvedValue([]);
    for (const path of ['/predicoes/janelas', '/predicoes/talhoes', '/predicoes/fatores']) expect((await get(path, 1).expect(200)).body).toEqual([]);
    expect((await get('/predicoes/vigor/T-01', 2).expect(200)).body).toEqual({ medido: [], previsto: [] });
    expect((await get('/predicoes/modelo', 1).expect(200)).body).toEqual({ n_safras: null, n_sensores: null, treinado_em: null });
    expect((await get('/predicoes/risco', 1).expect(200)).body).toEqual({ fazendas: [], talhoes: [] });
  });
  it.each(routes)('%s retorna 503 para analytics indisponível sem expor detalhes do driver', async (path) => {
    db.$queryRaw.mockRejectedValue({ code: 'P2010', meta: { code: '3F000', message: 'private-connection-details' } });
    const result = await get(path, 1).expect(503);
    expect(result.body.message).toBe('Dados analíticos indisponíveis no momento');
    expect(JSON.stringify(result.body)).not.toContain('private-connection-details');
  });
});
