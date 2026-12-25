import {
  generateDeviceIdentity,
  type GeneratedDeviceIdentity,
} from './deviceCrypto.ts';

const DB_NAME = 'comundoc-admin-device-auth';
const DB_VERSION = 1;
const STORE_NAME = 'identity';
const RECORD_KEY = 'primary';

export interface StoredDeviceRecord {
  id: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicKeyJwk: string;
  deviceId: string;
  createdAt: number;
}

export interface DeviceIdentityStore {
  getOrCreateIdentity(): Promise<{
    identity: StoredDeviceRecord;
    persistedStorage?: boolean;
    newlyCreated: boolean;
  }>;
  readIdentity(): Promise<StoredDeviceRecord | null>;
}

function openIdentityDb(): Promise<IDBDatabase> {
  if (typeof globalThis.indexedDB === 'undefined') {
    return Promise.reject(
      new Error(
        'IndexedDB no está disponible en este navegador. No se puede vincular el dispositivo.'
      )
    );
  }

  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        request.error ||
          new Error('No se pudo abrir IndexedDB para la identidad de dispositivo.')
      );
  });
}

function readFromDb(db: IDBDatabase): Promise<StoredDeviceRecord | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(RECORD_KEY);
    req.onsuccess = () => {
      const val = req.result as StoredDeviceRecord | undefined;
      if (
        val &&
        val.privateKey &&
        val.publicKey &&
        typeof val.publicKeyJwk === 'string' &&
        typeof val.deviceId === 'string'
      ) {
        resolve(val);
      } else {
        resolve(null);
      }
    };
    req.onerror = () =>
      reject(req.error || new Error('No se pudo leer la clave del navegador.'));
  });
}

function writeToDb(
  db: IDBDatabase,
  record: StoredDeviceRecord
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(
        req.error ||
          new Error('No se pudo persistir la identidad del navegador en IndexedDB.')
      );
  });
}

async function requestPersistentStorageSafely(): Promise<boolean | undefined> {
  try {
    const storage = globalThis.navigator?.storage;
    if (storage && typeof storage.persist === 'function') {
      return await storage.persist();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function createIndexedDbDeviceStore(): DeviceIdentityStore {
  let inflight: Promise<{
    identity: StoredDeviceRecord;
    persistedStorage?: boolean;
    newlyCreated: boolean;
  }> | null = null;

  return {
    async readIdentity() {
      const db = await openIdentityDb();
      try {
        return await readFromDb(db);
      } finally {
        db.close();
      }
    },

    getOrCreateIdentity() {
      if (inflight) return inflight;
      inflight = (async () => {
        const persistedStorage = await requestPersistentStorageSafely();
        const db = await openIdentityDb();
        try {
          const existing = await readFromDb(db);
          if (existing) {
            // Nunca regenerar si el almacenamiento sigue disponible y contiene el par válido.
            return {
              identity: existing,
              persistedStorage,
              newlyCreated: false,
            };
          }

          const generated: GeneratedDeviceIdentity =
            await generateDeviceIdentity();
          const record: StoredDeviceRecord = {
            id: RECORD_KEY,
            privateKey: generated.privateKey,
            publicKey: generated.publicKey,
            publicKeyJwk: generated.publicKeyJwk,
            deviceId: generated.deviceId,
            createdAt: generated.createdAt,
          };

          await writeToDb(db, record);
          return {
            identity: record,
            persistedStorage,
            newlyCreated: true,
          };
        } finally {
          db.close();
        }
      })().finally(() => {
        inflight = null;
      });
      return inflight;
    },
  };
}
