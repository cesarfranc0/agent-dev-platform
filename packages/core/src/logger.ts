import { pino, type DestinationStream, type Logger } from 'pino';

/**
 * Fields that tie a log line to the work it belongs to.
 * Attach them with `logger.child({ request_id })`: every line written by the
 * child then carries the field, so one request's story can be filtered out of
 * interleaved logs. The same `request_id` is returned to agents in structured
 * errors (PLAN §I), linking what the agent saw to what the platform logged.
 */
export type LogContext = {
  component?: string;
  request_id?: string;
  run_id?: string;
};

/**
 * Keys that must never reach log output. This is a safety net, not the defense:
 * the real rule is "don't log secrets". `*` matches one level of nesting.
 */
export const REDACTED_KEYS = ['authorization', 'api_key', 'token', 'password', 'private_key'];

const redactPaths = REDACTED_KEYS.flatMap((key) => [key, `*.${key}`]);

export type CreateLoggerOptions = {
  level?: string;
  /** Where log lines go. Defaults to stdout; tests pass an in-memory stream. */
  destination?: DestinationStream;
};

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const config = {
    level: options.level ?? process.env['LOG_LEVEL'] ?? 'info',
    redact: { paths: redactPaths },
  };
  return options.destination ? pino(config, options.destination) : pino(config);
}

export type { Logger };
