import type { LoggerOptions } from "pino";

// Default HTTP logs include wallet callback parameters and user-controlled URLs.
export function httpLogging(silent: boolean) {
  const logger: LoggerOptions = {
    level: silent ? "silent" : "info",
    base: null,
    hooks: {
      logMethod(args, method) {
        // Keep only the explicit event label. Never serialize requests or exceptions.
        const fields = args[0];
        if (fields && typeof fields === "object" && "macesEvent" in fields && typeof fields.macesEvent === "string")
          method.call(this, fields.macesEvent);
      },
    },
  };
  return { logger, disableRequestLogging: true, requestIdHeader: false as const };
}

// Service callers supply a fixed event label after the diagnostic context.
// Discard that context before it reaches stdout, even when it contains nested errors.
export const serviceLogger = {
  info: (_context: unknown, event?: string) => console.info(event || "Service event"),
  warn: (_context: unknown, event?: string) => console.warn(event || "Service warning"),
  error: (_context: unknown, event?: string) => console.error(event || "Service failure"),
};
