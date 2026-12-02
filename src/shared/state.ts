export type JobState =
  | 'idle'
  | 'checking'
  | 'extracting'
  | 'preparing'
  | 'summarizing'
  | 'aggregating'
  | 'completed'
  | 'cancelling'
  | 'cancelled'
  | 'error';

export const STATE_TRANSITIONS: Readonly<Record<JobState, readonly JobState[]>> = {
  idle: ['checking', 'extracting'],
  checking: ['idle', 'error'],
  extracting: ['preparing', 'summarizing', 'cancelling', 'error'],
  preparing: ['summarizing', 'cancelling', 'error'],
  summarizing: ['summarizing', 'aggregating', 'completed', 'cancelling', 'error'],
  aggregating: ['completed', 'cancelling', 'error'],
  completed: ['extracting', 'checking'],
  cancelling: ['cancelled', 'error'],
  cancelled: ['extracting', 'checking'],
  error: ['extracting', 'checking', 'idle'],
};

export function canTransition(from: JobState, to: JobState): boolean {
  return STATE_TRANSITIONS[from].includes(to);
}
