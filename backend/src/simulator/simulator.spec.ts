import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('axios', () => ({ default: { get, post } }));
vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));

const originalArgv = process.argv;

beforeEach(() => {
  vi.resetModules();
  get.mockReset().mockResolvedValue({ data: 1 });
  post.mockReset().mockResolvedValue({ data: {} });
  vi.stubEnv('DEVICE_API_KEY', '');
  vi.stubEnv('THINGSPEAK_CHANNEL_ID', '123');
  vi.stubEnv('THINGSPEAK_DEVICE', 'ESP32-TALHAO-01');
  vi.stubEnv('THINGSPEAK_WRITE_API_KEY', 'mock-write');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.argv = [...originalArgv, '--only-thingspeak', '--once'];
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  process.argv = originalArgv;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Simulator ThingSpeak credentials', () => {
  it('runs SN-101 once through ThingSpeak only, without backend writes or a recurring timer', async () => {
    vi.stubEnv('THINGSPEAK_DEVICE', 'SN-101');
    vi.stubEnv('API_URL', 'https://chico-talhao-backend.onrender.com');
    const timer = vi.spyOn(globalThis, 'setInterval');
    await import('./simulator.js');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(get).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledWith(
      'https://api.thingspeak.com/update',
      expect.objectContaining({
        params: expect.objectContaining({
          status: 'Dispositivo: SN-101',
          field1: expect.any(Number), field2: expect.any(Number),
          field3: expect.any(Number), field4: expect.any(Number), field5: expect.any(Number),
        }),
      }),
    );
    expect(post).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('does not contact ThingSpeak without an environment credential', async () => {
    vi.stubEnv('THINGSPEAK_WRITE_API_KEY', '');
    await import('./simulator.js');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(get).not.toHaveBeenCalled();
  });

  it('sends readings with the credential supplied through the environment', async () => {
    vi.stubEnv('THINGSPEAK_WRITE_API_KEY', 'ci-only-simulator-key');
    await import('./simulator.js');
    await vi.waitFor(() => expect(get).toHaveBeenCalledOnce());
    expect(get).toHaveBeenCalledWith(
      'https://api.thingspeak.com/update',
      expect.objectContaining({
        params: expect.objectContaining({ api_key: 'ci-only-simulator-key', field1: expect.any(Number), field2: expect.any(Number), field3: expect.any(Number), field4: expect.any(Number), field5: expect.any(Number) }),
      }),
    );
  });
});

describe('Simulator explicit configuration', () => {
  it.each([
    ['THINGSPEAK_CHANNEL_ID', ''], ['THINGSPEAK_CHANNEL_ID', 'invalid'],
    ['THINGSPEAK_DEVICE', ''], ['THINGSPEAK_DEVICE', 'unknown'],
    ['THINGSPEAK_WRITE_API_KEY', '   '],
  ])('fails before network for %s=%s', async (key, value) => {
    vi.stubEnv(key, value);
    await import('./simulator.js');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });
  it('requires DEVICE_API_KEY when local sending is enabled', async () => {
    process.argv = [...originalArgv, '--once'];
    vi.stubEnv('SIMULATOR_LOCAL_API', 'true');
    await import('./simulator.js');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });
  it('allows local only mode with an explicit credential', async () => {
    process.argv = [...originalArgv, '--once'];
    vi.stubEnv('SIMULATOR_LOCAL_API', 'true');
    vi.stubEnv('DEVICE_API_KEY', 'mock-device');
    for (const key of ['THINGSPEAK_WRITE_API_KEY', 'THINGSPEAK_CHANNEL_ID', 'THINGSPEAK_DEVICE']) vi.stubEnv(key, '');
    await import('./simulator.js');
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(post.mock.calls.map((call) => call[1].codigoDispositivo)).toEqual([
      'ESP32-TALHAO-01', 'SEN-TH-02', 'SN-101',
    ]);
    // The endpoint accepts codigoDispositivo, not a client-supplied talhaoId.
    for (const call of post.mock.calls) expect(call[1]).not.toHaveProperty('talhaoId');
    expect(post.mock.calls[0][2].headers['x-api-key']).toBe('mock-device');
    expect(get).not.toHaveBeenCalled();
  });
});
