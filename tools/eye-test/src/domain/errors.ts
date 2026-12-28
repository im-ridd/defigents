/** An error whose message can be shown to the person as it is. */
export class EyeTestError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'EyeTestError';
    this.code = code;
  }
}
