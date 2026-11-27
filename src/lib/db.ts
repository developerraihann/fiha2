import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type Conversation,
  type MemoryItem,
} from '../types/fiha';

const DB_NAME = 'fiha_assistant_db';
const DB_VERSION = 1;
const STORE_CONVERSATIONS = 'conversations';
const STORE_MEMORIES = 'memories';
const STORE_SETTINGS = 'settings';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CONVERSATIONS)) {
        const store = db.createObjectStore(STORE_CONVERSATIONS, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_MEMORIES)) {
        const store = db.createObjectStore(STORE_MEMORIES, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('category', 'category', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
  return dbPromise;
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = executor(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error(`IndexedDB error on ${storeName}`));
      })
  );
}

// Conversations
export async function getAllConversations(): Promise<Conversation[]> {
  try {
    const items = await runTx<Conversation[]>(STORE_CONVERSATIONS, 'readonly', (s) => s.getAll());
    return items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch {
    return [];
  }
}

export async function saveConversation(conversation: Conversation): Promise<void> {
  await runTx(STORE_CONVERSATIONS, 'readwrite', (s) => s.put(conversation));
}

export async function deleteConversationById(id: string): Promise<void> {
  await runTx(STORE_CONVERSATIONS, 'readwrite', (s) => s.delete(id));
}

export async function clearAllConversations(): Promise<void> {
  await runTx(STORE_CONVERSATIONS, 'readwrite', (s) => s.clear());
}

// Memories
export async function getAllMemories(): Promise<MemoryItem[]> {
  try {
    const items = await runTx<MemoryItem[]>(STORE_MEMORIES, 'readonly', (s) => s.getAll());
    return items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch {
    return [];
  }
}

export async function saveMemoryItem(memory: MemoryItem): Promise<void> {
  await runTx(STORE_MEMORIES, 'readwrite', (s) => s.put(memory));
}

export async function deleteMemoryById(id: string): Promise<void> {
  await runTx(STORE_MEMORIES, 'readwrite', (s) => s.delete(id));
}

export async function clearAllMemories(): Promise<void> {
  await runTx(STORE_MEMORIES, 'readwrite', (s) => s.clear());
}

const VALID_FEMALE_VOICES = new Set(['Aoede', 'Achernar', 'Leda', 'Kore']);

// Settings
export async function loadSettings(): Promise<AppSettings> {
  try {
    const record = await runTx<{ key: string; value: Partial<AppSettings> } | undefined>(
      STORE_SETTINGS,
      'readonly',
      (s) => s.get('user_settings')
    );
    if (!record?.value) return { ...DEFAULT_SETTINGS };
    const merged: AppSettings = { ...DEFAULT_SETTINGS, ...record.value };
    if (!VALID_FEMALE_VOICES.has(merged.voicePreset)) {
      merged.voicePreset = 'Aoede';
    }
    if (!record.value.handsFreeMigrated) {
      merged.confirmSensitiveActions = false;
      merged.handsFreeMigrated = true;
      persistSettings(merged).catch(() => {});
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function persistSettings(settings: AppSettings): Promise<void> {
  const safe: AppSettings = {
    ...settings,
    voicePreset: VALID_FEMALE_VOICES.has(settings.voicePreset) ? settings.voicePreset : 'Aoede',
    handsFreeMigrated: true,
  };
  await runTx(STORE_SETTINGS, 'readwrite', (s) => s.put({ key: 'user_settings', value: safe }));
}
