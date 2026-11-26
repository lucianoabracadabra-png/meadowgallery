import {
  clampDimensionCm,
  computeCropRect,
  createDefaultArtworkEdit,
  synchronizeEditSettings,
} from '../core/artworkGeometry';
import { computeExhibitionLayout } from '../core/exhibitionLayout';
import { decodeBlobToImage, generateThumbnailBlob } from './imageProcessor';
import { galleryPersistence, type StoredArtworkRow } from './persistence';
import { generateSampleArtworks } from './sampleArtworks';
import type {
  ArtworkEditSettings,
  ArtworkRecord,
  EaselPlacement,
  ExternalArtworkInput,
  QualitySettingsState,
  TreeCollider,
} from '../types/exhibition';

export interface ExhibitionState {
  artworks: ArtworkRecord[];
  placements: Record<string, EaselPlacement>;
  qualitySettings: QualitySettingsState;
  initialized: boolean;
  isBusy: boolean;
}

type ExhibitionListener = (state: ExhibitionState) => void;

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `art-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function stripExtension(filename: string): string {
  const cleaned = filename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return cleaned || 'Untitled Study';
}

/**
 * Isolated exhibition & artwork management store.
 * Decoupled from WebGL/Three.js so it can receive artwork payloads from any external backend API.
 */
export class ExhibitionStore {
  private state: ExhibitionState = {
    artworks: [],
    placements: {},
    qualitySettings: { mode: 'automatic' },
    initialized: false,
    isBusy: false,
  };

  private readonly blobs = new Map<string, Blob>();
  private readonly objectUrls = new Map<string, { thumb?: string; source?: string }>();
  private readonly listeners = new Set<ExhibitionListener>();
  private treeColliders: TreeCollider[] = [];

  public subscribe(listener: ExhibitionListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getState(): ExhibitionState {
    return this.state;
  }

  public getArtworkBlob(id: string): Blob | undefined {
    return this.blobs.get(id);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private toRecord(row: StoredArtworkRow): ArtworkRecord {
    const existingUrls = this.objectUrls.get(row.id) ?? {};
    if (!existingUrls.source) {
      existingUrls.source = URL.createObjectURL(row.blob);
    }
    if (!existingUrls.thumb && row.thumbnailBlob) {
      existingUrls.thumb = URL.createObjectURL(row.thumbnailBlob);
    }
    this.objectUrls.set(row.id, existingUrls);
    this.blobs.set(row.id, row.blob);

    return {
      id: row.id,
      title: row.title,
      artist: row.artist,
      mimeType: row.mimeType,
      naturalWidth: row.naturalWidth,
      naturalHeight: row.naturalHeight,
      edit: row.edit,
      thumbnailUrl: existingUrls.thumb ?? existingUrls.source,
      sourceUrl: existingUrls.source,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      isSample: row.isSample,
    };
  }

  public async init(trees: TreeCollider[]): Promise<void> {
    this.treeColliders = trees;
    if (this.state.initialized) return;

    const snapshot = await galleryPersistence.loadAll();
    let rows = snapshot.artworks;

    if (!snapshot.seededOnce && rows.length === 0) {
      rows = await generateSampleArtworks();
      for (const row of rows) {
        await galleryPersistence.putArtwork(row);
      }
      await galleryPersistence.saveSetting('seededOnce', true);
    }

    const artworks = rows.map((r) => this.toRecord(r));
    const placements = computeExhibitionLayout(
      artworks,
      snapshot.placements,
      this.treeColliders,
    );
    await galleryPersistence.savePlacements(placements);

    this.state = {
      artworks,
      placements,
      qualitySettings: snapshot.qualitySettings ?? { mode: 'automatic' },
      initialized: true,
      isBusy: false,
    };
    this.emit();
  }

  public async addFiles(files: FileList | File[]): Promise<ArtworkRecord[]> {
    const list = Array.from(files).filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|avif|gif|bmp|jfif)$/i.test(f.name));
    if (list.length === 0) return [];

    this.state = { ...this.state, isBusy: true };
    this.emit();

    const added: ArtworkRecord[] = [];
    try {
      const baseTime = Date.now();
      for (let i = 0; i < list.length; i++) {
        const file = list[i];
        const decoded = await decodeBlobToImage(file);
        decoded.bitmap?.close();

        const id = createId();
        const edit = createDefaultArtworkEdit(decoded.width, decoded.height);
        const thumbnailBlob = await generateThumbnailBlob(file, edit, 320);

        const row: StoredArtworkRow = {
          id,
          title: stripExtension(file.name),
          artist: 'Uploaded Work',
          mimeType: file.type || 'image/jpeg',
          naturalWidth: decoded.width,
          naturalHeight: decoded.height,
          edit,
          blob: file,
          thumbnailBlob,
          createdAt: baseTime + i,
          updatedAt: baseTime + i,
        };

        await galleryPersistence.putArtwork(row);
        const record = this.toRecord(row);
        added.push(record);
      }

      const nextArtworks = [...this.state.artworks, ...added];
      const nextPlacements = computeExhibitionLayout(
        nextArtworks,
        this.state.placements,
        this.treeColliders,
      );
      await galleryPersistence.savePlacements(nextPlacements);

      this.state = {
        ...this.state,
        artworks: nextArtworks,
        placements: nextPlacements,
        isBusy: false,
      };
      this.emit();
      return added;
    } catch (err) {
      this.state = { ...this.state, isBusy: false };
      this.emit();
      throw err;
    }
  }

  public async replaceArtworkFile(id: string, file: File): Promise<void> {
    const existing = this.state.artworks.find((a) => a.id === id);
    if (!existing) return;

    this.state = { ...this.state, isBusy: true };
    this.emit();

    try {
      const decoded = await decodeBlobToImage(file);
      decoded.bitmap?.close();

      // Recompute crop against new natural dimensions preserving physical size
      const nextEdit = synchronizeEditSettings(
        {
          ...existing.edit,
          panX: 0,
          panY: 0,
          zoom: 1,
          rotationDeg: 0,
        },
        {},
        decoded.width,
        decoded.height,
      );
      const thumbnailBlob = await generateThumbnailBlob(file, nextEdit, 320);

      // Revoke old URLs cleanly
      const oldUrls = this.objectUrls.get(id);
      if (oldUrls?.source) URL.revokeObjectURL(oldUrls.source);
      if (oldUrls?.thumb) URL.revokeObjectURL(oldUrls.thumb);
      this.objectUrls.delete(id);

      const updatedRow: StoredArtworkRow = {
        id,
        title: existing.title,
        artist: existing.artist,
        mimeType: file.type || 'image/jpeg',
        naturalWidth: decoded.width,
        naturalHeight: decoded.height,
        edit: nextEdit,
        blob: file,
        thumbnailBlob,
        createdAt: existing.createdAt,
        updatedAt: Date.now(),
        isSample: false,
      };

      await galleryPersistence.putArtwork(updatedRow);
      const updatedRecord = this.toRecord(updatedRow);

      const nextArtworks = this.state.artworks.map((a) => (a.id === id ? updatedRecord : a));
      this.state = {
        ...this.state,
        artworks: nextArtworks,
        isBusy: false,
      };
      this.emit();
    } catch (err) {
      this.state = { ...this.state, isBusy: false };
      this.emit();
      throw err;
    }
  }

  public async updateArtwork(
    id: string,
    patch: {
      title?: string;
      artist?: string;
      editPatch?: Partial<ArtworkEditSettings>;
    },
  ): Promise<void> {
    const existing = this.state.artworks.find((a) => a.id === id);
    const blob = this.blobs.get(id);
    if (!existing || !blob) return;

    const nextEdit = patch.editPatch
      ? synchronizeEditSettings(
          existing.edit,
          patch.editPatch,
          existing.naturalWidth,
          existing.naturalHeight,
        )
      : existing.edit;

    const thumbnailBlob = await generateThumbnailBlob(blob, nextEdit, 320);
    const oldUrls = this.objectUrls.get(id);
    if (oldUrls?.thumb && oldUrls.thumb !== oldUrls.source) {
      URL.revokeObjectURL(oldUrls.thumb);
    }
    const newThumbUrl = URL.createObjectURL(thumbnailBlob);
    this.objectUrls.set(id, { source: oldUrls?.source, thumb: newThumbUrl });

    const updatedRow: StoredArtworkRow = {
      id,
      title: patch.title !== undefined ? patch.title : existing.title,
      artist: patch.artist !== undefined ? patch.artist : existing.artist,
      mimeType: existing.mimeType,
      naturalWidth: existing.naturalWidth,
      naturalHeight: existing.naturalHeight,
      edit: nextEdit,
      blob,
      thumbnailBlob,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
      isSample: existing.isSample,
    };

    await galleryPersistence.putArtwork(updatedRow);
    const updatedRecord = this.toRecord(updatedRow);

    const nextArtworks = this.state.artworks.map((a) => (a.id === id ? updatedRecord : a));
    const nextPlacements = computeExhibitionLayout(
      nextArtworks,
      this.state.placements,
      this.treeColliders,
    );
    await galleryPersistence.savePlacements(nextPlacements);

    this.state = {
      ...this.state,
      artworks: nextArtworks,
      placements: nextPlacements,
    };
    this.emit();
  }

  public async removeArtwork(id: string): Promise<void> {
    const urls = this.objectUrls.get(id);
    if (urls?.source) URL.revokeObjectURL(urls.source);
    if (urls?.thumb && urls.thumb !== urls.source) URL.revokeObjectURL(urls.thumb);
    this.objectUrls.delete(id);
    this.blobs.delete(id);

    await galleryPersistence.deleteArtwork(id);
    const nextArtworks = this.state.artworks.filter((a) => a.id !== id);
    const nextPlacements = { ...this.state.placements };
    delete nextPlacements[id];

    this.state = {
      ...this.state,
      artworks: nextArtworks,
      placements: nextPlacements,
    };
    this.emit();
  }

  public async clearAll(): Promise<void> {
    for (const urls of this.objectUrls.values()) {
      if (urls.source) URL.revokeObjectURL(urls.source);
      if (urls.thumb && urls.thumb !== urls.source) URL.revokeObjectURL(urls.thumb);
    }
    this.objectUrls.clear();
    this.blobs.clear();

    await galleryPersistence.clearArtworksAndPlacements();
    this.state = {
      ...this.state,
      artworks: [],
      placements: {},
    };
    this.emit();
  }

  public async restoreSampleCollection(): Promise<void> {
    this.state = { ...this.state, isBusy: true };
    this.emit();

    try {
      const samples = await generateSampleArtworks();
      const existingIds = new Set(this.state.artworks.map((a) => a.id));
      const newRecords: ArtworkRecord[] = [];

      for (const row of samples) {
        if (!existingIds.has(row.id)) {
          await galleryPersistence.putArtwork(row);
          newRecords.push(this.toRecord(row));
        }
      }

      const nextArtworks = [...this.state.artworks, ...newRecords];
      const nextPlacements = computeExhibitionLayout(
        nextArtworks,
        this.state.placements,
        this.treeColliders,
      );
      await galleryPersistence.savePlacements(nextPlacements);

      this.state = {
        ...this.state,
        artworks: nextArtworks,
        placements: nextPlacements,
        isBusy: false,
      };
      this.emit();
    } catch (err) {
      this.state = { ...this.state, isBusy: false };
      this.emit();
      throw err;
    }
  }

  public async setQualitySettings(settings: QualitySettingsState): Promise<void> {
    await galleryPersistence.saveSetting('qualitySettings', settings);
    this.state = {
      ...this.state,
      qualitySettings: settings,
    };
    this.emit();
  }

  /**
   * Public integration API allowing an external web application or backend
   * to inject or synchronize exhibition artworks directly.
   */
  public async importExternalArtworks(items: ExternalArtworkInput[]): Promise<ArtworkRecord[]> {
    const imported: ArtworkRecord[] = [];
    const baseTime = Date.now();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let blob = item.blob;
      if (!blob && item.imageUrl) {
        const res = await fetch(item.imageUrl);
        blob = await res.blob();
      }
      if (!blob) continue;

      const decoded = await decodeBlobToImage(blob);
      decoded.bitmap?.close();

      const id = item.id ?? createId();
      let edit = createDefaultArtworkEdit(decoded.width, decoded.height);
      if (item.widthCm && item.heightCm) {
        const wCm = clampDimensionCm(item.widthCm);
        const hCm = clampDimensionCm(item.heightCm);
        edit = {
          ...edit,
          aspectPreset: 'custom',
          orientation: wCm >= hCm ? 'landscape' : 'portrait',
          widthCm: wCm,
          heightCm: hCm,
          crop: computeCropRect(decoded.width, decoded.height, wCm / hCm, 1, 0, 0),
        };
      }
      if (item.medium) {
        edit.medium = item.medium;
      }

      const thumbnailBlob = await generateThumbnailBlob(blob, edit, 320);
      const row: StoredArtworkRow = {
        id,
        title: item.title,
        artist: item.artist ?? 'Exhibition Artist',
        mimeType: blob.type || 'image/jpeg',
        naturalWidth: decoded.width,
        naturalHeight: decoded.height,
        edit,
        blob,
        thumbnailBlob,
        createdAt: baseTime + i,
        updatedAt: baseTime + i,
      };

      await galleryPersistence.putArtwork(row);
      imported.push(this.toRecord(row));
    }

    if (imported.length > 0) {
      const merged = new Map<string, ArtworkRecord>();
      for (const art of this.state.artworks) merged.set(art.id, art);
      for (const art of imported) merged.set(art.id, art);
      const nextArtworks = Array.from(merged.values());
      const nextPlacements = computeExhibitionLayout(
        nextArtworks,
        this.state.placements,
        this.treeColliders,
      );
      await galleryPersistence.savePlacements(nextPlacements);
      this.state = {
        ...this.state,
        artworks: nextArtworks,
        placements: nextPlacements,
      };
      this.emit();
    }

    return imported;
  }
}

export const exhibitionStore = new ExhibitionStore();
