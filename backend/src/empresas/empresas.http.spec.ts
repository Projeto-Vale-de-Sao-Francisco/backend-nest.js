import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';

describe('Empresas HTTP (Prisma simulado, JWT e autorização reais)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const db = {
    usuario: { findUnique: vi.fn() },
    usuario_Propriedade: { findMany: vi.fn() },
    // A company-only link must never grant access to this module.
    usuario_Empresa: { findMany: vi.fn() },
    empresa: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  };
  const users = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM', 'PROPRIETARIO', 'PROPRIETARIO']
    .map((tipo, i) => ({ id: i + 1, nome: `Pessoa ${i + 1}`, email: `p${i + 1}@example.com`, tipo, status: 'ATIVO', tokenVersion: 0 }));
  const input = { razao_social: 'Empresa exemplo', cpf_cnpj: '11222333000181', tipo: 'produtora', status: 'ativo' };
  const company = (id: number) => ({ id, ...input, razao_social: `Empresa ${id}`, cpf_cnpj: id === 1 ? input.cpf_cnpj : '52998224725', nome_fantasia: null, telefone: null, email: null });
  function req(method: 'get' | 'post' | 'patch', path: string, userId?: number, body?: object) {
    const agent = request(app.getHttpServer());
    const result = method === 'get' ? agent.get(path) : method === 'post' ? agent.post(path) : agent.patch(path);
    if (userId !== undefined) result.set('Authorization', `Bearer ${jwt.sign({ sub: userId, tokenVersion: 0 })}`);
    if (body !== undefined) result.send(body);
    return result;
  }
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({
        getOrThrow: () => 'empresas-test-secret',
        get: (key: string, fallback?: unknown) => key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback,
      }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService);
  });
  beforeEach(() => {
    vi.resetAllMocks();
    db.usuario.findUnique.mockImplementation(async ({ where }) => users.find((u) => u.id === where.id) ?? null);
    db.usuario_Propriedade.findMany.mockImplementation(async ({ where }) => {
      const links = [
        { usuario_id: 2, propriedade_id: 10, papel_vinculo: 'PROPRIETARIO', status: 'ativo' },
        { usuario_id: 3, propriedade_id: 10, papel_vinculo: 'PRODUTOR', status: 'ativo' },
        { usuario_id: 4, propriedade_id: 10, papel_vinculo: 'AGRONOMO', status: 'ativo' },
        { usuario_id: 5, propriedade_id: 10, papel_vinculo: 'PROPRIETARIO', status: 'ativo' },
        { usuario_id: 7, propriedade_id: 20, papel_vinculo: 'PROPRIETARIO', status: 'inativo' },
      ];
      return links.filter((link) => link.usuario_id === where.usuario_id && link.status === where.status.equals);
    });
    const matches = (id: number, scope: any) => {
      if (scope.AND) return scope.AND.every((part: any) => matches(id, part));
      if (scope.id !== undefined && scope.id !== id) return false;
      if (scope.propriedades) return scope.propriedades.some.id.in.includes(id * 10);
      return true;
    };
    db.empresa.findMany.mockImplementation(async ({ where }) => [1, 2].filter((id) => matches(id, where)).map(company));
    db.empresa.findFirst.mockImplementation(async ({ where }) => {
      const id = [1, 2].find((value) => matches(value, where));
      return id === undefined ? null : company(id);
    });
    db.empresa.create.mockImplementation(async ({ data }) => ({ ...company(3), ...data }));
    db.empresa.update.mockImplementation(async ({ where, data }) => {
      if (![1, 2].includes(where.id)) throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' });
      return { ...company(where.id), ...data };
    });
  });
  afterAll(async () => { await app?.close(); });

  it.each([['get', '/empresas'], ['get', '/empresas/1'], ['post', '/empresas'], ['patch', '/empresas/1']] as const)(
    '%s %s exige JWT', async (method, path) => {
      await req(method, path, undefined, method === 'get' ? undefined : input).expect(401);
      expect(db.empresa.findMany).not.toHaveBeenCalled();
      expect(db.empresa.findFirst).not.toHaveBeenCalled();
      expect(db.empresa.create).not.toHaveBeenCalled();
      expect(db.empresa.update).not.toHaveBeenCalled();
    },
  );
  it('ADMIN lista e consulta empresas globalmente sem vínculos', async () => {
    const result = await req('get', '/empresas', 1).expect(200);
    expect(result.body.map((row: any) => row.id)).toEqual([1, 2]);
    await req('get', '/empresas/2', 1).expect(200).expect(company(2));
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
  });
  it.each([2, 3, 4])('perfil classificado %i consulta somente empresa das propriedades autorizadas', async (userId) => {
    await req('get', '/empresas', userId).expect(200).expect([company(1)]);
    await req('get', '/empresas/1', userId).expect(200).expect(company(1));
    await req('get', '/empresas/2', userId).expect(404);
    expect(db.usuario_Empresa.findMany).not.toHaveBeenCalled();
  });
  it.each([5, 6, 7])('usuário %i COMUM, sem vínculo ou vínculo inativo recebe [] e não acessa empresa', async (userId) => {
    await req('get', '/empresas', userId).expect(200).expect([]);
    await req('get', '/empresas/1', userId).expect(404);
    await req('get', '/empresas/2', userId).expect(404);
    expect(db.usuario_Empresa.findMany).not.toHaveBeenCalled();
  });
  it('papel desconhecido não concede acesso mesmo com perfil global de proprietário', async () => {
    db.usuario_Propriedade.findMany.mockResolvedValue([{ propriedade_id: 10, papel_vinculo: 'ADMIN' }]);
    await req('get', '/empresas', 2).expect(200).expect([]);
  });
  it('lista sem registros retorna array vazio', async () => {
    db.empresa.findMany.mockResolvedValue([]);
    await req('get', '/empresas', 1).expect(200).expect([]);
  });
  it.each([2, 3, 4, 5, 6, 7])('não ADMIN %i não cadastra ou edita empresa, mesmo vinculada', async (userId) => {
    await req('post', '/empresas', userId, input).expect(403);
    await req('patch', '/empresas/1', userId, { status: 'inativo' }).expect(403);
    expect(db.empresa.create).not.toHaveBeenCalled();
    expect(db.empresa.update).not.toHaveBeenCalled();
  });
  it('ADMIN cadastra, normaliza documento/e-mail e preserva formato plano', async () => {
    const result = await req('post', '/empresas', 1, {
      ...input, razao_social: ' Empresa nova ', cpf_cnpj: '11.222.333/0001-81', email: ' CONTATO@EXAMPLE.COM ', nome_fantasia: ' ',
    }).expect(201);
    expect(result.body).toEqual({ ...company(3), razao_social: 'Empresa nova', cpf_cnpj: input.cpf_cnpj, email: 'contato@example.com' });
    expect(db.empresa.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ nome_fantasia: null, email: 'contato@example.com' }) }));
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
  });
  it('ADMIN atualiza parcialmente sem sobrescrever campos omitidos', async () => {
    await req('patch', '/empresas/2', 1, { nome_fantasia: ' Nova marca ', telefone: null }).expect(200);
    expect(db.empresa.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 2 }, data: { nome_fantasia: 'Nova marca', telefone: null } }));
  });
  it.each(['0', '-1', '1.5', 'abc', '2147483648'])('ID %s inválido retorna 400', async (id) => {
    await req('get', `/empresas/${id}`, 1).expect(400);
    await req('patch', `/empresas/${id}`, 1, { status: 'inativo' }).expect(400);
    expect(db.empresa.findFirst).not.toHaveBeenCalled();
    expect(db.empresa.update).not.toHaveBeenCalled();
  });
  it('empresa inexistente retorna 404 para consulta e PATCH', async () => {
    await req('get', '/empresas/999', 1).expect(404);
    await req('patch', '/empresas/999', 1, { status: 'inativo' }).expect(404);
  });
  it.each([
    { razao_social: '' }, { razao_social: ' ' }, { razao_social: null },
    { cpf_cnpj: '123' }, { cpf_cnpj: 'abc11222333000181' }, { cpf_cnpj: null },
    { tipo: '' }, { tipo: null }, { status: '' }, { status: null }, { email: 'invalido' },
    { propriedades: { connect: [{ id: 20 }] } }, { usuarios: [] }, { empresa_id: 99 }, { id: 99 },
  ])('POST rejeita campo inválido/relacional %j sem gravar', async (patch) => {
    await req('post', '/empresas', 1, { ...input, ...patch }).expect(400);
    expect(db.empresa.create).not.toHaveBeenCalled();
  });
  it.each(['razao_social', 'cpf_cnpj', 'tipo', 'status'])('POST exige %s', async (field) => {
    const body: Record<string, unknown> = { ...input };
    delete body[field];
    await req('post', '/empresas', 1, body).expect(400);
    expect(db.empresa.create).not.toHaveBeenCalled();
  });
  it.each([{}, { razao_social: null }, { cpf_cnpj: null }, { tipo: null }, { status: null }, { propriedades: [] }])(
    'PATCH rejeita corpo inválido %j', async (body) => {
      await req('patch', '/empresas/1', 1, body).expect(400);
      expect(db.empresa.update).not.toHaveBeenCalled();
    },
  );
  it.each(['post', 'patch'] as const)('%s traduz documento duplicado para 409 sem expor erro interno', async (method) => {
    db.empresa[method === 'post' ? 'create' : 'update'].mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('internal database error', { code: 'P2002', clientVersion: 'test' }),
    );
    const result = await req(method, method === 'post' ? '/empresas' : '/empresas/1', 1, input).expect(409);
    expect(result.body.message).toBe('CPF/CNPJ já cadastrado');
    expect(JSON.stringify(result.body)).not.toContain('internal database error');
  });
  it('JWT com tipo ADMIN não promove conta cujo perfil persistido é outro', async () => {
    await request(app.getHttpServer()).post('/empresas')
      .set('Authorization', `Bearer ${jwt.sign({ sub: 2, tipo: 'ADMIN', tokenVersion: 0 })}`).send(input).expect(403);
    expect(db.empresa.create).not.toHaveBeenCalled();
  });
});
