import type {
  ArtworkEditSettings,
  ArtworkMedium,
  EaselPlacement,
  QualitySettingsState,
} from '../types/exhibition';

const DB_NAME = 'meadow-gallery-db';
const DB_VERSION = 1;

export interface StoredArtworkRow {
  id: string;
  title: string;
  artist: string;
  mimeType: string;
  naturalWidth: number;
  naturalHeight: number;
  edit: ArtworkEditSettings;
  blob: Blob;
  thumbnailBlob?: Blob;
  createdAt: number;
  updatedAt: number;
  isSample?: boolean;
}

export interface PersistedGallerySnapshot {
  artworks: StoredArtworkRow[];
  placements: Record<string, EaselPlacement>;
  qualitySettings: QualitySettingsState | null;
  seededOnce: boolean;
}

class GalleryPersistence {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private openDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB unavailable'));
    }

    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('artworks')) {
          db.createObjectStore('artworks', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('placements')) {
          db.createObjectStore('placements', { keyPath: 'artworkId' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    });

    return this.dbPromise;
  }

  public async loadAll(): Promise<PersistedGallerySnapshot> {
    try {
      const db = await this.openDB();
      const tx = db.transaction(['artworks', 'placements', 'settings'], 'readonly');

      const artworksReq = tx.objectStore('artworks').getAll();
      const placementsReq = tx.objectStore('placements').getAll();
      const qualityReq = tx.objectStore('settings').get('qualitySettings');
      const seededReq = tx.objectStore('settings').get('seededOnce');

      return await new Promise((resolve, reject) => {
        tx.oncomplete = () => {
          const artworks = (artworksReq.result as StoredArtworkRow[]) ?? [];
          artworks.sort((a, b) => a.createdAt - b.createdAt);

          const placementsArr = (placementsReq.result as EaselPlacement[]) ?? [];
          const placements: Record<string, EaselPlacement> = {};
          for (const p of placementsArr) {
            placements[p.artworkId] = p;
          }

          const qualityRow = qualityReq.result as { key: string; value: QualitySettingsState } | undefined;
          const seededRow = seededReq.result as { key: string; value: boolean } | undefined;

          resolve({
            artworks,
            placements,
            qualitySettings: qualityRow?.value ?? null,
            seededOnce: Boolean(seededRow?.value),
          });
        };
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB read error'));
      });
    } catch {
      return {
        artworks: [],
        placements: {},
        qualitySettings: null,
        seededOnce: false,
      };
    }
  }

  public async putArtwork(row: StoredArtworkRow): Promise<void> {
    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('artworks', 'readwrite');
        tx.objectStore('artworks').put(row);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Non-fatal fallback
    }
  }

  public async deleteArtwork(id: string): Promise<void> {
    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['artworks', 'placements'], 'readwrite');
        tx.objectStore('artworks').delete(id);
        tx.objectStore('placements').delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Non-fatal
    }
  }

  public async clearArtworksAndPlacements(): Promise<void> {
    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['artworks', 'placements'], 'readwrite');
        tx.objectStore('artworks').clear();
        tx.objectStore('placements').clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Non-fatal
    }
  }

  public async savePlacements(placements: Record<string, EaselPlacement>): Promise<void> {
    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('placements', 'readwrite');
        const store = tx.objectStore('placements');
        store.clear();
        for (const placement of Object.values(placements)) {
          store.put(placement);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Non-fatal
    }
  }

  public async saveSetting<T>(key: string, value: T): Promise<void> {
    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('settings', 'readwrite');
        tx.objectStore('settings').put({ key, value });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Non-fatal
    }
  }
}

export const galleryPersistence = new GalleryPersistence();

export type { ArtworkMedium };
