export interface ImportFailureContext {
  stage: string;
  codigo?: string;
  elapsedMs: number;
  stageElapsedMs: number;
  transactionTimeoutMs: number;
}

// Keep the original error identity (including Prisma's instanceof/code) intact.
const contexts = new WeakMap<object, ImportFailureContext>();
export function rememberImportFailure(error: unknown, context: ImportFailureContext) {
  if (typeof error === 'object' && error !== null) contexts.set(error, context);
}

export function catalogImportDiagnostic(error: unknown, sensitiveValues: readonly string[] = []) {
  const secrets = [...sensitiveValues];
  for (const [key, value] of Object.entries(process.env)) {
    if (value && /PASSWORD|SECRET|TOKEN|API_KEY|DATABASE_URL|CONNECTION_STRING/i.test(key)) secrets.push(value);
  }
  for (const value of secrets.slice()) {
    try {
      const url = new URL(value);
      for (const part of [url.username, url.password, url.hostname, url.pathname.slice(1)]) {
        if (part) secrets.push(part, decodeURIComponent(part));
      }
    } catch { /* A secret need not be a URL. */ }
  }
  const redact = (value: string) => {
    let result = value.replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[CONNECTION_REDACTED]');
    for (const secret of secrets.filter(v => v.length >= 3).sort((a, b) => b.length - a.length)) result = result.split(secret).join('[REDACTED]');
    result = result.replace(/((?:password|passwd|pwd|token|secret|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]');
    return result.slice(0, 12000);
  };
  const errors: { name?: string; message?: string; code?: string; originalCode?: string; originalMessage?: string }[] = [];
  const seen = new Set<object>();
  function visit(value: unknown, depth: number) {
    if (typeof value !== 'object' || value === null || seen.has(value) || depth > 5) return;
    seen.add(value);
    const row = value as Record<string, unknown>;
    const entry: (typeof errors)[number] = {};
    for (const key of ['name', 'message', 'code', 'originalCode', 'originalMessage'] as const) {
      if (typeof row[key] === 'string') entry[key] = redact(row[key]);
    }
    if (Object.keys(entry).length) errors.push(entry);
    // Never serialize SQL, parameters, whole metadata, stacks or connection objects.
    for (const key of ['cause', 'meta', 'driverAdapterError', 'originalError']) visit(row[key], depth + 1);
  }
  visit(error, 0);
  if (!errors.length) errors.push({ message: typeof error === 'string' ? redact(error) : 'Erro sem mensagem disponÃ­vel' });
  return {
    context: typeof error === 'object' && error !== null ? contexts.get(error) ?? null : null,
    errors,
    // A failure while committing can be indeterminate; only read-back establishes state.
    outcome: 'failed; database outcome requires verification',
  };
}
