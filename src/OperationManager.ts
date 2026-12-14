import { OperationInfo, InvokeOptions, JobMetadata, VenueInterface, CoviaError } from './types';
import { Job } from './Job';
import { venueJson, VenueRequestContext } from './VenueTransport';

interface OperationManagerVenue extends VenueRequestContext {
  privateJobs?: boolean;
}

export class OperationManager {
  constructor(private venue: OperationManagerVenue) {}

  /**
   * List all named operations available on this venue
   */
  async list(): Promise<OperationInfo[]> {
    return venueJson<OperationInfo[]>(this.venue, '/api/v1/operations');
  }

  /**
   * Get details of a named operation
   * @param name - Operation name (e.g., "v/ops/schema/infer")
   */
  async get(name: string): Promise<OperationInfo> {
    return venueJson<OperationInfo>(this.venue, `/api/v1/operations/${name}`);
  }

  /**
   * Execute an operation and wait for the result
   *
   * By default this invokes a Job and polls it, so the result is read back from
   * the job record: an output field the operation declares in `secretFields`
   * comes back as `"HIDDEN"`. Pass `{ direct: true }` (or `{ private: true }`)
   * to use the venue's result-oriented `POST /api/v1/run` instead, which
   * answers with the result itself, secret fields included.
   *
   * @param assetId - Operation asset ID or named operation
   * @param input - Operation input parameters
   * @param options - Execution options (ucans, direct or private execution)
   * @throws {JobFailedError} On the default (Job) path, when the job fails.
   * @throws {GridError} On the direct path, when the venue refuses the run or
   *   the operation fails: the status and message are the venue's answer.
   */
  async run<T = unknown>(assetId: string, input?: unknown, options?: InvokeOptions): Promise<T> {
    const privateJob = options?.private ?? this.venue.privateJobs ?? false;
    if (privateJob || options?.direct) {
      return this._runDirect<T>(assetId, input, options, privateJob);
    }
    const job = await this.invoke(assetId, input, options);
    return (await job.result()) as T;
  }

  /**
   * Result-oriented execution through `POST /api/v1/run` (covia #316). The
   * request stays open until the operation finishes and the response body is
   * the operation's output. `/invoke` always creates a durable Job and rejects
   * `private`, so private execution (covia #192) goes through here too: the
   * venue then uses a transient job with no ID to poll or recover.
   */
  private async _runDirect<T>(assetId: string, input: unknown, options: InvokeOptions | undefined, privateJob: boolean): Promise<T> {
    const payload: Record<string, unknown> = {
      operation: assetId,
      input: input,
    };
    if (privateJob) payload.private = true;
    if (options?.ucans) payload.ucans = options.ucans;
    return venueJson<T>(this.venue, '/api/v1/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  /**
   * Execute an operation and return a Job for tracking
   * @param assetId - Operation asset ID or named operation
   * @param input - Operation input parameters
   * @param options - Invoke options (e.g., ucans)
   */
  async invoke(assetId: string, input?: unknown, options?: InvokeOptions): Promise<Job> {
    // Same precedence rule as run(): an explicit per-call `private` (true OR
    // false) overrides the deprecated connection-wide flag.
    if (options?.private ?? this.venue.privateJobs) {
      throw new CoviaError(
        'Private execution requires run(): the venue runs a private job without a Job ID ' +
        'to poll, so invoke() cannot return one.');
    }
    const payload: Record<string, unknown> = {
      operation: assetId,
      input: input
    };
    if (options?.ucans) {
      payload.ucans = options.ucans;
    }
    const response = await venueJson<JobMetadata>(this.venue, '/api/v1/invoke', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return new Job(response.id ?? '', this.venue as unknown as VenueInterface, response);
  }
}
