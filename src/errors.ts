/**
 * The single error type the whole library throws, with a stable, machine
 * readable `code` so a caller can branch on the failure without string
 * matching. Every thrown error in Glasshouse is a `GlasshouseError`.
 */

export type GlasshouseErrorCode =
  | "invalid_input"
  | "invalid_span"
  | "invalid_trace_id"
  | "invalid_span_id"
  | "not_found"
  | "verification_failed"
  | "signature_invalid"
  | "unsupported"
  | "io_error";

export class GlasshouseError extends Error {
  readonly code: GlasshouseErrorCode;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(code: GlasshouseErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "GlasshouseError";
    this.code = code;
    this.details = details ? Object.freeze({ ...details }) : undefined;
    Object.setPrototypeOf(this, GlasshouseError.prototype);
  }
}

/** Narrowing helper so callers can branch without `instanceof` ceremony. */
export function isGlasshouseError(value: unknown): value is GlasshouseError {
  return value instanceof GlasshouseError;
}

export function invalidInput(message: string, details?: Record<string, unknown>): GlasshouseError {
  return new GlasshouseError("invalid_input", message, details);
}

export function notFound(message: string, details?: Record<string, unknown>): GlasshouseError {
  return new GlasshouseError("not_found", message, details);
}
