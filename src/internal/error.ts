/**
 * Error thrown when a BlurHash string, dimensions, punch, component counts,
 * or output buffer fail validation.
 */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}
