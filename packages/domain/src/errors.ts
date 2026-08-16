export class DomainError extends Error {
  readonly code: string;
  readonly details: Readonly<Record<string, unknown>>;
  readonly publicMessage: string;

  constructor(
    code: string,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(`${code}: ${message}`);
    this.name = "DomainError";
    this.code = code;
    this.publicMessage = message;
    this.details = details;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.publicMessage,
      details: this.details,
    };
  }
}
