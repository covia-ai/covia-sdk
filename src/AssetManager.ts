import { AssetMetadata, AssetID, AssetListOptions, CatalogListOptions, AssetList, ExpandedAssetList, MyAssetList, ExpandedMyAssetList, ContentHashResult, NotFoundError, AssetNotFoundError, AssetPinResult, OperationRunner, VenueInterface } from './types';
import { assetHash } from './did';
import { getAssetMetadataStore, persistentCacheKey } from './asset-cache';
import { Asset } from './Asset';
import { Operation } from './Operation';
import { DataAsset } from './DataAsset';
import { venueJson, VenueRequestContext, venueStream } from './VenueTransport';

interface AssetManagerVenue extends VenueRequestContext {
  operations: OperationRunner;
}

export class AssetManager {
  // Memory cache is manager/venue-local. Content-addressed metadata may still
  // be shared deliberately through the configured persistent metadata store.
  private cache = new Map<AssetID, AssetMetadata>();

  constructor(private venue: AssetManagerVenue) {}

  /**
   * Get an asset by lattice address.
   *
   * `assetId` may be a content hash (`<hash>`, `a/<hash>`, `<DID>/a/<hash>`) or
   * a mutable lattice path the venue resolves (`w/my-assets/foo`, `o/my-op`,
   * `<DID>/w/...`). Only content-addressed (immutable) refs are cached;
   * mutable paths are always re-fetched, so a changed value is never served stale.
   *
   * **Content-addressed refs are caller-relative, not global** (covia#502). A
   * bare hash or `a/<hash>` names the asset in *your own* `a/` namespace, so it
   * 404s for a hash someone else registered, and for an anonymous request.
   * Address another owner's asset explicitly as `<ownerDID>/a/<hash>`, and the
   * venue's own catalog as `<venueDID>/a/<hash>`. Only the DID-qualified form
   * is portable, so only it is eligible for the cross-session metadata store;
   * caller-relative refs are cached in memory on this manager alone.
   * @param assetId - Asset identifier or lattice address
   * @returns Returns either an Operation or DataAsset based on the asset's metadata
   */
  async get(assetId: AssetID): Promise<Asset> {
    // The memory cache is scoped to this manager, and therefore to one Venue
    // and the identity it was authenticated as. Reassigning `venue.auth` makes
    // caller-relative entries here stale in the authorization sense — call
    // `clearCache()` after an identity change. (There is no general
    // `Auth.getDID()` to detect it from; only Ed25519Auth exposes one.)
    if (this.cache.has(assetId)) {
      return this._wrap(assetId, this.cache.get(assetId)!);
    }
    const hash = assetHash(assetId);
    // Portable, DID-qualified refs may also be served from the persistent
    // store — the same record under the same owner on any venue, across
    // sessions. Caller-relative refs must not go in a store that outlives the
    // identity that filled it.
    const storeKey = persistentCacheKey(assetId);
    if (storeKey) {
      const persisted = getAssetMetadataStore()?.get(storeKey);
      if (persisted) {
        this.cache.set(assetId, persisted);
        return this._wrap(assetId, persisted);
      }
    }
    try {
      const data = await venueJson<AssetMetadata>(
        this.venue,
        `/api/v1/assets/${assetId}`,
        { contentType: null },
      );
      // Cache only immutable, content-addressed refs — caching a mutable
      // lattice path (w/…, o/…) would serve stale data after it changes.
      if (hash) {
        this.cache.set(assetId, data);
        if (storeKey) getAssetMetadataStore()?.put(storeKey, data);
      }
      return this._wrap(assetId, data);
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw new AssetNotFoundError(assetId);
      }
      throw error;
    }
  }

  private _wrap(assetId: AssetID, data: AssetMetadata): Asset {
    if (data.operation) {
      return new Operation(assetId, this.venue as unknown as VenueInterface, data);
    }
    return new DataAsset(assetId, this.venue as unknown as VenueInterface, data);
  }

  /**
   * List assets with pagination support
   * @param options - Pagination options (offset, limit). Pass
   * `{ expand: 'metadata' }` to get each item's metadata inlined as
   * `{id, metadata}` instead of a bare id string, sparing a per-id fetch.
   * Pass `kind: 'data'` or `kind: 'operation'` to have the venue filter the
   * catalog before paging (see {@link CatalogListOptions}).
   */
  async list(options: CatalogListOptions & { expand: 'metadata' }): Promise<ExpandedAssetList>;
  async list(options?: CatalogListOptions): Promise<AssetList>;
  async list(options: CatalogListOptions = {}): Promise<AssetList | ExpandedAssetList> {
    const params = new URLSearchParams();
    params.set('offset', String(options.offset ?? 0));
    if (options.limit !== undefined) {
      params.set('limit', String(options.limit));
    }
    if (options.expand !== undefined) {
      params.set('expand', options.expand);
    }
    if (options.kind !== undefined) {
      params.set('kind', options.kind);
    }
    return venueJson<AssetList | ExpandedAssetList>(
      this.venue,
      `/api/v1/assets?${params.toString()}`,
      { contentType: null },
    );
  }

  /**
   * List the authenticated caller's own assets — the per-user a/ namespace
   * populated by `store`/`pin`, distinct from the venue-wide catalog `list()`
   * reads. Job-free (a plain GET, not an operation invocation).
   * Each item's `ref` is its full address, `<caller DID>/a/<hash>`.
   * @param options - Pagination options (offset, limit). Pass
   * `{ expand: 'metadata' }` to get each item's metadata too, so a caller can
   * tell a content artifact from a reference without reading each asset
   * (covia 0.13; older venues ignore it and return summaries only).
   */
  async listMine(options: AssetListOptions & { expand: 'metadata' }): Promise<ExpandedMyAssetList>;
  async listMine(options?: AssetListOptions): Promise<MyAssetList>;
  async listMine(options: AssetListOptions = {}): Promise<MyAssetList | ExpandedMyAssetList> {
    const params = new URLSearchParams();
    params.set('scope', 'own');
    params.set('offset', String(options.offset ?? 0));
    if (options.limit !== undefined) {
      params.set('limit', String(options.limit));
    }
    if (options.expand !== undefined) {
      params.set('expand', options.expand);
    }
    return venueJson<MyAssetList | ExpandedMyAssetList>(
      this.venue,
      `/api/v1/assets?${params.toString()}`,
      { contentType: null },
    );
  }

  /**
   * Register a new asset
   * @param assetData - Asset configuration
   */
  async register(assetData: unknown): Promise<Asset> {
    // POST /api/v1/assets returns the new asset's id as a bare (JSON-encoded)
    // string — confirmed against the venue (buildResult(201, id.toHexString()))
    // and the Python SDK — so feeding it straight into get() is correct.
    return venueJson<AssetID>(this.venue, '/api/v1/assets', {
      method: 'POST',
      body: JSON.stringify(assetData),
    }).then(response => this.get(response));
  }

  /**
   * Get asset metadata
   * @param assetId - Asset identifier
   */
  async getMetadata(assetId: string): Promise<AssetMetadata> {
    try {
      return await venueJson<AssetMetadata>(
        this.venue,
        `/api/v1/assets/${assetId}`,
        { contentType: null },
      );
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw new AssetNotFoundError(assetId);
      }
      throw error;
    }
  }

  /**
   * Put content to asset
   * @param assetId - Asset identifier
   * @param content - Content to upload
   * @returns The content hash returned by the server
   */
  async putContent(assetId: string, content: BodyInit): Promise<ContentHashResult> {
    try {
      return await venueJson<ContentHashResult>(this.venue, `/api/v1/assets/${assetId}/content`, {
        method: 'PUT',
        contentType: null,
        body: content,
      });
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw new AssetNotFoundError(assetId);
      }
      throw error;
    }
  }

  /**
   * Get asset content. Resolves any reference form the metadata endpoint
   * does — a bare hash, `a/<hash>`, a workspace/operation path, or a
   * DID-qualified URL — via the venue's canonical `GET /api/v1/content/{ref}`
   * (covia#368), not the hash-only legacy `assets/{id}/content` route.
   * @param assetId - Asset reference (any form)
   */
  async getContent(assetId: string): Promise<ReadableStream<Uint8Array> | null> {
    try {
      const response = await venueStream(
        this.venue,
        `/api/v1/content/${assetId}`,
        { contentType: null },
      );
      return response.body;
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw new AssetNotFoundError(assetId);
      }
      throw error;
    }
  }

  /**
   * Pin a resolvable value into the content-addressed asset store.
   * Idempotent — same value produces the same hash.
   * @param path - Source address (hex hash, /a/<hash>, /o/<name>, /v/<path>, DID URL, or workspace path)
   */
  async pin(path: string): Promise<AssetPinResult> {
    return this.venue.operations.run<AssetPinResult>('v/ops/asset/pin', { path });
  }

  /**
   * Clear the asset cache.
   */
  clearCache(): void {
    this.cache.clear();
  }

  /** Clear the explicitly configured cross-session metadata store. */
  clearPersistentCache(): void {
    getAssetMetadataStore()?.clear();
  }

}
