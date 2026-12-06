import { describe, expect, it } from 'vitest';
import { createLogger, REDACTED_KEYS } from './logger.ts';

function captureLogger() {
  const lines: Record<string, unknown>[] = [];
  const destination = {
    write(line: string) {
      lines.push(JSON.parse(line) as Record<string, unknown>);
    },
  };
  return { logger: createLogger({ destination }), lines };
}

describe('createLogger', () => {
  it('writes one JSON object per log call', () => {
    const { logger, lines } = captureLogger();
    logger.info('hello');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ msg: 'hello', level: 30 });
  });

  it('child loggers carry request_id and run_id on every line', () => {
    const { logger, lines } = captureLogger();
    const requestLog = logger.child({ request_id: 'req_1', run_id: 'run_1', component: 'tools' });
    requestLog.info('first');
    requestLog.warn({ exit_code: 1 }, 'second');
    for (const line of lines) {
      expect(line).toMatchObject({ request_id: 'req_1', run_id: 'run_1', component: 'tools' });
    }
  });

  it.each(REDACTED_KEYS)('redacts "%s" at the top level and one level deep', (key) => {
    const { logger, lines } = captureLogger();
    logger.info({ [key]: 'secret-value', headers: { [key]: 'secret-value' } }, 'request');
    expect(JSON.stringify(lines[0])).not.toContain('secret-value');
  });

  it('respects the configured level', () => {
    const lines: unknown[] = [];
    const logger = createLogger({
      level: 'warn',
      destination: { write: (l: string) => lines.push(l) },
    });
    logger.info('hidden');
    logger.warn('shown');
    expect(lines).toHaveLength(1);
  });
});
