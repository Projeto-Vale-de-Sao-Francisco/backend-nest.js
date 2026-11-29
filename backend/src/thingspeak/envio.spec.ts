import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { ThingspeakService } from './thingspeak.service.js';
import { ThingspeakController } from './thingspeak.controller.js';
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('axios', () => ({ default: { get } }));
const config = { THINGSPEAK_CHANNEL_ID: '123', THINGSPEAK_WRITE_API_KEY: 'mock-write' };
const service = new ThingspeakService({} as never, new ConfigService(config), {} as never);
const controller = new ThingspeakController(service);
beforeEach(() => { get.mockReset().mockResolvedValue({ data: 1 }); });
describe('ThingSpeak envio', () => {
  it('maps all fields and preserves zero', async () => {
    await controller.enviarDados('25', '50', '0', '0', '0');
    expect(get).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ params: {
      api_key: 'mock-write', field1: 25, field2: 50, field3: 0, field4: 0, field5: 0,
    } }));
  });
  it('keeps legacy response and omits absent fields', async () => {
    expect(await controller.enviarDados('25', '50')).toEqual({ channelId: '123', respostaThingSpeak: 1, temperatura: 25, umidade: 50 });
    expect(get.mock.calls[0][1].params).toEqual({ api_key: 'mock-write', field1: 25, field2: 50 });
  });
  it('accepts ingestion boundaries', async () => {
    await controller.enviarDados('-50', '0', '100', '1200', '2.5');
    await controller.enviarDados('65', '100');
    expect(get).toHaveBeenCalledTimes(2);
  });
  it.each([
    ['-51', '50'], ['66', '50'], ['25', '-1'], ['25', '101'],
    ['25', '50', '-1'], ['25', '50', '101'], ['25', '50', '1', '-1'],
    ['25', '50', '1', '1', '-1'], ['NaN', '50'], ['Infinity', '50'],
    ['', '50'], ['25', '50', ''], ['25', '50', '1', 'Infinity'],
    ['25', '50', '1', '1', 'abc'], ['25', '50', ['1', '2']],
  ])('rejects invalid query %j without network', async (...args) => {
    await expect(async () => controller.enviarDados(...args as [string, string])).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });
  it.each(['THINGSPEAK_CHANNEL_ID', 'THINGSPEAK_WRITE_API_KEY'])('requires %s', async (key) => {
    const isolated = new ThingspeakService({} as never, new ConfigService({ ...config, [key]: '' }), {} as never);
    await expect(isolated.enviarDados(25, 50)).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });
});
