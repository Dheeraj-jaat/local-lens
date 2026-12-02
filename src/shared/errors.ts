export type ErrorCode =
  | 'unsupported_page'
  | 'no_selection'
  | 'empty_content'
  | 'invalid_endpoint'
  | 'endpoint_not_local'
  | 'unreachable'
  | 'cors'
  | 'no_models'
  | 'model_missing'
  | 'timeout'
  | 'context_exceeded'
  | 'cancelled'
  | 'malformed_response'
  | 'provider_error';

export class LocalLensError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly diagnostic?: string,
  ) {
    super(message);
    this.name = 'LocalLensError';
  }
}

export function userMessage(error: unknown, endpoint = 'the configured endpoint'): string {
  if (error instanceof LocalLensError) return error.message;
  if (error instanceof DOMException && error.name === 'AbortError')
    return 'Generation was cancelled.';
  if (error instanceof TypeError && /fetch|network/i.test(error.message))
    return (
      'LocalLens could not reach Ollama at ' +
      endpoint +
      '. Start Ollama, then test the connection again. If it is running, check the browser-origin setup guide.'
    );
  return 'LocalLens encountered an unexpected local error. Try again or copy the diagnostics.';
}
