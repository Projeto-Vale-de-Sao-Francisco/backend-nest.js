import { BadGatewayException, GatewayTimeoutException, ServiceUnavailableException, UnprocessableEntityException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IaService } from './ia.service.js';
import { QualidadeUvaDto } from './dto/qualidade-uva.dto.js';

const input: QualidadeUvaDto = { variety: 'Thompson', acidity_ph: 3.5, sugar_content_brix: 18, berry_size_mm: 16 };
const output = { quality_score: 3.21, quality_category: 'High' };
describe('IaService / contrato Pydantic (HTTP simulado)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let config: Record<string, unknown>;
  let service: IaService;
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const validate = (data: unknown) => pipe.transform(data, { type: 'body', metatype: QualidadeUvaDto });
  beforeEach(() => {
    config = { GRAPE_QUALITY_API_URL: 'https://uva.invalid/base/', GRAPE_QUALITY_API_KEY: 'test-only-ml-key', GRAPE_QUALITY_API_TIMEOUT_MS: 10000 };
    fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(output), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    service = new IaService({ get: (key: string, fallback?: unknown) => Object.hasOwn(config, key) ? config[key] : fallback } as ConfigService);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('encaminha apenas features ao contrato efetivo, sem JWT, cookies ou IDs', async () => {
    expect(await service.qualidadeUva({ ...input, token: 'nao-encaminhar', talhao_id: 1 } as QualidadeUvaDto)).toEqual(output);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://uva.invalid/base/predict/grape-quality');
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-ml-api-key': config.GRAPE_QUALITY_API_KEY } });
    expect(Object.keys(init.headers).sort()).toEqual(['accept', 'content-type', 'x-ml-api-key']);
    expect(JSON.parse(init.body)).toEqual(input);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).not.toHaveProperty('Authorization');
  });
  it.each([undefined, '', '   '])('sem chave configurada não chama FastAPI (%#)', async (key) => {
    config.GRAPE_QUALITY_API_KEY = key;
    await expect(service.qualidadeUva(input)).rejects.toMatchObject({ status: 503, message: 'Serviço de qualidade da uva não configurado corretamente' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('chave fica exclusivamente no header da FastAPI, sem eco em URL, corpo ou resultado', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ...output, api_key: config.GRAPE_QUALITY_API_KEY })));
    const result = await service.qualidadeUva(input);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).not.toContain(config.GRAPE_QUALITY_API_KEY);
    expect(init.body).not.toContain(config.GRAPE_QUALITY_API_KEY);
    expect(JSON.stringify(result)).not.toContain(config.GRAPE_QUALITY_API_KEY);
    expect(result).toEqual(output);
  });
  it('não segue redirecionamento nem expõe a chave em falhas do upstream', async () => {
    fetchMock.mockResolvedValueOnce(new Response(String(config.GRAPE_QUALITY_API_KEY), { status: 302, headers: { location: 'https://outra.invalid' } }));
    await expect(service.qualidadeUva(input)).rejects.toMatchObject({ status: 502, message: 'Resposta inválida do serviço de qualidade da uva' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual');
    fetchMock.mockRejectedValueOnce(new Error(String(config.GRAPE_QUALITY_API_KEY)));
    await expect(service.qualidadeUva(input)).rejects.toMatchObject({ status: 503, message: 'Serviço de qualidade da uva indisponível no momento' });
  });
  it('aceita timeout de 120 segundos configurado para cold start sem mudar o padrão', async () => {
    config.GRAPE_QUALITY_API_TIMEOUT_MS = 120000;
    await expect(service.qualidadeUva(input)).resolves.toEqual(output);
  });
  it('preserva null opcionais e valores nos limites Pydantic', async () => {
    const data = { ...input, acidity_ph: 0, sugar_content_brix: 100, cluster_weight_g: null, sun_exposure_hours: 24, soil_moisture_percent: 0, rainfall_mm: 0 };
    await expect(validate(data)).resolves.toMatchObject(data);
    await service.qualidadeUva(data);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(data);
  });
  it('não cria whitelist nem proíbe variety vazia além do contrato Python', async () => {
    for (const variety of ['', 'Variedade enviada pelo formulário']) await expect(validate({ ...input, variety })).resolves.toMatchObject({ variety });
  });
  it.each(['variety', 'acidity_ph', 'sugar_content_brix', 'berry_size_mm'] as const)('exige %s e não aceita null', async (field) => {
    const missing: Record<string, unknown> = { ...input }; delete missing[field];
    await expect(validate(missing)).rejects.toMatchObject({ status: 400 });
    await expect(validate({ ...input, [field]: null })).rejects.toMatchObject({ status: 400 });
  });
  it.each([
    { variety: 1 }, { acidity_ph: -0.01 }, { acidity_ph: 14.01 }, { acidity_ph: true }, { acidity_ph: '3.5' },
    { sugar_content_brix: -1 }, { sugar_content_brix: 101 }, { berry_size_mm: 0 }, { berry_size_mm: -1 },
    { cluster_weight_g: 0 }, { sun_exposure_hours: -1 }, { sun_exposure_hours: 24.1 },
    { soil_moisture_percent: -1 }, { soil_moisture_percent: 101 }, { rainfall_mm: -0.1 },
    { berry_size_mm: Infinity }, { acidity_ph: NaN }, { quality_score: 4 }, { talhao_id: 1 },
  ])('valida limites e tipos da entrada %j', async (patch) => {
    await expect(validate({ ...input, ...patch })).rejects.toMatchObject({ status: 400 });
  });
  it('aceita todos opcionais omitidos ou explicitamente null', async () => {
    await expect(validate(input)).resolves.toMatchObject(input);
    await expect(validate({ ...input, cluster_weight_g: null, sun_exposure_hours: null, soil_moisture_percent: null, rainfall_mm: null })).resolves.toMatchObject({ rainfall_mm: null });
  });
  it.each([undefined, '', ' ', 'nao-e-url', 'ftp://uva.invalid', 'https://user:secret@uva.invalid', 'https://uva.invalid/?key=secret', 'https://uva.invalid/#fragment'])('sem URL válida não assume endereço padrão (%#)', async (url) => {
    config.GRAPE_QUALITY_API_URL = url;
    await expect(service.qualidadeUva(input)).rejects.toThrow(ServiceUnavailableException);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('aceita HTTP configurado para rede interna/local e preserva prefixo', async () => {
    config.GRAPE_QUALITY_API_URL = 'http://uva.invalid:8000';
    await service.qualidadeUva(input);
    expect(fetchMock.mock.calls[0][0]).toBe('http://uva.invalid:8000/predict/grape-quality');
  });
  it.each([0, -1, 'abc', 120001, 1.5, ''])('nega timeout configurado inválido %j', async (timeout) => {
    config.GRAPE_QUALITY_API_TIMEOUT_MS = timeout;
    await expect(service.qualidadeUva(input)).rejects.toThrow(ServiceUnavailableException);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('timeout de rede retorna 504 sem previsão artificial', async () => {
    vi.useFakeTimers(); config.GRAPE_QUALITY_API_TIMEOUT_MS = 20;
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('cancelado')))));
    const check = expect(service.qualidadeUva(input)).rejects.toThrow(GatewayTimeoutException);
    await vi.advanceTimersByTimeAsync(20); await check;
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('timeout inclui a leitura do corpo JSON', async () => {
    vi.useFakeTimers(); config.GRAPE_QUALITY_API_TIMEOUT_MS = 20;
    fetchMock.mockImplementation(async (_url, init) => ({ status: 200, json: () => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('body cancelado')))) }));
    const check = expect(service.qualidadeUva(input)).rejects.toThrow(GatewayTimeoutException);
    await vi.advanceTimersByTimeAsync(20); await check;
  });
  it.each([400, 422])('validação Python HTTP %i é reportada como 422 sem vazar input/traceback', async (status) => {
    fetchMock.mockResolvedValue(new Response('private traceback', { status }));
    await expect(service.qualidadeUva(input)).rejects.toThrow(UnprocessableEntityException);
  });
  it.each([401, 403, 429, 500, 502, 503])('indisponibilidade HTTP %i retorna 503', async (status) => {
    fetchMock.mockResolvedValue(new Response('private error', { status }));
    await expect(service.qualidadeUva(input)).rejects.toThrow(ServiceUnavailableException);
  });
  it.each([201, 204, 301, 404])('status inesperado HTTP %i retorna 502 sem seguir redirects', async (status) => {
    fetchMock.mockResolvedValue({ status });
    await expect(service.qualidadeUva(input)).rejects.toThrow(BadGatewayException);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it.each([null, [], {}, { quality_score: '3.2', quality_category: 'High' }, { quality_score: null, quality_category: 'High' }, { quality_score: NaN, quality_category: 'High' }, { quality_score: Infinity, quality_category: 'High' }, { quality_score: 3.2, quality_category: 'Alta' }, { quality_score: 3.2 }])('rejeita resposta inválida (%#)', async (body) => {
    fetchMock.mockResolvedValue({ status: 200, json: async () => body });
    await expect(service.qualidadeUva(input)).rejects.toThrow(BadGatewayException);
  });
  it('HTML/JSON inválido e falha de rede têm erros públicos distintos', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>erro interno</html>', { status: 200 }));
    await expect(service.qualidadeUva(input)).rejects.toThrow(BadGatewayException);
    fetchMock.mockRejectedValueOnce(new Error('private URL and credentials'));
    await expect(service.qualidadeUva(input)).rejects.toMatchObject({ status: 503, message: 'Serviço de qualidade da uva indisponível no momento' });
  });
  it('não reclassifica score arredondado nem impõe faixa de saída não declarada', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ quality_score: 1.5, quality_category: 'Medium', ignored: 'private' })));
    expect(await service.qualidadeUva(input)).toEqual({ quality_score: 1.5, quality_category: 'Medium' });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ quality_score: 10, quality_category: 'Premium' })));
    expect(await service.qualidadeUva(input)).toEqual({ quality_score: 10, quality_category: 'Premium' });
  });
});
