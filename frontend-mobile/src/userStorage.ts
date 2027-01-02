// Phone storage that belongs to ONE account: pantry, shopping list, recent
// searches and the cached profile. Each value is saved as "<key>:<user id>",
// so a second account on the same phone starts with its own empty pantry
// instead of seeing the previous account's data.
import AsyncStorage from '@react-native-async-storage/async-storage';

// Keys that were shared by every account before per-account storage. Their
// owner can't be known, so they are removed once instead of being handed to
// whoever logs in next.
const OLD_SHARED_KEYS = ['pantry_items', 'shopping_list', 'recent_searches', 'user_profile'];
let oldKeysCleared = false;

async function userId(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem('user');
    const id = raw ? JSON.parse(raw)?.id : null;
    return id != null ? String(id) : 'signed-out';
  } catch {
    return 'signed-out';
  }
}

async function scoped(key: string): Promise<string> {
  if (!oldKeysCleared) {
    oldKeysCleared = true;
    await AsyncStorage.multiRemove(OLD_SHARED_KEYS).catch(() => {});
  }
  return `${key}:${await userId()}`;
}

export const userStorage = {
  getItem: async (key: string) => AsyncStorage.getItem(await scoped(key)),
  setItem: async (key: string, value: string) => AsyncStorage.setItem(await scoped(key), value),
  removeItem: async (key: string) => AsyncStorage.removeItem(await scoped(key)),
};
