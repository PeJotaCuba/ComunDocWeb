/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as adminAuth from "../adminAuth.js";
import type * as adminAuthInternal from "../adminAuthInternal.js";
import type * as adminCatalog from "../adminCatalog.js";
import type * as adminEphemerides from "../adminEphemerides.js";
import type * as adminHomeHighlights from "../adminHomeHighlights.js";
import type * as categories from "../categories.js";
import type * as documents from "../documents.js";
import type * as ephemerides from "../ephemerides.js";
import type * as homeFeed from "../homeFeed.js";
import type * as lib_authGuard from "../lib/authGuard.js";
import type * as lib_cryptoNode from "../lib/cryptoNode.js";
import type * as lib_ephemeridesRules from "../lib/ephemeridesRules.js";
import type * as lib_securityRules from "../lib/securityRules.js";
import type * as news from "../news.js";
import type * as search from "../search.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  adminAuth: typeof adminAuth;
  adminAuthInternal: typeof adminAuthInternal;
  adminCatalog: typeof adminCatalog;
  adminEphemerides: typeof adminEphemerides;
  adminHomeHighlights: typeof adminHomeHighlights;
  categories: typeof categories;
  documents: typeof documents;
  ephemerides: typeof ephemerides;
  homeFeed: typeof homeFeed;
  "lib/authGuard": typeof lib_authGuard;
  "lib/cryptoNode": typeof lib_cryptoNode;
  "lib/ephemeridesRules": typeof lib_ephemeridesRules;
  "lib/securityRules": typeof lib_securityRules;
  news: typeof news;
  search: typeof search;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
