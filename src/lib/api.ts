/**
 * Shapes of the JSON API shared by the server and the browser. The scanner itself never calls the API with
 * screenshots or discoveries: they stay in the browser (docs/PLAN.md §7).
 */
import type { ErrorParams, FieldError } from './errors';

/** What `GET /api/settings/public` returns: what the scanner page needs. */
export interface PublicSettings {
  siteTitle: string;
  supportUrl: string;
}

export interface ApiErrorBody {
  error: string;
  message: string;
  fields?: FieldError[];
  /** Values the message needs, e.g. `{ retryAfterSeconds }` for `maintenance` (API-6). */
  params?: ErrorParams;
}
