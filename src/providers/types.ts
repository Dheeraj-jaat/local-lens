export interface ModelInfo {
  name: string;
  size: number;
  parameterSize?: string;
}

export interface ConnectionStatus {
  ok: boolean;
  models: ModelInfo[];
  message: string;
}

export interface GenerationRequest {
  model: string;
  prompt: string;
  system: string;
  temperature: number;
  stream: boolean;
  maxOutputTokens?: number;
  formatSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type GenerationEvent =
  | { type: 'token'; text: string }
  | { type: 'complete'; text: string }
  | { type: 'warning'; message: string };

export interface LocalLLMProvider {
  testConnection(signal?: AbortSignal): Promise<ConnectionStatus>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  generate(request: GenerationRequest): AsyncIterable<GenerationEvent>;
}
