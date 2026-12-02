import {
  DEFAULT_SETTINGS,
  extractRequestSchema,
  settingsSchema,
  summaryResultSchema,
} from '../../src/shared/schemas';
import { canTransition } from '../../src/shared/state';
import { validateEndpoint } from '../../src/providers/ollama';

describe('runtime boundaries', () => {
  it('validates settings and constrains temperature/input size', () => {
    expect(settingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
    expect(settingsSchema.safeParse({ ...DEFAULT_SETTINGS, temperature: 1 }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...DEFAULT_SETTINGS, maxInputChars: 10 }).success).toBe(
      false,
    );
  });

  it('accepts loopback and blocks unacknowledged non-loopback endpoints', () => {
    expect(validateEndpoint('http://localhost:11434').origin).toBe('http://localhost:11434');
    expect(() => validateEndpoint('https://public.example')).toThrow('not on this device');
    expect(validateEndpoint('http://192.168.1.20:11434', true).hostname).toBe('192.168.1.20');
    expect(() => validateEndpoint('file:///tmp/model')).toThrow('HTTP');
  });

  it('rejects deceptive DNS names and credentials even with LAN access acknowledged', () => {
    for (const endpoint of [
      'http://10.evil.example:11434',
      'http://192.168.attacker.example:11434',
      'http://172.16.evil.example:11434',
      'http://fcevil.example:11434',
      'http://localhost.example:11434',
      'http://localhost.:11434',
    ])
      expect(() => validateEndpoint(endpoint, true)).toThrow('Public endpoints are blocked');
    expect(() => validateEndpoint('http://user:secret@localhost:11434')).toThrow(
      'Credentials are not supported',
    );
  });

  it('classifies literal IPv6 and IPv4-mapped addresses by their parsed range', () => {
    expect(validateEndpoint('http://[fd00::20]:11434', true).hostname).toBe('[fd00::20]');
    expect(validateEndpoint('http://[::ffff:192.168.1.20]:11434', true).hostname).toContain(
      'c0a8:114',
    );
    expect(() => validateEndpoint('http://[::ffff:8.8.8.8]:11434', true)).toThrow(
      'Public endpoints are blocked',
    );
  });

  it('validates messages and structured output', () => {
    expect(
      extractRequestSchema.safeParse({
        type: 'LOCAL_LENS_EXTRACT',
        selectionOnly: false,
        maxChars: 1000,
      }).success,
    ).toBe(true);
    expect(extractRequestSchema.safeParse({ type: 'OTHER' }).success).toBe(false);
    expect(summaryResultSchema.safeParse({ overview: 'x' }).success).toBe(false);
  });

  it('makes state transitions explicit', () => {
    expect(canTransition('idle', 'extracting')).toBe(true);
    expect(canTransition('idle', 'completed')).toBe(false);
    expect(canTransition('cancelling', 'cancelled')).toBe(true);
  });
});
