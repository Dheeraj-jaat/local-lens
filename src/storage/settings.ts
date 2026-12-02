import { DEFAULT_SETTINGS, settingsSchema, type Settings } from '../shared/schemas';

const KEY = 'localLensSettings';

export async function loadSettings(): Promise<Settings> {
  if (typeof chrome === 'undefined' || !chrome.storage) return DEFAULT_SETTINGS;
  const stored = await chrome.storage.local.get(KEY);
  const parsed = settingsSchema.safeParse(stored[KEY]);
  if (!parsed.success) return DEFAULT_SETTINGS;
  return parsed.data.baseUrl === 'http://localhost:11434'
    ? { ...parsed.data, baseUrl: DEFAULT_SETTINGS.baseUrl }
    : parsed.data;
}

export async function saveSettings(settings: Settings): Promise<void> {
  const value = settingsSchema.parse(settings);
  await chrome.storage.local.set({ [KEY]: value });
}

export async function resetSettings(): Promise<Settings> {
  await saveSettings(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}
