import { describe, expect, it } from 'vitest';
import { catalogImportDiagnostic, rememberImportFailure } from './import-diagnostics.js';

describe('principal import error diagnostics', () => {
  it('preserves the original error and captures Prisma and nested PostgreSQL messages/codes', () => {
    const error = Object.assign(new Error('Prisma request failed'), {
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '55P03', originalMessage: 'canceling statement due to lock timeout' } } },
    });
    rememberImportFailure(error, { stage: 'write-dispositivo-sensor', codigo: 'SN-101', elapsedMs: 350, stageElapsedMs: 200, transactionTimeoutMs: 60000 });
    const result = catalogImportDiagnostic(error);
    expect(error.code).toBe('P2010');
    expect(result.context?.codigo).toBe('SN-101');
    expect(result.errors).toEqual([
      { name: 'Error', message: 'Prisma request failed', code: 'P2010' },
      { originalCode: '55P03', originalMessage: 'canceling statement due to lock timeout' },
    ]);
  });

  it('redacts connection URLs, decoded credentials and passwords without dumping metadata or SQL', () => {
    const url = 'postgresql://test-user:secret%21pass@db.example.invalid/test-db';
    const error = Object.assign(new Error(`${url} user=test-user host=db.example.invalid password=secret!pass`), {
      meta: { query: 'PRIVATE SQL', params: ['PRIVATE ARGUMENT'], connection: url },
    });
    const serialized = JSON.stringify(catalogImportDiagnostic(error, [url]));
    for (const secret of [url, 'test-user', 'secret!pass', 'secret%21pass', 'db.example.invalid', 'test-db', 'PRIVATE SQL', 'PRIVATE ARGUMENT']) expect(serialized).not.toContain(secret);
    expect(serialized).toContain('[REDACTED]');
  });

  it('handles validation errors, cyclic causes and failures before transaction startup', () => {
    const error = new Error('Invalid invocation');
    error.cause = error;
    const result = catalogImportDiagnostic(error);
    expect(result.context).toBeNull();
    expect(result.errors).toEqual([{ name: 'Error', message: 'Invalid invocation' }]);
    expect(catalogImportDiagnostic('Failure').errors).toEqual([{ message: 'Failure' }]);
  });
});
