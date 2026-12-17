export class DocumentProcessingError extends Error {
  constructor(message: string, readonly attempt: number, readonly retryable: boolean) {
    super(message);
    this.name = 'DocumentProcessingError';
  }
}
