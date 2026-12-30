import 'dotenv/config';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import multer from 'multer';
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import {
  createPkcePair,
  signPayload,
  verifySignedPayload,
  createConnectTicket,
  verifyConnectTicket,
  exchangeCodeForToken,
  getValidEtsyToken,
} from './lib/etsyOAuth.js';
import { evaluateReceipt, matchProductListing } from './lib/verifyPurchase.js';
import { extractAccentColor } from './lib/brandColor.js';
import { renderLandingPageDocument, renderNotFoundPage, getPageTitle } from './lib/landingPageTemplate.js';
import { createMtoStore } from './lib/mtoStore.js';
import { syncMadeToOrderReceipts } from './lib/etsySync.js';
import { importAsset } from './lib/assetImporter.js';
import { SOCIAL_PLATFORMS } from './lib/pageStorySchema.js';
import { buildPriceLineFact, buildBuyLinkFact, buildAvailabilityFact, applyHomepageCtaOverride, buildFaqEntries, buildFaqJsonLd, resolveBuyerFacingPrice } from './lib/listingFacts.js';
import { applyExamplePageOverrides } from './lib/examplePage.js';
import { assembleLandingPage } from './lib/landingPageAssembly.js';
import { buildSitemapXml, buildPageUrl } from './lib/sitemap.js';
import { canonicalizeOlderPages } from './lib/duplicateListings.js';
import { buildSlug, generateShortId, buildSlugId, parseShortIdFromParam, isLegacyUuid } from './lib/slug.js';
import { notifyIndexNow } from './lib/indexNow.js';
import { generatePinBatch } from './lib/pinCopyGenerator.js';
import { renderPinImage } from './lib/pinImageRenderer.js';
import { applyTextEdits } from './lib/pageTextEdits.js';

const {
  ETSY_API_KEY, ETSY_SHARED_SECRET, ANTHROPIC_API_KEY, PINTEREST_ACCESS_TOKEN,
  FACEBOOK_PAGE_ACCESS_TOKEN, FACEBOOK_PAGE_ID, INSTAGRAM_BUSINESS_ACCOUNT_ID,
  TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, TIKTOK_REDIRECT_URI = 'http://localhost:3000/auth/tiktok/callback',
  SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
  ETSY_SELLER_SHOP_NAME, ETSY_PRODUCT_LISTING_ID, ETSY_PIN_PRODUCT_LISTING_ID, ETSY_SHOP_NAME_QUESTION_ID,
  ETSY_OAUTH_REDIRECT_URI = 'http://localhost:3000/auth/etsy/callback',
  PORT = 3000,
  CRON_SECRET,
  // Etsy has no shop-timezone field at all -- this is the one piece of
  // seller-provided config in the whole price/date-formatting pipeline that
  // can't come from Etsy's API. Defaults to lib/listingFacts.js's
  // DEFAULT_TIMEZONE (the seller's own confirmed timezone) if unset.
  SELLER_TIMEZONE,
  // The canonical production domain -- used for the sitemap's <loc>/<lastmod>
  // entries, every page's canonical tag, and Product JSON-LD's url, so all
  // three always agree regardless of which host header a given request
  // happened to arrive on (a Vercel preview URL, www vs. apex, etc.).
  SITE_URL = 'https://launchnestai.com',
  // IndexNow proves domain ownership by serving the key itself at
  // /<key>.txt -- generated once (crypto.randomBytes(16).toString('hex')),
  // stored here, never committed. IndexNow is simply disabled (routes
  // 404, notifications skipped) when this isn't set.
  INDEXNOW_KEY,
} = process.env;

if (!ETSY_API_KEY || !ETSY_SHARED_SECRET) {
  console.error('Missing ETSY_API_KEY or ETSY_SHARED_SECRET. Copy .env.example to .env and fill both in.');
  process.exit(1);
}

if (!ANTHROPIC_API_KEY) {
  console.warn('Missing ANTHROPIC_API_KEY. The "Create Landing Page" feature will be unavailable.');
}

if (!PINTEREST_ACCESS_TOKEN) {
  console.warn('Missing PINTEREST_ACCESS_TOKEN. Pinterest posting will be unavailable.');
}

if (!FACEBOOK_PAGE_ACCESS_TOKEN || !FACEBOOK_PAGE_ID) {
  console.warn('Missing FACEBOOK_PAGE_ACCESS_TOKEN/FACEBOOK_PAGE_ID. Facebook posting will be unavailable.');
}

if (!INSTAGRAM_BUSINESS_ACCOUNT_ID) {
  console.warn('Missing INSTAGRAM_BUSINESS_ACCOUNT_ID. Instagram posting will be unavailable.');
}

if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET) {
  console.warn('Missing TIKTOK_CLIENT_KEY/TIKTOK_CLIENT_SECRET. TikTok posting will be unavailable.');
}

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn('Missing SUPABASE_URL/SUPABASE_ANON_KEY. Login/signup will be unavailable.');
}

if (!SUPABASE_SERVICE_ROLE_KEY) {
  console.warn('Missing SUPABASE_SERVICE_ROLE_KEY. The admin panel will be unavailable.');
}

if (!ETSY_SELLER_SHOP_NAME || !ETSY_PRODUCT_LISTING_ID) {
  console.warn('Missing ETSY_SELLER_SHOP_NAME or ETSY_PRODUCT_LISTING_ID. Automatic purchase verification will be unavailable.');
}

if (!ETSY_PIN_PRODUCT_LISTING_ID) {
  console.warn('Missing ETSY_PIN_PRODUCT_LISTING_ID. Automatic purchase verification for Pinterest Pins will be unavailable until that listing exists and this is set.');
}

// Every product sold on Etsy that grants an allowance when verified, with
// how many units one order grants. Pinterest Pins is a true standalone
// product (verifyPurchase.js's matchProductListing lets a buyer activate an
// account with only a pin purchase on file, no landing-page purchase ever) --
// omitted entirely (listingId undefined) until ETSY_PIN_PRODUCT_LISTING_ID is
// configured, so matchProductListing simply never matches it.
const PRODUCT_LISTINGS = [
  { product: 'landing_page', listingId: ETSY_PRODUCT_LISTING_ID, repurchaseGrant: 3 },
  { product: 'pinterest_pins', listingId: ETSY_PIN_PRODUCT_LISTING_ID, repurchaseGrant: 3 },
];

// Service-role client: bypasses row-level security entirely, so it's only ever
// used server-side and never sent to the browser. Three legitimate uses here:
// admin-only routes (gated by requireAdmin), routes gated by requireApproved /
// requireAuth (which use it to verify the caller's own token and profile), and
// the fully public GET /p/:param, whose entire job is public serving -- it
// deliberately bypasses the owner-only select policy on landing_pages, the same
// reasoning already used for etsy_seller_connection.
const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  : null;

async function requireAdmin(req, res, next) {
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Admin features are not configured on the server.' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Missing Authorization header.' });
  }

  const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !user) {
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();
  if (profileError || profile?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }

  req.adminUser = user;
  next();
}

async function requireApproved(req, res, next) {
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Auth is not configured on the server.' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Missing Authorization header.' });
  }

  const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !user) {
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('email, role, status, etsy_shop_name, etsy_buyer_user_id, purchase_verified_at')
    .eq('id', user.id)
    .single();
  if (profileError || (profile?.role !== 'admin' && profile?.status !== 'approved')) {
    return res.status(403).json({ error: 'Your account is pending approval.' });
  }

  req.user = user;
  req.profile = profile;
  next();
}

// Like requireApproved, but deliberately does not check status/role -- this is
// the one endpoint whose entire job is to move an account out of "requested".
async function requireAuth(req, res, next) {
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Auth is not configured on the server.' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Missing Authorization header.' });
  }

  const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !user) {
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id, email, role, status')
    .eq('id', user.id)
    .single();
  if (profileError || !profile) {
    return res.status(401).json({ error: 'No profile found for this account.' });
  }

  req.user = user;
  req.profile = profile;
  next();
}

const anthropic = ANTHROPIC_API_KEY ? new Anthropic({ apiKey: ANTHROPIC_API_KEY }) : null;

const PINTEREST_BASE = 'https://api.pinterest.com/v5';

async function pinterestFetch(path, options = {}) {
  const res = await fetch(`${PINTEREST_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${PINTEREST_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = body?.message || `Pinterest API ${res.status}`;
    throw new Error(message);
  }
  return body;
}

const META_BASE = 'https://graph.facebook.com/v21.0';

async function metaFetch(path, params) {
  const url = new URL(`${META_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value != null) url.searchParams.set(key, value);
  }
  const res = await fetch(url, { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = body?.error?.message || `Meta API ${res.status}`;
    throw new Error(message);
  }
  return body;
}

// --- TikTok: OAuth token is per-user and short-lived, so it's persisted to
// a local gitignored file rather than kept only in memory.
// os.tmpdir() is writable both locally and on Vercel (whose function filesystem
// is otherwise read-only) — the project directory itself is not writable there.
const TIKTOK_TOKEN_FILE = path.join(os.tmpdir(), 'etsy-shop-viewer-tiktok-token.json');

function readTikTokToken() {
  try {
    return JSON.parse(fs.readFileSync(TIKTOK_TOKEN_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function writeTikTokToken(token) {
  fs.writeFileSync(TIKTOK_TOKEN_FILE, JSON.stringify(token, null, 2));
}

async function tiktokFetch(path, options = {}) {
  const token = readTikTokToken();
  if (!token) throw new Error('TikTok is not connected. Visit /auth/tiktok to connect it.');

  const res = await fetch(`https://open.tiktokapis.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      ...options.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.error?.code && body.error.code !== 'ok') {
    throw new Error(body?.error?.message || `TikTok API ${res.status}`);
  }
  return body;
}

const ETSY_BASE = 'https://openapi.etsy.com/v3/application';
const PAGE_SIZE = 100;
const CONCURRENCY = 2;
const MAX_RETRIES = 5;
const API_KEY_HEADER = `${ETSY_API_KEY}:${ETSY_SHARED_SECRET}`;

const mtoStore = supabaseAdmin ? createMtoStore(supabaseAdmin) : null;

// Fetches one page of the seller's receipts for made-to-order sync. Mirrors
// the retry-on-429 behavior of etsyFetch(), but this needs query params and
// an Authorization header, which etsyFetch() doesn't support.
async function listMtoReceipts({ minCreated, minLastModified, maxLastModified, limit, offset }, attempt = 0) {
  const etsyToken = await getValidEtsyToken(supabaseAdmin, ETSY_API_KEY);
  if (!etsyToken) throw new Error('No Etsy seller connection configured.');

  const params = new URLSearchParams({ limit: String(limit), offset: String(offset), sort_on: 'created', sort_order: 'asc' });
  if (minCreated) params.set('min_created', String(Math.floor(minCreated.getTime() / 1000)));
  if (minLastModified) params.set('min_last_modified', String(Math.floor(minLastModified.getTime() / 1000)));
  if (maxLastModified) params.set('max_last_modified', String(Math.floor(maxLastModified.getTime() / 1000)));

  const res = await fetch(`${ETSY_BASE}/shops/${etsyToken.shopId}/receipts?${params}`, {
    headers: { 'x-api-key': API_KEY_HEADER, Authorization: `Bearer ${etsyToken.accessToken}` },
  });

  if (res.status === 429 && attempt < MAX_RETRIES) {
    const retryAfterSec = Number(res.headers.get('retry-after'));
    const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : 500 * 2 ** attempt;
    await sleep(delayMs);
    return listMtoReceipts({ minCreated, minLastModified, maxLastModified, limit, offset }, attempt + 1);
  }
  if (!res.ok) throw new Error(`Etsy API ${res.status}: ${await res.text()}`);

  const body = await res.json();
  return { receipts: body.results ?? [] };
}

// Confirms the buyer's pasted product link resolves to a real, active
// listing -- reuses the existing public etsyFetch() (no OAuth needed for
// listing reads).
async function resolveMtoListing(listingId) {
  try {
    const listing = await etsyFetch(`/listings/${listingId}`);
    if (listing.state !== 'active') return null;
    return { title: listing.title, price: listing.price, currency: listing.price?.currency_code, state: listing.state };
  } catch {
    return null;
  }
}

// Downloads a buyer-uploaded asset through the restricted importer, then
// copies the validated bytes into the private mto-assets bucket.
async function importAndStoreMtoAsset(transactionId, sourceUrl) {
  const result = await importAsset(sourceUrl);
  if (!result.ok) return { status: 'failed', failureReason: result.failureReason };

  const extension = (result.contentType.split('/')[1] || 'bin').replace('jpeg', 'jpg');
  const storageKey = `${transactionId}/${crypto.randomUUID()}.${extension}`;
  const { error } = await supabaseAdmin.storage.from('mto-assets').upload(storageKey, result.buffer, { contentType: result.contentType });
  if (error) return { status: 'failed', failureReason: `storage_upload_failed: ${error.message}` };

  return { status: 'downloaded', storageKey, contentType: result.contentType, byteSize: result.byteSize };
}

async function getMtoSettings() {
  const { data, error } = await supabaseAdmin.from('mto_settings').select('enabled, cutover_at').eq('id', 1).single();
  if (error) throw new Error(error.message);
  return { enabled: data.enabled, cutoverAt: data.cutover_at };
}

async function runMtoSync(trigger) {
  if (!mtoStore) throw new Error('Made-to-order intake is not configured on the server.');
  const settings = await getMtoSettings();
  if (!settings.enabled || !settings.cutoverAt) {
    return { skipped: true, reason: 'not_enabled' };
  }
  const etsyToken = await getValidEtsyToken(supabaseAdmin, ETSY_API_KEY);
  if (!etsyToken) throw new Error('No Etsy seller connection configured.');

  return syncMadeToOrderReceipts({
    listReceipts: listMtoReceipts,
    resolveListing: resolveMtoListing,
    importAndStoreAsset: importAndStoreMtoAsset,
    store: mtoStore,
    listingId: ETSY_PRODUCT_LISTING_ID,
    shopId: etsyToken.shopId,
    cutoverAt: settings.cutoverAt,
    trigger,
  });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Every caller of etsyFetch runs inside an interactive request bound by the
// same 60s Vercel function timeout (vercel.json) -- unlike listMtoReceipts
// below, which is cron-triggered and can afford the full shared MAX_RETRIES
// budget. With MAX_RETRIES=5, a single rate-limited call could burn ~15s+ of
// backoff sleep on its own; some request paths (e.g. landing-page creation)
// make two etsyFetch calls, so that alone could approach or exceed the whole
// time budget before any real work happens. A lower retry count, plus a cap
// on any single delay (an Etsy-provided retry-after header could otherwise
// be arbitrarily large), keeps this bounded without giving up retries
// entirely.
const ETSY_FETCH_MAX_RETRIES = 2;
const ETSY_FETCH_MAX_DELAY_MS = 3000;

async function etsyFetch(path, attempt = 0) {
  const res = await fetch(`${ETSY_BASE}${path}`, {
    headers: { 'x-api-key': API_KEY_HEADER },
  });

  if (res.status === 429 && attempt < ETSY_FETCH_MAX_RETRIES) {
    const retryAfterSec = Number(res.headers.get('retry-after'));
    const delayMs = Math.min(
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : 500 * 2 ** attempt,
      ETSY_FETCH_MAX_DELAY_MS,
    );
    await sleep(delayMs);
    return etsyFetch(path, attempt + 1);
  }

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Etsy API ${res.status}: ${body}`);
  }
  return res.json();
}

// The plain /listings/{id} endpoint's `price` field is, per Etsy's own docs,
// "the minimum possible price" -- it never reflects an active sale. The real
// buyer-facing price (with discount info) only exists via includes=BuyerPrice
// on the batch listings endpoint. buyer_country is kept for its own purpose
// (VAT/shipping-inclusive buyer-facing calculations) -- US is a reasonable
// fixed choice there, since the discount itself (seller-set, percentage or
// fixed amount) is the same regardless of country. currency=USD is the part
// that actually matters for display: confirmed directly against the real
// API that buyer_country alone does NOT convert currency -- without this, a
// shop priced in anything other than USD had its price shown with a "$"
// prefix on the actual foreign-currency number. Returns null (not an error)
// on any failure so callers fall back to the regular price instead of
// breaking the page over a sale badge.
async function getBuyerPrice(listingId) {
  try {
    const data = await etsyFetch(`/listings/batch?listing_ids=${listingId}&includes=BuyerPrice&buyer_country=US&currency=USD`);
    return data.results?.[0]?.buyer_price ?? null;
  } catch (err) {
    console.error('Buyer price lookup failed, using regular price:', err.message);
    return null;
  }
}

// Batch analog of getBuyerPrice, for the shop listing/picker view -- without
// this, that view (and the Pinterest Pin picker, which reuses the same
// /api/shop/:shopName response) showed listing.price even when Etsy
// reports an active sale, since formatListing previously had no way to
// know about a discount at all. Chunked the same way getListingImages
// batches listing_ids, to stay under Etsy's per-request limit.
async function getBuyerPrices(listingIds) {
  const buyerPriceByListingId = new Map();
  try {
    const chunks = [];
    for (let i = 0; i < listingIds.length; i += PAGE_SIZE) {
      chunks.push(listingIds.slice(i, i + PAGE_SIZE));
    }

    const pages = await mapWithConcurrency(chunks, chunk =>
      etsyFetch(`/listings/batch?listing_ids=${chunk.join(',')}&includes=BuyerPrice&buyer_country=US&currency=USD`)
    );

    for (const page of pages) {
      for (const listing of page.results) {
        if (listing.buyer_price) buyerPriceByListingId.set(listing.listing_id, listing.buyer_price);
      }
    }
  } catch (err) {
    // Best-effort, same as singular getBuyerPrice above: a rate-limited or
    // momentarily-down Etsy call here should fall back to everyone's
    // regular price, not break the whole shop listing/picker view.
    console.error('Batch buyer price lookup failed, using regular prices:', err.message);
  }
  return buyerPriceByListingId;
}

// Shipping cost, return policy, and variation (size/color/etc.) details each
// live behind their own Etsy endpoint, not as extra `includes` on the
// listing fetch -- a listing without that data (e.g. a digital download has
// no shipping_profile_id; many listings have no return_policy_id) means the
// id is simply absent, which these calls treat the same as a failed
// lookup: log it and return null, never block page creation on it. Facts
// derived from these null results are then just omitted by
// lib/listingFacts.js, never guessed at.
async function getShippingProfile(shopId, shippingProfileId) {
  if (!shopId || !shippingProfileId) return null;
  try {
    return await etsyFetch(`/shops/${shopId}/shipping-profiles/${shippingProfileId}`);
  } catch (err) {
    console.error('Shipping profile lookup failed:', err.message);
    return null;
  }
}

async function getReturnPolicy(shopId, returnPolicyId) {
  if (!shopId || !returnPolicyId) return null;
  try {
    return await etsyFetch(`/shops/${shopId}/policies/return/${returnPolicyId}`);
  } catch (err) {
    console.error('Return policy lookup failed:', err.message);
    return null;
  }
}

async function getListingInventory(listingId) {
  try {
    return await etsyFetch(`/listings/${listingId}/inventory`);
  } catch (err) {
    console.error('Inventory lookup failed:', err.message);
    return null;
  }
}

// A landing page's `content` is a snapshot taken at creation time -- title,
// description, and photos deliberately stay frozen so a page doesn't shift
// under a link someone's already shared. But price/quantity/availability are
// simple facts worth checking fresh on every public view. Best-effort: a
// rate-limited or momentarily-down Etsy API just falls back to the stored
// snapshot instead of breaking the page for a real shopper.
async function refreshListingAvailability(listing, storedPrice, { includeImages = false } = {}) {
  const unchanged = {
    listing: { ...listing, availability: { isAvailable: true, reason: null } },
    price: storedPrice, originalPrice: null, saleEndsAt: null, images: null,
    currencyCode: listing?.price?.currency_code ?? null,
  };
  if (!listing?.listing_id) return unchanged;

  try {
    // includes=Images only when the caller actually wants live photos
    // (today, only the homepage does) -- every /p/:param view hits this
    // same function on every pageview, and that's by far the more common
    // case, so it isn't worth the extra response weight for data almost
    // every caller would just discard.
    const live = await etsyFetch(`/listings/${listing.listing_id}${includeImages ? '?includes=Images' : ''}`);
    const isSoldOut = live.quantity === 0;
    const isAvailable = live.state === 'active' && !isSoldOut;
    const reason = isAvailable ? null : (isSoldOut ? 'sold_out' : 'deactivated');

    // Only worth the extra API call for a listing a shopper could actually
    // buy -- a sold-out/deactivated listing's sale status doesn't matter.
    const buyerPrice = isAvailable ? await getBuyerPrice(listing.listing_id) : null;
    // resolveBuyerFacingPrice's own `listing.price` fallback only kicks in
    // when buyerPrice is missing entirely -- live.price ?? listing.price
    // here is that same fallback chain this function already had (prefer
    // the freshly-fetched price over the frozen snapshot).
    const resolved = resolveBuyerFacingPrice({ price: live.price ?? listing.price }, buyerPrice);

    return {
      listing: {
        ...listing,
        quantity: live.quantity ?? listing.quantity,
        // regularMoney, not live.price -- when buyerPrice succeeded this is
        // the USD-converted regular price (see resolveBuyerFacingPrice);
        // live.price is never converted, so keeping that here would leave
        // every other reader of listing.price (the hero price tag, the shop
        // picker, etc.) showing the shop's native currency with a "$" sign
        // in front of it.
        price: resolved.regularMoney,
        availability: { isAvailable, reason },
      },
      // Only resolved.price is null when BOTH buyerPrice and live.price are
      // missing -- the storedPrice fallback below is for that total-failure
      // case only, same as the original `live.price ? ... : storedPrice`.
      price: resolved.price ?? storedPrice,
      // Only set when there's an active sale, so the template can show it
      // struck through next to the sale price -- null the rest of the time.
      originalPrice: resolved.originalPrice,
      saleEndsAt: resolved.saleEndsAt,
      currencyCode: resolved.currencyCode,
      // Etsy's current photos for this listing, in their current order --
      // null (meaning "keep the frozen snapshot's photos") if the lookup
      // below never ran or this listing somehow has none. Only consumed by
      // buildLiveLandingPageProps when its caller opts into livePhotos (see
      // that function's comment for who does and why).
      images: live.images ?? null,
    };
  } catch (err) {
    // A 404 specifically means the listing is gone entirely (deleted) --
    // worth surfacing. Anything else (rate limit, network blip, an Etsy
    // outage) is transient, so it falls back to the stored snapshot rather
    // than telling a shopper an available listing is gone.
    if (String(err.message).startsWith('Etsy API 404')) {
      return {
        listing: { ...listing, availability: { isAvailable: false, reason: 'deactivated' } },
        price: storedPrice, originalPrice: null, saleEndsAt: null, images: null,
        currencyCode: listing?.price?.currency_code ?? null,
      };
    }
    console.error('Live availability check failed, using stored snapshot:', err.message);
    return unchanged;
  }
}

// Shared by GET /p/:param and GET / (the homepage, which renders whichever
// row is flagged is_homepage -- see that route below) so the two can never
// drift apart. price_line, buy_link, and availability are baked into the
// stored pagePlan at creation time, but price and availability are the
// things refreshListingAvailability above just refreshed -- so both are
// re-derived here too, otherwise a page could keep showing a "was/now" sale
// line long after the sale ended, a "Buy on Etsy" link to a listing that's
// since sold out or been taken down, or an "available now" line for
// something no longer in stock. Every other deterministic section
// (shipping, returns, materials, who-makes-it, FAQ) stays the frozen
// snapshot, same as the rest of content.listing.
//
// livePhotos additionally swaps in Etsy's current photos wherever the
// stored pagePlan uses one -- but only the homepage route opts into that
// (see GET / below). An individual /p/:param page is a link a seller has
// already shared (on social, in a buyer message, etc.) -- its photos, like
// its copy, must stay exactly what they were when the page was made, even
// after the seller changes photos on Etsy, or it isn't really "frozen"
// anymore. The homepage isn't a shared link in that sense -- it's Kim's own
// marketing storefront, where she deliberately swaps her Etsy photos in and
// out for marketing purposes and expects the homepage to follow.
// ctaListingId: only ever set on the homepage row (see migration
// 20261221135414 and POST /api/admin/homepage) -- when the listing above
// comes back unavailable, this live-checks ctaListingId and, if IT is
// active, redirects every buy button there instead of showing "Currently
// Unavailable" (applyHomepageCtaOverride in lib/listingFacts.js does the
// actual override; this is just the live fetch it needs). Skipped entirely
// when the listing is available, so a healthy homepage never pays for the
// extra Etsy call.
async function buildLiveLandingPageProps(content, { livePhotos = false, ctaListingId = null } = {}) {
  const { listing, price, originalPrice, saleEndsAt, images: liveImages } = await refreshListingAvailability(content.listing, content.price, { includeImages: livePhotos });

  let liveListing = listing;
  let { pagePlan } = content;

  // Keyed the same way buildImageContentBlocks (lib/pageStoryGenerator.js)
  // originally labeled photos for the AI -- "Image 1", "Image 2", ... in
  // listing order -- since that's the id every pagePlan.images entry and
  // every section's imageId actually references. Matching by this position
  // label (not by photo content) is what lets a swapped-out photo resolve
  // to whichever section slot was in that position, with no need to
  // re-classify anything.
  const liveImagesByPosition = liveImages
    ? new Map(liveImages
      .map((image, index) => [`Image ${index + 1}`, image.url_fullxfull || image.url_570xN ? image : null])
      .filter(([, image]) => image))
    : null;

  if (liveImages) {
    // listing.images feeds the V1 template's getHeroImage() fallback and the
    // page's og:image/twitter:image meta tags -- swapping it here, same as
    // pagePlan.images below, so every path that can show a photo shows the
    // current ones.
    liveListing = { ...listing, images: liveImages };
  }

  if (ctaListingId && liveListing?.availability && !liveListing.availability.isAvailable) {
    let ctaListing = null;
    try {
      ctaListing = await etsyFetch(`/listings/${ctaListingId}`);
    } catch (err) {
      console.error('Homepage CTA replacement listing check failed, falling back to shop link:', err.message);
    }
    liveListing = applyHomepageCtaOverride(liveListing, ctaListingId, ctaListing);
  }

  if (pagePlan) {
    const livePriceLineFact = buildPriceLineFact({
      price, originalPrice, currencyCode: liveListing?.price?.currency_code, saleEndsAt,
      ...(SELLER_TIMEZONE ? { timezone: SELLER_TIMEZONE } : {}),
    });
    const liveBuyLinkFact = buildBuyLinkFact(liveListing);
    const liveAvailabilityFact = buildAvailabilityFact(liveListing);
    // The FAQ's "Is this available now?"/"How much does it cost?" answers
    // (and its JSON-LD twin) were otherwise frozen at creation time, same
    // as price_line/buy_link/availability used to be before the swaps
    // above -- confirmed live, this let a page keep saying "In stock." and
    // quoting a sale price in its FAQ long after the banner/buttons above
    // it correctly started saying the listing was gone. Rebuilt from the
    // exact same live facts, not a second independent check.
    const liveFaqEntries = content.facts ? buildFaqEntries(content.facts, livePriceLineFact, liveAvailabilityFact) : null;
    const liveFaqJsonLd = liveFaqEntries?.length ? buildFaqJsonLd(liveFaqEntries) : null;
    pagePlan = {
      ...pagePlan,
      sections: pagePlan.sections.map(s => {
        if (s.type === 'price_line' && livePriceLineFact) return { ...s, priceLineFact: livePriceLineFact };
        if (s.type === 'buy_link' && liveBuyLinkFact) return { ...s, buyLinkFact: liveBuyLinkFact };
        if (s.type === 'availability' && liveAvailabilityFact) return { ...s, availabilityFact: liveAvailabilityFact };
        if (s.type === 'faq' && liveFaqEntries) return { ...s, entries: liveFaqEntries };
        return s;
      }),
      faqJsonLd: liveFaqJsonLd ?? pagePlan.faqJsonLd,
      // Every section already references a photo by its "Image N" position
      // id (see liveImagesByPosition above) -- if Etsy currently has a
      // photo in that same position, show that one instead of whichever
      // photo was saved at generation time. A position Etsy no longer has
      // (e.g. the seller now has fewer photos) just keeps its frozen photo
      // rather than disappearing.
      images: liveImagesByPosition
        ? pagePlan.images.map(img => {
          const live = liveImagesByPosition.get(img.id);
          return live ? { ...img, url: live.url_fullxfull || live.url_570xN, thumbnailUrl: live.url_570xN || live.url_fullxfull } : img;
        })
        : pagePlan.images,
    };
  }

  return { listing: liveListing, price, originalPrice, pagePlan };
}

// Runs `fn` over `items` with at most CONCURRENCY in flight at once, to stay
// under Etsy's rate limit while still being much faster than one-at-a-time.
async function mapWithConcurrency(items, fn) {
  const results = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return results;
}

async function findShopByName(shopName) {
  const data = await etsyFetch(`/shops?shop_name=${encodeURIComponent(shopName)}&limit=1`);
  return data.results?.[0] ?? null;
}

// Etsy sellers can only own one shop, and a receipt's buyer_user_id is
// Etsy's own identifier (unlike a typed shop-name answer, it can't be
// mistyped) -- so this resolves the buyer's shop directly, no personalization
// question needed. Returns null (not an error) for a buyer who hasn't opened
// an Etsy shop yet, so callers can fall back to asking.
async function getShopByOwnerUserId(userId) {
  if (!userId) return null;
  try {
    return await etsyFetch(`/users/${userId}/shops`);
  } catch (err) {
    if (String(err.message).startsWith('Etsy API 404')) return null;
    throw err;
  }
}

// A buyer's free-typed answer to "Your Etsy Shop Name" (or an admin's manual
// entry) can differ from Etsy's own shop_name in small ways Etsy's shop
// search still tolerates -- extra spaces, a typed display title instead of
// the no-space handle, etc. assertShopAllowed later does an exact (modulo
// case) comparison against the shop_name Etsy returns on the listing itself,
// so storing anything other than Etsy's canonical spelling here causes that
// check to fail later even though the shop search worked fine. Best-effort:
// falls back to the raw input if Etsy's shop search can't resolve it, rather
// than blocking approval/edits on a lookup hiccup.
async function canonicalizeShopName(rawShopName) {
  if (!rawShopName) return rawShopName;
  try {
    const shop = await findShopByName(rawShopName);
    return shop?.shop_name || rawShopName;
  } catch (err) {
    console.error('Shop name canonicalization failed, using raw value:', err.message);
    return rawShopName;
  }
}

async function getAllActiveListings(shopId) {
  const firstPage = await etsyFetch(`/shops/${shopId}/listings/active?limit=${PAGE_SIZE}&offset=0`);
  const listings = [...firstPage.results];

  const remainingOffsets = [];
  for (let offset = PAGE_SIZE; offset < firstPage.count; offset += PAGE_SIZE) {
    remainingOffsets.push(offset);
  }

  const pages = await mapWithConcurrency(remainingOffsets, offset =>
    etsyFetch(`/shops/${shopId}/listings/active?limit=${PAGE_SIZE}&offset=${offset}`)
  );
  for (const page of pages) listings.push(...page.results);

  // Etsy's sort_order query param only takes effect alongside a keyword/region
  // search, which this endpoint doesn't do -- sorting here is what actually works.
  listings.sort((a, b) => (b.created_timestamp ?? 0) - (a.created_timestamp ?? 0));
  return listings;
}

// Every Etsy listing state an admin might want to hand to a shopper (or,
// for inactive/draft/expired/sold_out ones, pick as a replacement's
// replacement) -- see GET /api/admin/shop-listings, the only caller. Unlike
// getAllActiveListings above (customer-facing, active only), this is
// admin-only and deliberately shows everything.
const ADMIN_LISTING_STATES = ['active', 'inactive', 'draft', 'expired', 'sold_out'];

// Like etsyFetch, but with the Bearer token getValidEtsyToken returns --
// needed because unlike every other listing read in this file (plain
// etsyFetch, no auth), Etsy requires the listings_r OAuth scope to see a
// shop's non-active listings (confirmed directly against the real API: the
// unauthenticated call 401s even for state=active on this endpoint). Same
// retry-on-429 behavior as etsyFetch and listMtoReceipts.
async function etsyFetchAuthed(path, accessToken, attempt = 0) {
  const res = await fetch(`${ETSY_BASE}${path}`, {
    headers: { 'x-api-key': API_KEY_HEADER, Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 429 && attempt < ETSY_FETCH_MAX_RETRIES) {
    const retryAfterSec = Number(res.headers.get('retry-after'));
    const delayMs = Math.min(
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : 500 * 2 ** attempt,
      ETSY_FETCH_MAX_DELAY_MS,
    );
    await sleep(delayMs);
    return etsyFetchAuthed(path, accessToken, attempt + 1);
  }

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Etsy API ${res.status}: ${body}`);
  }
  return res.json();
}

// getListingsByShop (the generic, non-"/active" endpoint) takes a `state`
// param with exactly the ADMIN_LISTING_STATES values above -- one call per
// state, same pagination approach as getAllActiveListings.
async function getListingsByState(shopId, state, accessToken) {
  const firstPage = await etsyFetchAuthed(`/shops/${shopId}/listings?state=${state}&limit=${PAGE_SIZE}&offset=0`, accessToken);
  const listings = [...firstPage.results];

  const remainingOffsets = [];
  for (let offset = PAGE_SIZE; offset < firstPage.count; offset += PAGE_SIZE) {
    remainingOffsets.push(offset);
  }

  const pages = await mapWithConcurrency(remainingOffsets, offset =>
    etsyFetchAuthed(`/shops/${shopId}/listings?state=${state}&limit=${PAGE_SIZE}&offset=${offset}`, accessToken)
  );
  for (const page of pages) listings.push(...page.results);

  return listings.map(listing => ({ ...listing, _adminState: state }));
}

// findAllActiveListingsByShop doesn't honor includes=Images, so images are
// fetched separately via the batch listings endpoint, chunked to stay under
// Etsy's per-request listing_ids limit. accessToken is optional -- the
// customer-facing caller (GET /api/shop/:shopName) only ever asks for
// active listings, which the plain unauthenticated batch endpoint shows
// fine, but GET /api/admin/shop-listings also asks for inactive/draft
// ones, and confirmed directly against the real API: the unauthenticated
// batch endpoint doesn't 401 for those, it just silently drops them from
// `results` with no error at all -- so passing accessToken there is what
// keeps every state's listing actually showing an image once attached.
async function getListingImages(listingIds, accessToken = null) {
  const imagesByListingId = new Map();
  const chunks = [];
  for (let i = 0; i < listingIds.length; i += PAGE_SIZE) {
    chunks.push(listingIds.slice(i, i + PAGE_SIZE));
  }

  const pages = await mapWithConcurrency(chunks, chunk =>
    accessToken
      ? etsyFetchAuthed(`/listings/batch?listing_ids=${chunk.join(',')}&includes=Images`, accessToken)
      : etsyFetch(`/listings/batch?listing_ids=${chunk.join(',')}&includes=Images`)
  );

  for (const page of pages) {
    for (const listing of page.results) {
      const firstImage = listing.images?.[0];
      if (firstImage) {
        imagesByListingId.set(listing.listing_id, firstImage.url_570xN ?? firstImage.url_fullxfull);
      }
    }
  }

  return imagesByListingId;
}

function formatListing(listing, imagesByListingId, buyerPriceByListingId) {
  // Same resolveBuyerFacingPrice used everywhere else a buyer-facing price
  // is shown (see its own comment in lib/listingFacts.js) -- without it,
  // this showed listing.price even when Etsy reports an active sale, and
  // always in the listing's own currency rather than USD.
  const buyerPrice = buyerPriceByListingId.get(listing.listing_id);
  const resolved = resolveBuyerFacingPrice(listing, buyerPrice);

  return {
    id: listing.listing_id,
    title: listing.title,
    price: resolved.price,
    currency: resolved.currencyCode ?? '',
    quantity: listing.quantity,
    url: listing.url,
    image: imagesByListingId.get(listing.listing_id) ?? null,
    tags: listing.tags ?? [],
  };
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } });

const app = express();
// Trust the reverse proxy (Vercel) so req.protocol/req.secure/req.ip reflect
// the original client request (e.g. X-Forwarded-Proto: https) instead of the
// proxy's internal http connection. This keeps generated URLs (like og:url)
// correct in production.
app.set('trust proxy', true);

// Hardcoded to the one real production domain, deliberately -- not derived
// from SITE_URL, which is also set to http://localhost:... in local dev and
// to a random *.vercel.app preview host, neither of which should ever hit
// this redirect. www.launchnestai.com isn't set up as a domain yet (no DNS
// record points to it), so this branch is a no-op until that's done -- see
// docs/seo-indexing-plan.md's "My tasks" list -- but is correct and ready
// for when it is.
app.use((req, res, next) => {
  const host = req.hostname;
  if (host === 'www.launchnestai.com' || (host === 'launchnestai.com' && req.protocol !== 'https')) {
    return res.redirect(301, `https://launchnestai.com${req.originalUrl}`);
  }
  next();
});

app.use(express.json());
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The one landing page that also doubles as the site's homepage -- see
// docs/seo-indexing-plan.md for why the root domain, not a /p/... URL, is
// the canonical home for LaunchNestAI's own marketing content. Registered
// before express.static below so it always wins over any static file at
// '/' (there shouldn't be one -- the login/create-page tool lives at
// /create.html now -- but this ordering is what guarantees it regardless).
app.get('/', async (req, res, next) => {
  if (!supabaseAdmin) return next();

  try {
    const { data: row, error } = await supabaseAdmin
      .from('landing_pages')
      .select('content, indexable, slug, short_id, cta_listing_id')
      .eq('is_homepage', true)
      .maybeSingle();

    if (error || !row?.content) return next();

    // livePhotos: true -- the homepage is Kim's own marketing storefront,
    // not a link a seller has already shared, so it's the one place that
    // should always show whatever photos are currently on Etsy. See
    // buildLiveLandingPageProps's comment for why /p/:param below doesn't.
    const { listing, price, originalPrice, pagePlan } = await buildLiveLandingPageProps(row.content, { livePhotos: true, ctaListingId: row.cta_listing_id });

    res.set('Content-Type', 'text/html').send(renderLandingPageDocument({
      ...row.content,
      listing,
      price,
      originalPrice,
      pagePlan,
      pageUrl: `${req.protocol}://${req.get('host')}/`,
      // Always the real production root, same reasoning as /p/:param's
      // canonicalUrl -- self-referencing here, since this is the primary.
      canonicalUrl: `${SITE_URL}/`,
      indexable: row.indexable,
      isHomepage: true,
    }));
  } catch (err) {
    console.error('Homepage render failed:', err);
    next();
  }
});

app.use(express.static(path.join(__dirname, 'public')));

// Cheap in-memory cache -- a rebuild means one Supabase query across every
// user's landing_pages, not something worth doing on every single crawler
// hit. Resets on cold start, which is fine: a cold start already means
// "query fresh" is cheap relative to how rarely this route is actually hit.
let sitemapCache = { xml: null, builtAt: 0 };
const SITEMAP_CACHE_MS = 5 * 60 * 1000;

app.get('/sitemap.xml', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(503).type('text/plain').send('Sitemap is not configured on the server.');
  }
  if (sitemapCache.xml && Date.now() - sitemapCache.builtAt < SITEMAP_CACHE_MS) {
    return res.type('application/xml').send(sitemapCache.xml);
  }
  try {
    // Service-role client -- bypasses the owner-only RLS select policy the
    // same way GET /p/:param already does, needed here only to read the
    // homepage row's own updated_at for its <lastmod>. No other
    // landing_pages data belongs in the sitemap: every customer /p/ page is
    // noindex (see GET /p/:param), and a noindex URL has no business in a
    // sitemap at all.
    const { data: homepageRow, error } = await supabaseAdmin
      .from('landing_pages')
      .select('updated_at')
      .eq('is_homepage', true)
      .maybeSingle();
    if (error) throw error;

    // LaunchNestAI's own public pages, fixed by hand -- add future ones
    // here (examples, guides, FAQ, pricing) as they're actually built.
    const pages = [
      { path: '/', lastmod: homepageRow?.updated_at ?? null },
    ];
    const xml = buildSitemapXml({ siteUrl: SITE_URL, pages });
    sitemapCache = { xml, builtAt: Date.now() };
    res.type('application/xml').send(xml);
  } catch (err) {
    console.error('Sitemap generation failed:', err.message);
    res.status(502).type('text/plain').send('Sitemap temporarily unavailable.');
  }
});

// Proves domain ownership to IndexNow by serving the key itself at this
// exact path -- the route simply doesn't exist (404s, same as any
// unregistered path) when IndexNow hasn't been configured.
if (INDEXNOW_KEY) {
  app.get(`/${INDEXNOW_KEY}.txt`, (req, res) => {
    res.type('text/plain').send(INDEXNOW_KEY);
  });
}

// The anon key is safe to hand to the browser -- it's designed to be public and is
// what Supabase's client library uses for login/signup. Access to data is enforced
// by the row-level security policies on the database side, not by keeping this secret.
app.get('/api/config', (req, res) => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return res.status(503).json({ error: 'Supabase is not configured on the server.' });
  }
  res.json({ supabaseUrl: SUPABASE_URL, supabaseAnonKey: SUPABASE_ANON_KEY });
});

// landing_pages.user_id references auth.users directly (not public.profiles),
// so PostgREST can't embed a count via the usual `profiles.select('landing_pages(count)')`
// join syntax -- tally per-user counts here instead.
async function getPagesUsedByUser() {
  const { data, error } = await supabaseAdmin.from('landing_pages').select('user_id');
  if (error) throw new Error(error.message);
  const usedByUser = {};
  for (const row of data) {
    usedByUser[row.user_id] = (usedByUser[row.user_id] || 0) + 1;
  }
  return usedByUser;
}

app.get('/api/admin/profiles', requireAdmin, async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, company_name, role, status, page_allowance, etsy_shop_name, created_at')
    .order('created_at', { ascending: false });
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }

  try {
    const usedByUser = await getPagesUsedByUser();
    const profiles = data.map(p => ({ ...p, pages_used: usedByUser[p.id] || 0 }));
    res.json({ profiles });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

const ROLES = ['admin', 'user'];
const STATUSES = ['approved', 'declined', 'requested'];

app.patch('/api/admin/profiles/:id', requireAdmin, async (req, res) => {
  const { role, status, etsy_shop_name } = req.body ?? {};
  const updates = {};
  if (role !== undefined) {
    if (!ROLES.includes(role)) return res.status(400).json({ error: `role must be one of: ${ROLES.join(', ')}` });
    updates.role = role;
  }
  if (status !== undefined) {
    if (!STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of: ${STATUSES.join(', ')}` });
    updates.status = status;
  }
  if (etsy_shop_name !== undefined) {
    const trimmed = typeof etsy_shop_name === 'string' ? etsy_shop_name.trim() || null : null;
    // Resolve to Etsy's own spelling -- see canonicalizeShopName -- so a
    // manual admin fix doesn't reintroduce the same mismatch it's meant to fix.
    updates.etsy_shop_name = await canonicalizeShopName(trimmed);
  }
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'Provide role, status, and/or etsy_shop_name to update.' });
  }

  const { data, error } = await supabaseAdmin
    .from('profiles')
    .update(updates)
    .eq('id', req.params.id)
    .select('id, email, full_name, company_name, role, status, page_allowance, etsy_shop_name, created_at')
    .single();
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }

  const { count: pagesUsed, error: countError } = await supabaseAdmin
    .from('landing_pages')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', data.id);
  if (countError) {
    console.error(countError);
    return res.status(500).json({ error: countError.message });
  }

  res.json({ profile: { ...data, pages_used: pagesUsed ?? 0 } });
});

// Called when a buyer repurchases the Starter tier -- adds to (never resets)
// their page_allowance via the grant_additional_pages() Postgres function,
// which only the service-role key can execute.
app.post('/api/admin/profiles/:id/grant-pages', requireAdmin, async (req, res) => {
  const amount = Number.isInteger(req.body?.amount) ? req.body.amount : 3;
  if (amount <= 0) {
    return res.status(400).json({ error: 'amount must be a positive integer.' });
  }

  const { data: target, error: lookupError } = await supabaseAdmin
    .from('profiles')
    .select('email')
    .eq('id', req.params.id)
    .single();
  if (lookupError || !target) {
    return res.status(404).json({ error: 'No profile found for that id.' });
  }

  const { data: newAllowance, error: grantError } = await supabaseAdmin
    .rpc('grant_additional_pages', { p_email: target.email, p_amount: amount });
  if (grantError) {
    console.error(grantError);
    return res.status(500).json({ error: grantError.message });
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, company_name, role, status, page_allowance, etsy_shop_name, created_at')
    .eq('id', req.params.id)
    .single();
  if (profileError) {
    console.error(profileError);
    return res.status(500).json({ error: profileError.message });
  }

  const { count: pagesUsed, error: countError } = await supabaseAdmin
    .from('landing_pages')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', profile.id);
  if (countError) {
    console.error(countError);
    return res.status(500).json({ error: countError.message });
  }

  res.json({ profile: { ...profile, pages_used: pagesUsed ?? 0 }, page_allowance: newAllowance });
});

// Called when a buyer repurchases Pinterest pin batches -- adds to (never
// resets) their pin_batch_allowance via the grant_additional_pin_batches()
// Postgres function, which only the service-role key can execute. Mirrors
// grant-pages above.
app.post('/api/admin/profiles/:id/grant-pin-batches', requireAdmin, async (req, res) => {
  const amount = Number.isInteger(req.body?.amount) ? req.body.amount : 3;
  if (amount <= 0) {
    return res.status(400).json({ error: 'amount must be a positive integer.' });
  }

  const { data: target, error: lookupError } = await supabaseAdmin
    .from('profiles')
    .select('email')
    .eq('id', req.params.id)
    .single();
  if (lookupError || !target) {
    return res.status(404).json({ error: 'No profile found for that id.' });
  }

  const { data: newAllowance, error: grantError } = await supabaseAdmin
    .rpc('grant_additional_pin_batches', { p_email: target.email, p_amount: amount });
  if (grantError) {
    console.error(grantError);
    return res.status(500).json({ error: grantError.message });
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, company_name, role, status, pin_batch_allowance, etsy_shop_name, created_at')
    .eq('id', req.params.id)
    .single();
  if (profileError) {
    console.error(profileError);
    return res.status(500).json({ error: profileError.message });
  }

  // count(distinct batch_id), not a plain row count -- each batch inserts
  // 3 rows (one per angle) sharing one batch_id, and the allowance RLS
  // policy itself is written against distinct batch_id, not row count.
  const { data: batchRows, error: countError } = await supabaseAdmin
    .from('pinterest_pins')
    .select('batch_id')
    .eq('user_id', profile.id);
  if (countError) {
    console.error(countError);
    return res.status(500).json({ error: countError.message });
  }
  const batchesUsed = new Set((batchRows || []).map((r) => r.batch_id)).size;

  res.json({ profile: { ...profile, batches_used: batchesUsed }, pin_batch_allowance: newAllowance });
});

// On-demand only (never run for every customer on every admin page load) --
// checks live Etsy availability for one customer's landing pages, the same
// check /p/:param does for a single page, run here across all of theirs at once
// so an admin can spot a sold-out or deactivated listing without opening
// each page individually.
app.get('/api/admin/profiles/:id/pages', requireAdmin, async (req, res) => {
  const { data: rows, error } = await supabaseAdmin
    .from('landing_pages')
    .select('id, content, created_at, slug, short_id')
    .eq('user_id', req.params.id)
    .order('created_at', { ascending: false });
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }

  try {
    const pages = await mapWithConcurrency(rows, async (row) => {
      // A handful of early test pages have no content snapshot at all (see
      // the same check in my-pages.html) -- nothing to check availability
      // on, so report them as such instead of throwing on row.content.listing.
      if (!row.content) {
        return { id: row.id, path: `/p/${row.id}`, created_at: row.created_at, title: null, availability: null };
      }
      const { listing } = await refreshListingAvailability(row.content.listing, row.content.price);
      return {
        id: row.id,
        path: `/p/${buildSlugId(row.slug, row.short_id)}`,
        created_at: row.created_at,
        title: getPageTitle(row.content),
        availability: listing.availability,
      };
    });
    res.json({ pages });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

// Feeds my-pages.html's admin-only "Switch Homepage" picker -- unlike GET
// /api/shop/:shopName (customer-facing, active listings only, no auth
// needed), this shows every state ADMIN_LISTING_STATES lists, tagged so the
// UI can label each card and restrict the required-replacement dropdown to
// active ones. No :shopName param -- etsy_seller_connection is a singleton
// (one connected shop for the whole app, see getValidEtsyToken), so this
// always means Kim's own shop, never an arbitrary typed name.
app.get('/api/admin/shop-listings', requireAdmin, async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Admin features are not configured on the server.' });
  }

  try {
    const etsyToken = await getValidEtsyToken(supabaseAdmin, ETSY_API_KEY);
    if (!etsyToken) {
      return res.status(503).json({ error: 'No Etsy seller connection configured — connect Etsy from the admin panel first.' });
    }

    const listingsByState = await Promise.all(
      ADMIN_LISTING_STATES.map(state => getListingsByState(etsyToken.shopId, state, etsyToken.accessToken))
    );
    const rawListings = listingsByState.flat();
    rawListings.sort((a, b) => (b.created_timestamp ?? 0) - (a.created_timestamp ?? 0));

    const imagesByListingId = await getListingImages(rawListings.map(l => l.listing_id), etsyToken.accessToken);

    res.json({
      listings: rawListings.map(listing => ({
        id: listing.listing_id,
        title: listing.title,
        state: listing._adminState,
        image: imagesByListingId.get(listing.listing_id) ?? null,
      })),
    });
  } catch (err) {
    console.error(err);
    // The one connected Etsy account was authorized before listings_r
    // (added alongside this feature -- see /auth/etsy/connect's scope) was
    // requested -- a 401 here almost always means that, not a real outage.
    const message = /Etsy API 401/.test(err.message)
      ? 'Etsy rejected the request — reconnect Etsy from the admin panel (it needs the updated "Read your listings" permission).'
      : err.message;
    res.status(502).json({ error: message });
  }
});

// Switches the site homepage (is_homepage, migration 20261204000000) to a
// different Etsy listing -- reuses an existing landing_pages row for that
// listing if the admin already has one, otherwise creates one via the same
// pipeline POST /api/landing-pages uses (createLandingPageForListing).
// ctaListingId is only required (and only honored) when the chosen listing
// isn't active -- see lib/listingFacts.js's applyHomepageCtaOverride for how
// it's used at render time.
app.post('/api/admin/homepage', requireAdmin, async (req, res) => {
  if (!anthropic) {
    return res.status(503).json({ error: 'ANTHROPIC_API_KEY is not configured on the server.' });
  }
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Landing pages are not configured on the server.' });
  }

  const listingId = Number(req.body?.listingId);
  if (!listingId) {
    return res.status(400).json({ error: 'Missing listingId.' });
  }
  const ctaListingIdRaw = req.body?.ctaListingId;
  const requestedCtaListingId = ctaListingIdRaw ? Number(ctaListingIdRaw) : null;

  // etsyFetchAuthed, not the plain public etsyFetch -- a draft listing in
  // particular isn't guaranteed visible without the listings_r-scoped token
  // (same reasoning as GET /api/admin/shop-listings), and this route needs
  // to work for any state the picker showed, draft included.
  const etsyToken = await getValidEtsyToken(supabaseAdmin, ETSY_API_KEY);
  if (!etsyToken) {
    return res.status(503).json({ error: 'No Etsy seller connection configured — connect Etsy from the admin panel first.' });
  }

  let listing;
  try {
    listing = await etsyFetchAuthed(`/listings/${listingId}?includes=Images,Shop`, etsyToken.accessToken);
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: err.message });
  }

  // cta_listing_id only ever matters once this listing is confirmed
  // inactive -- re-verified here rather than trusting whatever state the
  // admin's picker last showed, same reasoning as the live check this
  // triggers again on every homepage view.
  let ctaListingId = null;
  if (listing.state !== 'active') {
    if (!requestedCtaListingId) {
      return res.status(400).json({ error: "That listing isn't active — choose a replacement from your active listings." });
    }
    let ctaListing;
    try {
      ctaListing = await etsyFetchAuthed(`/listings/${requestedCtaListingId}`, etsyToken.accessToken);
    } catch (err) {
      console.error(err);
      return res.status(502).json({ error: `Couldn't check the replacement listing: ${err.message}` });
    }
    if (ctaListing.state !== 'active') {
      return res.status(400).json({ error: 'The replacement listing must be active.' });
    }
    ctaListingId = requestedCtaListingId;
  }

  try {
    // Not .maybeSingle() -- a listing the admin has regenerated a page for
    // before has MORE than one row here on purpose (canonicalizeOlderPages,
    // lib/duplicateListings.js, keeps every older page viewable rather than
    // deleting it), which made .maybeSingle() throw "multiple rows
    // returned" the first time this route was tested for real. Among
    // duplicates, that same file's own convention is what decides which one
    // is "primary": the row with canonical_url still null (every other
    // duplicate gets canonical_url pointed at it) -- falling back to the
    // newest only if that's somehow missing.
    const { data: existingPages, error: existingPageError } = await supabaseAdmin
      .from('landing_pages')
      .select('id, canonical_url, created_at')
      .eq('user_id', req.adminUser.id)
      .eq('listing_id', listingId);
    if (existingPageError) throw existingPageError;

    const existingPage = existingPages?.length
      ? (existingPages.find(p => !p.canonical_url) ?? existingPages.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0])
      : null;

    const pageId = existingPage
      ? existingPage.id
      : (await createLandingPageForListing({ userId: req.adminUser.id, listing, authHeader: req.headers.authorization })).id;

    // set_homepage (migration 20261221135414) does its own auth.uid()-based
    // admin + page-ownership checks, so it has to be called as the admin's
    // own session, not the service-role client -- under the service role
    // auth.uid() is null and the function would reject every call.
    const supabaseAsAdmin = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
      global: { headers: { Authorization: req.headers.authorization } },
    });
    const { error: rpcError } = await supabaseAsAdmin.rpc('set_homepage', {
      p_page_id: pageId,
      p_cta_listing_id: ctaListingId,
    });
    if (rpcError) throw rpcError;

    res.json({ ok: true, pageId });
  } catch (err) {
    console.error(err);
    if (err instanceof Anthropic.AuthenticationError) {
      return res.status(502).json({ error: 'Invalid Anthropic API key.' });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(502).json({ error: 'Rate limited by Anthropic API — try again shortly.' });
    }
    res.status(500).json({ error: err.message });
  }
});

// Admin-only toggle for the is_example setting (migration 20261228000000) --
// see lib/examplePage.js and GET /p/:param for how it's used at render time.
// Updates via the service-role client directly, not the caller's own
// session: guard_is_example_field (same migration) explicitly lets a
// null-auth.uid() call (the service role) through unconditionally, treating
// requireAdmin below as the real gate -- unlike set_homepage, there's no
// "only one" row constraint here that needs the caller's own identity.
app.patch('/api/admin/landing-pages/:id/example', requireAdmin, async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Admin features are not configured on the server.' });
  }
  const { isExample } = req.body ?? {};
  if (typeof isExample !== 'boolean') {
    return res.status(400).json({ error: 'Missing or invalid isExample (must be true or false).' });
  }

  const { data, error } = await supabaseAdmin
    .from('landing_pages')
    .update({ is_example: isExample })
    .eq('id', req.params.id)
    .select('id, is_example')
    .maybeSingle();
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  if (!data) {
    return res.status(404).json({ error: 'Landing page not found.' });
  }

  res.json({ ok: true, isExample: data.is_example });
});

app.post('/api/admin/mto/sync-now', requireAdmin, async (req, res) => {
  try {
    const result = await runMtoSync('manual');
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/admin/mto/orders', requireAdmin, async (req, res) => {
  let query = supabaseAdmin
    .from('mto_orders')
    .select('id, receipt_id, transaction_id, buyer_display_name, payment_state, fulfillment_status, needs_attention, attention_reason, receipt_created_at, last_synced_at')
    .order('receipt_created_at', { ascending: false });
  if (req.query.needsAttention === 'true') {
    query = query.eq('needs_attention', true);
  }
  const { data, error } = await query;
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  res.json({ orders: data });
});

app.get('/api/admin/mto/orders/:id', requireAdmin, async (req, res) => {
  const { data: order, error } = await supabaseAdmin.from('mto_orders').select('*').eq('id', req.params.id).maybeSingle();
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  if (!order) return res.status(404).json({ error: 'Order not found.' });

  const { data: answers, error: answersError } = await supabaseAdmin
    .from('mto_personalization_answers')
    .select('question_id, formatted_name, formatted_value, mapped_field, mapping_version')
    .eq('order_id', order.id);
  if (answersError) {
    console.error(answersError);
    return res.status(500).json({ error: answersError.message });
  }

  const { data: assets, error: assetsError } = await supabaseAdmin
    .from('mto_assets')
    .select('id, source_url, storage_key, content_type, byte_size, status, failure_reason')
    .eq('order_id', order.id);
  if (assetsError) {
    console.error(assetsError);
    return res.status(500).json({ error: assetsError.message });
  }

  // Short-lived signed URLs -- the bucket is private, and these are the
  // only way the admin UI can display a thumbnail.
  const assetsWithUrls = await Promise.all(
    assets.map(async (asset) => {
      if (!asset.storage_key) return asset;
      const { data: signed } = await supabaseAdmin.storage.from('mto-assets').createSignedUrl(asset.storage_key, 300);
      return { ...asset, signedUrl: signed?.signedUrl ?? null };
    }),
  );

  res.json({ order, answers, assets: assetsWithUrls });
});

app.get('/api/admin/mto/settings', requireAdmin, async (req, res) => {
  const { data, error } = await supabaseAdmin.from('mto_settings').select('enabled, cutover_at').eq('id', 1).single();
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  res.json({ enabled: data.enabled, cutoverAt: data.cutover_at });
});

// Surfaces the cron-triggered runs too -- without this, a broken cron secret
// or an expired Etsy token just looks like an empty orders table.
app.get('/api/admin/mto/sync-runs', requireAdmin, async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('mto_sync_runs')
    .select('started_at, finished_at, trigger, receipts_seen, orders_created, orders_updated, error')
    .order('started_at', { ascending: false })
    .limit(10);
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  res.json({ runs: data });
});

app.post('/api/admin/mto/settings', requireAdmin, async (req, res) => {
  const { enabled, cutoverAt } = req.body ?? {};
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ error: '"enabled" must be a boolean.' });
  }
  if (cutoverAt !== null && Number.isNaN(Date.parse(cutoverAt))) {
    return res.status(400).json({ error: '"cutoverAt" must be a valid date/time or null.' });
  }
  // Enabled with no cutover would leave the guard in verifyPurchase.js
  // silently inert (it short-circuits on a falsy cutoverAt) while this
  // screen shows "Enabled" -- exactly the mis-grant this stage prevents.
  if (enabled && !cutoverAt) {
    return res.status(400).json({ error: 'Set a cutover time before enabling made-to-order intake.' });
  }
  const { error } = await supabaseAdmin
    .from('mto_settings')
    .update({ enabled, cutover_at: cutoverAt, updated_at: new Date().toISOString() })
    .eq('id', 1);
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  res.json({ enabled, cutoverAt });
});

// Vercel Cron always sends GET, and (with CRON_SECRET set as a project env
// var) automatically attaches `Authorization: Bearer <CRON_SECRET>` -- see
// https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs.
app.get('/api/cron/mto-sync', async (req, res) => {
  if (!CRON_SECRET || req.headers.authorization !== `Bearer ${CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  try {
    const result = await runMtoSync('cron');
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/pinterest/boards', requireApproved, async (req, res) => {
  if (!PINTEREST_ACCESS_TOKEN) {
    return res.status(503).json({ error: 'PINTEREST_ACCESS_TOKEN is not configured on the server.' });
  }
  try {
    const data = await pinterestFetch('/boards?page_size=100');
    res.json({ boards: (data.items || []).map(b => ({ id: b.id, name: b.name })) });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/pinterest/pin', requireApproved, async (req, res) => {
  if (!PINTEREST_ACCESS_TOKEN) {
    return res.status(503).json({ error: 'PINTEREST_ACCESS_TOKEN is not configured on the server.' });
  }

  const { boardId, imageUrl, link, title, description } = req.body ?? {};
  if (!boardId || !imageUrl || !title) {
    return res.status(400).json({ error: 'Missing boardId, imageUrl, or title.' });
  }

  try {
    const pin = await pinterestFetch('/pins', {
      method: 'POST',
      body: JSON.stringify({
        board_id: boardId,
        title,
        description,
        link,
        media_source: { source_type: 'image_url', url: imageUrl },
      }),
    });
    res.json({ id: pin.id, url: `https://www.pinterest.com/pin/${pin.id}/` });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/facebook/post', requireApproved, async (req, res) => {
  if (!FACEBOOK_PAGE_ACCESS_TOKEN || !FACEBOOK_PAGE_ID) {
    return res.status(503).json({ error: 'Facebook is not configured on the server.' });
  }
  const { message, link } = req.body ?? {};
  if (!message) return res.status(400).json({ error: 'Missing message.' });

  try {
    const post = await metaFetch(`/${FACEBOOK_PAGE_ID}/feed`, {
      message,
      link,
      access_token: FACEBOOK_PAGE_ACCESS_TOKEN,
    });
    res.json({ id: post.id, url: `https://www.facebook.com/${post.id}` });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/instagram/post', requireApproved, async (req, res) => {
  if (!FACEBOOK_PAGE_ACCESS_TOKEN || !INSTAGRAM_BUSINESS_ACCOUNT_ID) {
    return res.status(503).json({ error: 'Instagram is not configured on the server.' });
  }
  const { imageUrl, caption } = req.body ?? {};
  if (!imageUrl) return res.status(400).json({ error: 'Missing imageUrl.' });

  try {
    const media = await metaFetch(`/${INSTAGRAM_BUSINESS_ACCOUNT_ID}/media`, {
      image_url: imageUrl,
      caption,
      access_token: FACEBOOK_PAGE_ACCESS_TOKEN,
    });
    const published = await metaFetch(`/${INSTAGRAM_BUSINESS_ACCOUNT_ID}/media_publish`, {
      creation_id: media.id,
      access_token: FACEBOOK_PAGE_ACCESS_TOKEN,
    });
    res.json({ id: published.id, url: `https://www.instagram.com/p/${published.id}/` });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.get('/auth/tiktok', (req, res) => {
  if (!TIKTOK_CLIENT_KEY) {
    return res.status(503).send('TIKTOK_CLIENT_KEY is not configured on the server.');
  }
  const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
  url.searchParams.set('client_key', TIKTOK_CLIENT_KEY);
  url.searchParams.set('scope', 'user.info.basic,video.publish');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', TIKTOK_REDIRECT_URI);
  url.searchParams.set('state', 'etsy-shop-viewer');
  res.redirect(url.toString());
});

app.get('/auth/tiktok/callback', async (req, res) => {
  const { code, error, error_description } = req.query;
  if (error) return res.status(400).send(`TikTok auth failed: ${error_description || error}`);

  try {
    const tokenRes = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: TIKTOK_CLIENT_KEY,
        client_secret: TIKTOK_CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
        redirect_uri: TIKTOK_REDIRECT_URI,
      }),
    });
    const token = await tokenRes.json();
    if (!tokenRes.ok || token.error) {
      throw new Error(token.error_description || token.error || `TikTok token exchange ${tokenRes.status}`);
    }

    writeTikTokToken({ ...token, obtained_at: Date.now() });
    res.redirect('/?tiktok=connected');
  } catch (err) {
    console.error(err);
    res.status(502).send(`Failed to connect TikTok: ${err.message}`);
  }
});

app.get('/api/etsy/connect-ticket', requireAdmin, (req, res) => {
  res.json({ ticket: createConnectTicket(ETSY_SHARED_SECRET) });
});

app.get('/auth/etsy/connect', (req, res) => {
  if (!supabaseAdmin) {
    return res.status(503).send('Admin features are not configured on the server.');
  }
  if (!ETSY_SELLER_SHOP_NAME) {
    return res.status(503).send('ETSY_SELLER_SHOP_NAME is not configured on the server.');
  }
  if (!verifyConnectTicket(req.query.ticket, ETSY_SHARED_SECRET)) {
    return res.status(403).send('This connect link is invalid or has expired. Go back to the admin panel and click Connect Etsy again.');
  }

  const { codeVerifier, codeChallenge } = createPkcePair();
  const state = signPayload({ codeVerifier, nonce: crypto.randomBytes(8).toString('hex') }, ETSY_SHARED_SECRET);

  const url = new URL('https://www.etsy.com/oauth/connect');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', ETSY_API_KEY);
  url.searchParams.set('redirect_uri', ETSY_OAUTH_REDIRECT_URI);
  // listings_r added alongside the original transactions_r (made-to-order
  // receipt sync) so GET /api/admin/shop-listings can read non-active
  // listings too -- the public etsyFetch() every other listing read uses has
  // no auth at all and only ever sees active listings (findAllListingsByShop
  // without includes=... requires this scope for inactive/draft/expired/
  // sold_out). Widening this is additive -- an admin who already connected
  // under the old scope just needs to reconnect once via the admin panel.
  url.searchParams.set('scope', 'transactions_r listings_r');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  res.redirect(url.toString());
});

app.get('/auth/etsy/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query;
  if (error) return res.status(400).send(`Etsy auth failed: ${error_description || error}`);

  const statePayload = verifySignedPayload(state, ETSY_SHARED_SECRET);
  if (!statePayload || typeof statePayload.codeVerifier !== 'string') {
    return res.status(400).send('Etsy auth failed: state mismatch. Try connecting again from the admin panel.');
  }

  try {
    const token = await exchangeCodeForToken({
      code,
      codeVerifier: statePayload.codeVerifier,
      clientId: ETSY_API_KEY,
      redirectUri: ETSY_OAUTH_REDIRECT_URI,
    });

    const shop = await findShopByName(ETSY_SELLER_SHOP_NAME);
    if (!shop) {
      throw new Error(`No Etsy shop found named "${ETSY_SELLER_SHOP_NAME}" — check the ETSY_SELLER_SHOP_NAME env var.`);
    }

    const expiresAt = new Date(Date.now() + token.expires_in * 1000).toISOString();
    const { error: upsertError } = await supabaseAdmin
      .from('etsy_seller_connection')
      .upsert({
        id: 1,
        shop_id: shop.shop_id,
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      });
    if (upsertError) throw new Error(upsertError.message);

    res.redirect('/admin.html?etsy=connected');
  } catch (err) {
    console.error(err);
    res.status(502).send(`Failed to connect Etsy: ${err.message}`);
  }
});

app.get('/api/etsy/status', requireAdmin, async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('etsy_seller_connection')
    .select('shop_id, connected_at, expires_at')
    .eq('id', 1)
    .maybeSingle();
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  res.json({
    connected: !!data,
    shopId: data?.shop_id ?? null,
    connectedAt: data?.connected_at ?? null,
    expiresAt: data?.expires_at ?? null,
  });
});

app.post('/api/verify-purchase', requireAuth, async (req, res) => {
  const receiptId = String(req.body?.receiptId ?? '').trim();
  if (!/^\d+$/.test(receiptId)) {
    return res.status(400).json({ error: 'Enter a valid Etsy order number.' });
  }

  if (req.profile.role === 'admin') {
    return res.json({ approved: true });
  }

  if (req.profile.status === 'declined') {
    return res.status(403).json({ error: "This account can't be activated automatically — contact support." });
  }

  const configuredProductListings = PRODUCT_LISTINGS.filter(p => p.listingId);
  if (configuredProductListings.length === 0) {
    return res.status(503).json({ error: 'Purchase verification is temporarily unavailable — contact support.' });
  }

  // An already-approved account submitting an order number is buying more
  // of whichever product the order was for, not activating for the first
  // time -- verified the same way, but grants more allowance instead of
  // flipping status, and never re-approves. One status/shop name is shared
  // across both products -- whichever is purchased first approves the
  // account; a standalone Pinterest Pins purchase approves it just as well
  // as a landing-page one.
  const isRepurchase = req.profile.status === 'approved';

  try {
    const { data: existingClaim, error: claimError } = await supabaseAdmin
      .from('claimed_etsy_receipts')
      .select('user_id')
      .eq('receipt_id', receiptId)
      .maybeSingle();
    if (claimError) throw new Error(claimError.message);

    if (existingClaim?.user_id === req.user.id) {
      // Already claimed by this same account (e.g. a retried submission
      // after a network hiccup, or a customer resubmitting an old order
      // number by mistake) -- nothing new to verify or grant. Flagged
      // separately from a fresh approval so the client doesn't claim pages
      // were added when none were.
      return res.json({ approved: true, alreadyClaimed: true });
    }

    let receipt = null;
    if (!existingClaim) {
      const etsyToken = await getValidEtsyToken(supabaseAdmin, ETSY_API_KEY);
      if (!etsyToken) {
        return res.status(503).json({ error: 'Purchase verification is temporarily unavailable — contact support.' });
      }

      const receiptRes = await fetch(`${ETSY_BASE}/shops/${etsyToken.shopId}/receipts/${receiptId}`, {
        headers: { 'x-api-key': API_KEY_HEADER, Authorization: `Bearer ${etsyToken.accessToken}` },
      });
      if (receiptRes.status !== 404) {
        if (!receiptRes.ok) {
          throw new Error(`Etsy API ${receiptRes.status}: ${await receiptRes.text()}`);
        }
        receipt = await receiptRes.json();
      }
    }

    // Figures out which product this receipt actually paid for before
    // evaluating it -- a receipt that paid for neither configured listing
    // falls back to the first one here purely so evaluateReceipt's
    // hasListing check still reports the correct "doesn't match a
    // LaunchNestAI purchase" error; it can't accidentally match a wrong
    // product this way, since matchProductListing already found no match
    // among the same listing IDs.
    const matched = !existingClaim ? matchProductListing(receipt, configuredProductListings) : null;
    const fallbackListingId = matched?.listingId ?? configuredProductListings[0].listingId;

    const mtoSettings = mtoStore ? await getMtoSettings() : { enabled: false, cutoverAt: null };
    const result = evaluateReceipt({
      receipt,
      listingId: fallbackListingId,
      claimedByOtherUser: !!existingClaim,
      shopNameQuestionId: ETSY_SHOP_NAME_QUESTION_ID,
      // Made-to-order is a landing-page-specific workflow -- never applies
      // to a Pinterest Pins purchase even if MTO happens to be enabled.
      madeToOrderEnabled: mtoSettings.enabled && matched?.product === 'landing_page',
      cutoverAt: mtoSettings.cutoverAt,
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.message });
    }

    // Prefer resolving the buyer's shop directly from their Etsy user ID --
    // exact and can't be mistyped, unlike the "Your Etsy Shop Name"
    // personalization answer. Only buyers who don't have an Etsy shop yet
    // (getShopByOwnerUserId returns null) fall back to that typed answer,
    // still canonicalized against Etsy's own spelling for the same reason.
    const ownedShop = await getShopByOwnerUserId(result.buyerUserId);
    const canonicalShopName = ownedShop?.shop_name || await canonicalizeShopName(result.shopName);

    // A matched product is guaranteed here: result.ok can only be true if
    // evaluateReceipt's hasListing check passed using fallbackListingId, and
    // that's only possible when matched already found the same listing.
    const grantAmount = matched.product === 'landing_page'
      // Unchanged from before this route supported a second product: a first
      // landing-page purchase grants 0 because profiles.page_allowance
      // already defaults to 3; only a repurchase tops it up.
      ? (isRepurchase ? matched.repurchaseGrant : 0)
      // pinterest_pins' allowance defaults to 0 (it's a separate purchase,
      // not a landing-page bonus -- design doc §16 item 9), so every
      // verified purchase grants batches, first or repeat alike.
      : matched.repurchaseGrant;

    // Claims the receipt, updates the profile, and grants the right
    // product's allowance all in one atomic call -- record_verified_purchase
    // does all three writes in a single transaction, so a failure partway
    // through can't leave the receipt claimed with nothing granted (the
    // earlier, multi-step version of this could -- see
    // 20260925000000_atomic_purchase_recording.sql).
    const { error: recordError } = await supabaseAdmin.rpc('record_verified_purchase', {
      p_user_id: req.user.id,
      p_receipt_id: receiptId,
      p_approve: !isRepurchase,
      p_grant_amount: grantAmount,
      p_product: matched.product,
      // Falls back to the existing manual admin field when the buyer's
      // answer to the "Your Etsy Shop Name" personalization question is
      // missing (e.g. an older order placed before that question existed).
      p_shop_name: canonicalShopName ?? null,
      // Lets a future repurchase be auto-detected instead of asking the
      // buyer to retype another order number -- see /api/check-new-purchase.
      p_buyer_user_id: result.buyerUserId ?? null,
    });
    if (recordError) {
      if (recordError.code === '23505') {
        return res.status(409).json({ error: 'This order number has already been used to activate another account.' });
      }
      throw new Error(recordError.message);
    }

    res.json({ approved: true, product: matched.product });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'Something went wrong checking your order — try again in a moment.' });
  }
});

// Lets an already-approved customer get more allowance (pages or pin
// batches, whichever they bought) without retyping an order number: looks at
// recent receipts on the seller's own Etsy shop and matches one against the
// buyer's Etsy account ID captured on their last purchase (see
// etsy_buyer_user_id) -- exact and can't be mistyped, unlike the shop-name
// personalization answer. Called when the My Landing Pages tab regains focus
// after the customer clicks through to buy again on Etsy.
app.post('/api/check-new-purchase', requireApproved, async (req, res) => {
  if (req.profile.role === 'admin') {
    return res.json({ found: false });
  }
  if (!req.profile.etsy_buyer_user_id) {
    // Approved before this feature existed, or via a manual admin override --
    // nothing on file to match a new receipt against.
    return res.json({ found: false });
  }
  const configuredProductListings = PRODUCT_LISTINGS.filter(p => p.listingId);
  if (configuredProductListings.length === 0) {
    return res.status(503).json({ error: 'Purchase verification is temporarily unavailable — contact support.' });
  }

  try {
    const etsyToken = await getValidEtsyToken(supabaseAdmin, ETSY_API_KEY);
    if (!etsyToken) {
      return res.status(503).json({ error: 'Purchase verification is temporarily unavailable — contact support.' });
    }

    // Only look at receipts created since their last verified purchase --
    // anything earlier is either already claimed or predates this account,
    // and keeps the request small instead of paging through shop history.
    const minCreated = req.profile.purchase_verified_at
      ? Math.floor(new Date(req.profile.purchase_verified_at).getTime() / 1000)
      : 0;

    const receiptsRes = await fetch(
      `${ETSY_BASE}/shops/${etsyToken.shopId}/receipts?was_paid=true&min_created=${minCreated}&sort_on=created&sort_order=desc&limit=50`,
      { headers: { 'x-api-key': API_KEY_HEADER, Authorization: `Bearer ${etsyToken.accessToken}` } }
    );
    if (!receiptsRes.ok) {
      throw new Error(`Etsy API ${receiptsRes.status}: ${await receiptsRes.text()}`);
    }
    const { results: receipts = [] } = await receiptsRes.json();

    // Filter to either known product first, then match the buyer -- a
    // customer may have other, unrelated Etsy purchases in this same window.
    const candidate = receipts
      .filter(r => matchProductListing(r, configuredProductListings))
      .find(r => String(r.buyer_user_id) === String(req.profile.etsy_buyer_user_id));

    if (!candidate) {
      return res.json({ found: false });
    }

    // Guaranteed non-null: the filter above already confirmed a match.
    const matched = matchProductListing(candidate, configuredProductListings);

    const mtoSettings = mtoStore ? await getMtoSettings() : { enabled: false, cutoverAt: null };
    const result = evaluateReceipt({
      receipt: candidate,
      listingId: matched.listingId,
      claimedByOtherUser: false,
      // Made-to-order is landing-page-specific -- never applies to pins.
      madeToOrderEnabled: mtoSettings.enabled && matched.product === 'landing_page',
      cutoverAt: mtoSettings.cutoverAt,
    });
    if (!result.ok) {
      // Not paid, canceled, refunded, etc. -- nothing to grant yet.
      return res.json({ found: false });
    }

    const receiptId = String(candidate.receipt_id);

    const { data: existingClaim } = await supabaseAdmin
      .from('claimed_etsy_receipts')
      .select('user_id')
      .eq('receipt_id', receiptId)
      .maybeSingle();
    if (existingClaim) {
      return res.json({ found: false });
    }

    // See the matching call in /api/verify-purchase -- one atomic write
    // instead of separate claim/update/grant steps, so a failure partway
    // through can't leave the receipt claimed with no pages granted.
    const { error: recordError } = await supabaseAdmin.rpc('record_verified_purchase', {
      p_user_id: req.user.id,
      p_receipt_id: receiptId,
      p_approve: false,
      p_grant_amount: matched.repurchaseGrant,
      p_product: matched.product,
    });
    if (recordError) {
      // Race with a manual submission of the same receipt, or a duplicate
      // check firing twice -- either way, nothing new to grant here.
      if (recordError.code === '23505') {
        return res.json({ found: false });
      }
      throw new Error(recordError.message);
    }

    res.json({ found: true, product: matched.product });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'Something went wrong checking for a new purchase.' });
  }
});

app.get('/api/tiktok/status', requireApproved, (req, res) => {
  res.json({ connected: !!readTikTokToken() });
});

app.post('/api/tiktok/post', requireApproved, upload.single('video'), async (req, res) => {
  if (!TIKTOK_CLIENT_KEY) {
    return res.status(503).json({ error: 'TikTok is not configured on the server.' });
  }
  if (!req.file) {
    return res.status(400).json({ error: 'Missing video file.' });
  }
  const { title } = req.body;

  try {
    const init = await tiktokFetch('/v2/post/publish/video/init/', {
      method: 'POST',
      body: JSON.stringify({
        post_info: {
          title: title || '',
          privacy_level: 'SELF_ONLY', // required for unaudited apps — visible only to the connected account
          disable_duet: false,
          disable_comment: false,
          disable_stitch: false,
        },
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: req.file.size,
          chunk_size: req.file.size,
          total_chunk_count: 1,
        },
      }),
    });

    const { publish_id, upload_url } = init.data;
    const uploadRes = await fetch(upload_url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(req.file.size),
        'Content-Range': `bytes 0-${req.file.size - 1}/${req.file.size}`,
      },
      body: req.file.buffer,
    });
    if (!uploadRes.ok) {
      throw new Error(`TikTok video upload failed (${uploadRes.status})`);
    }

    res.json({
      publishId: publish_id,
      note: 'Submitted. Unaudited apps publish as private (visible only to the connected TikTok account) — check the TikTok app inbox to confirm.',
    });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

// The AI-generation + insert pipeline behind POST /api/landing-pages --
// pulled out so POST /api/admin/homepage (switching the site homepage to a
// listing the admin has no existing page for yet) can run the exact same
// pipeline instead of a second, drifting copy. `listing` is passed in
// already-fetched (with includes=Images,Shop) because each of this
// function's two callers has its own reason to have fetched it first
// (assertShopAllowed below needs it before this runs at all; the admin
// route needs it to check listing.state before deciding whether a
// ctaListingId is required). Throws on failure -- callers decide the HTTP
// status, since the two routes map errors slightly differently (502 vs 500).
async function createLandingPageForListing({ userId, listing, authHeader }) {
  // Each of these starts its fetch immediately (a called async function
  // runs up to its first await before returning the pending Promise), so
  // kicking them off here -- before assembleLandingPage below, which
  // itself immediately starts the slow AI call -- is what makes all of
  // this run concurrently rather than the AI call waiting on Etsy or vice
  // versa. assembleLandingPage awaits them together internally.
  const priceInfoPromise = getBuyerPrice(listing.listing_id).then(buyerPrice => {
    // This stored price is just the fallback used if a later live view's
    // Etsy call fails (see refreshListingAvailability, which always runs
    // on an actual page view) -- still worth getting right at creation
    // time so that fallback reflects an active sale (and USD, not the
    // shop's own currency) too, not just the regular price.
    const { price, originalPrice, saleEndsAt, currencyCode } = resolveBuyerFacingPrice(listing, buyerPrice);
    return { price, originalPrice, saleEndsAt, currencyCode };
  });

  // Shipping/returns/variation facts -- each independently best-effort,
  // see the comment on getShippingProfile/getReturnPolicy/getListingInventory.
  const shopId = listing.shop?.shop_id;
  const shippingProfilePromise = getShippingProfile(shopId, listing.shipping_profile_id);
  const returnPolicyPromise = getReturnPolicy(shopId, listing.return_policy_id);
  const inventoryPromise = listing.has_variations ? getListingInventory(listing.listing_id) : Promise.resolve(null);

  const { pagePlan, facts, price, originalPrice } = await assembleLandingPage({
    anthropic,
    listing,
    shippingProfile: shippingProfilePromise,
    returnPolicy: returnPolicyPromise,
    inventory: inventoryPromise,
    priceInfo: priceInfoPromise,
    platforms: SOCIAL_PLATFORMS,
    ...(SELLER_TIMEZONE ? { timezone: SELLER_TIMEZONE } : {}),
  });

  // Best-effort: theme the page with a color pulled from the listing's own
  // photo -- a seller with several listings in different colorways/product
  // lines gets a page themed to THAT product, not every page looking the
  // same because they share one shop icon (confirmed live: two pages for
  // different listings under the same shop came out with identical colors
  // until this was listing-photo-first). Shop icon/banner is only a
  // fallback for the rare case a listing has literally no photos at all.
  // Never blocks page creation on failure -- a bad or missing image just
  // keeps the default theme.
  let colors = null;
  const brandImageUrl = listing.images?.[0]?.url_fullxfull || listing.shop?.icon_url_fullxfull || listing.shop?.image_url_760x100;
  if (brandImageUrl) {
    try {
      colors = await extractAccentColor(brandImageUrl);
    } catch (err) {
      console.error('Brand color extraction failed, using default theme:', err.message);
    }
  }

  const content = { schemaVersion: 2, listing, price, colors, pagePlan, facts };

  // Insert as the caller, not the service role: the "Users can insert landing
  // pages within their allowance" RLS policy is the real paywall enforcement
  // point, and service-role inserts bypass RLS entirely -- which would let
  // concurrent requests that all passed the pre-check above each mint a page.
  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });

  // The slug is cosmetic/SEO-only -- every lookup goes by short_id, so a
  // slug collision between two different listings (or one stripped down
  // to '' by buildSlug, e.g. a title that was only the word "Etsy") is
  // harmless. short_id is the real identity and must be unique, so retry
  // a handful of times on the rare collision (23505) rather than failing
  // page creation over it.
  const slug = buildSlug(listing.title);
  let row, insertError;
  for (let attempt = 0; attempt < 5 && !row; attempt++) {
    const shortId = generateShortId();
    const result = await supabaseAsUser
      .from('landing_pages')
      .insert({ user_id: userId, listing_id: listing.listing_id, content, slug, short_id: shortId })
      .select('id, slug, short_id')
      .single();
    if (!result.error) { row = result.data; break; }
    insertError = result.error;
    if (result.error.code !== '23505') break;
  }
  if (!row) {
    throw insertError;
  }

  // Best-effort: if this seller already has another page for the same
  // Etsy listing (most often a refreshed/regenerated page), the new one
  // becomes "primary" and every older page for that listing_id gets
  // canonicalized to it -- see lib/duplicateListings.js. Never blocks
  // page creation; a failure here just means the dupe cleanup is missed
  // for this one page, not that creation fails.
  try {
    await canonicalizeOlderPages({
      supabaseAdmin, listingId: listing.listing_id, primaryPageId: row.id,
      primarySlug: row.slug, primaryShortId: row.short_id, siteUrl: SITE_URL,
    });
  } catch (err) {
    console.error('canonicalizeOlderPages failed:', err.message);
  }

  // Best-effort -- see lib/indexNow.js's own comment on why this is
  // awaited with a short timeout rather than truly backgrounded (this is
  // a serverless function, not a long-lived process). Never blocks a
  // failed/slow IndexNow call from completing page creation; errors are
  // only logged.
  await notifyIndexNow({ key: INDEXNOW_KEY, host: new URL(SITE_URL).host, urls: [buildPageUrl(SITE_URL, { slug: row.slug, shortId: row.short_id })] });

  return row;
}

app.post('/api/landing-pages', requireApproved, async (req, res) => {
  if (!anthropic) {
    return res.status(503).json({ error: 'ANTHROPIC_API_KEY is not configured on the server.' });
  }
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Landing pages are not configured on the server.' });
  }

  const { listingId } = req.body ?? {};
  if (!listingId) {
    return res.status(400).json({ error: 'Missing listingId.' });
  }

  // Safe under the service-role client even though create_landing_page_allowed
  // guards with `if p_user_id <> auth.uid() then raise`: with no JWT, auth.uid()
  // is NULL, `p_user_id <> NULL` is NULL, and PL/pgSQL's IF treats NULL as false,
  // so the guard never fires and the explicitly-passed id is used. That id is
  // req.user.id, already authenticated by requireApproved above (never client-
  // supplied) -- but tightening that guard (e.g. to `is distinct from`) would
  // silently start rejecting every call here.
  const { data: allowance, error: allowanceError } = await supabaseAdmin
    .rpc('create_landing_page_allowed', { p_user_id: req.user.id });
  if (allowanceError) {
    console.error(allowanceError);
    return res.status(500).json({ error: allowanceError.message });
  }
  if (!allowance?.[0]?.allowed) {
    return res.status(403).json({ error: "You've reached your page limit — purchase again to unlock 3 more pages." });
  }

  let listing;
  try {
    listing = await etsyFetch(`/listings/${listingId}?includes=Images,Shop`);
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: err.message });
  }
  if (!assertShopAllowed(req, res, listing.shop?.shop_name || '')) return;

  try {
    const row = await createLandingPageForListing({ userId: req.user.id, listing, authHeader: req.headers.authorization });

    // ?owner=1 unlocks the Back-to-My-Pages link -- see /p/:param and
    // lib/landingPageTemplate.js's renderShareBar. My Landing Pages' "View
    // page" link carries the same marker (my-pages.html), but its Copy link
    // button and share URLs deliberately don't -- only a link meant for the
    // seller's own tab should ever carry it.
    res.json({ id: row.id, url: `/p/${buildSlugId(row.slug, row.short_id)}?owner=1` });
  } catch (err) {
    console.error(err);
    if (err instanceof Anthropic.AuthenticationError) {
      return res.status(502).json({ error: 'Invalid Anthropic API key.' });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(502).json({ error: 'Rate limited by Anthropic API — try again shortly.' });
    }
    res.status(502).json({ error: err.message });
  }
});

// Lets Kim re-run the AI copywriter for the homepage specifically, against
// whatever photos are on its Etsy listing right now -- the fix for the
// mismatch buildLiveLandingPageProps's livePhotos option can't solve on its
// own: swapping a photo changes the picture, not the words written about
// it. Deliberately restricted to the one row flagged is_homepage -- a
// seller's own page must stay the frozen snapshot it was at creation time,
// words and photos both, so this never touches one. Otherwise this is just
// POST /api/landing-pages' same generation pipeline, pointed at the
// homepage's existing listing instead of a new one, with the result saved
// back into that same row rather than inserting a new one.
app.post('/api/landing-pages/:id/regenerate-photos', requireApproved, async (req, res) => {
  if (!anthropic) {
    return res.status(503).json({ error: 'ANTHROPIC_API_KEY is not configured on the server.' });
  }
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Landing pages are not configured on the server.' });
  }

  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  const { data: row, error: fetchError } = await supabaseAsUser
    .from('landing_pages')
    .select('content, is_homepage')
    .eq('id', req.params.id)
    .maybeSingle();
  if (fetchError) {
    console.error(fetchError);
    return res.status(500).json({ error: fetchError.message });
  }
  if (!row) {
    return res.status(404).json({ error: 'Landing page not found.' });
  }
  if (!row.is_homepage) {
    return res.status(403).json({ error: 'Regenerating wording is only available for the homepage.' });
  }
  const existingListingId = row.content?.listing?.listing_id;
  if (!existingListingId) {
    return res.status(422).json({ error: 'This page has no listing to regenerate from.' });
  }

  let listing;
  try {
    listing = await etsyFetch(`/listings/${existingListingId}?includes=Images,Shop`);
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: err.message });
  }

  try {
    // Same concurrent-fetch shape as POST /api/landing-pages above -- see
    // that route's comment for why these are kicked off before the AI call
    // rather than awaited first.
    const priceInfoPromise = getBuyerPrice(listing.listing_id).then(buyerPrice => {
      const { price, originalPrice, saleEndsAt, currencyCode } = resolveBuyerFacingPrice(listing, buyerPrice);
      return { price, originalPrice, saleEndsAt, currencyCode };
    });

    const shopId = listing.shop?.shop_id;
    const shippingProfilePromise = getShippingProfile(shopId, listing.shipping_profile_id);
    const returnPolicyPromise = getReturnPolicy(shopId, listing.return_policy_id);
    const inventoryPromise = listing.has_variations ? getListingInventory(listing.listing_id) : Promise.resolve(null);

    const { pagePlan, facts, price } = await assembleLandingPage({
      anthropic,
      listing,
      shippingProfile: shippingProfilePromise,
      returnPolicy: returnPolicyPromise,
      inventory: inventoryPromise,
      priceInfo: priceInfoPromise,
      platforms: SOCIAL_PLATFORMS,
      ...(SELLER_TIMEZONE ? { timezone: SELLER_TIMEZONE } : {}),
    });

    // Best-effort, same listing-photo-first priority as page creation --
    // never blocks on a bad/missing image, just keeps whichever theme
    // color the homepage already had.
    let colors = row.content.colors ?? null;
    const brandImageUrl = listing.images?.[0]?.url_fullxfull || listing.shop?.icon_url_fullxfull || listing.shop?.image_url_760x100;
    if (brandImageUrl) {
      try {
        colors = await extractAccentColor(brandImageUrl);
      } catch (err) {
        console.error('Brand color extraction failed, keeping existing theme:', err.message);
      }
    }

    const content = { ...row.content, listing, price, colors, pagePlan, facts };
    const { error: updateError } = await supabaseAsUser
      .from('landing_pages')
      .update({ content })
      .eq('id', req.params.id);
    if (updateError) {
      console.error(updateError);
      return res.status(500).json({ error: updateError.message });
    }

    // Best-effort, same reasoning as the other mutating routes above -- the
    // homepage's indexed URL is the bare domain root, not a /p/... URL.
    await notifyIndexNow({ key: INDEXNOW_KEY, host: new URL(SITE_URL).host, urls: [`${SITE_URL}/`] });

    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    if (err instanceof Anthropic.AuthenticationError) {
      return res.status(502).json({ error: 'Invalid Anthropic API key.' });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(502).json({ error: 'Rate limited by Anthropic API — try again shortly.' });
    }
    res.status(502).json({ error: err.message });
  }
});

// Lets a buyer fix typos in a page they already generated. Deliberately
// narrow: applyTextEdits only merges wording, and hard-rejects any attempt
// to change section count/order/type or image placement -- the AI's actual
// composition decisions stay locked, only the text can change. Both the
// read and the write run as the caller (not the service role), so the new
// "Users can update their own landing pages" RLS policy is the real
// ownership boundary here, matching how page creation already relies on
// RLS rather than an app-layer check.
app.patch('/api/landing-pages/:id', requireApproved, async (req, res) => {
  const { sections } = req.body ?? {};
  if (!Array.isArray(sections)) {
    return res.status(400).json({ error: 'Missing sections.' });
  }

  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  const { data: row, error: fetchError } = await supabaseAsUser
    .from('landing_pages')
    .select('content, slug, short_id, is_homepage')
    .eq('id', req.params.id)
    .maybeSingle();
  if (fetchError) {
    console.error(fetchError);
    return res.status(500).json({ error: fetchError.message });
  }
  if (!row) {
    return res.status(404).json({ error: 'Landing page not found.' });
  }
  if (!row.content?.pagePlan) {
    return res.status(422).json({ error: 'This page was created before text editing was supported and cannot be edited.' });
  }

  let updatedPagePlan;
  try {
    updatedPagePlan = applyTextEdits(row.content.pagePlan, sections);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const { error: updateError } = await supabaseAsUser
    .from('landing_pages')
    .update({ content: { ...row.content, pagePlan: updatedPagePlan } })
    .eq('id', req.params.id);
  if (updateError) {
    console.error(updateError);
    return res.status(500).json({ error: updateError.message });
  }

  // Best-effort, same reasoning as the create route above. If this is the
  // homepage row, the URL search engines actually have indexed is the
  // bare domain root, not this row's own /p/... URL -- see GET / and
  // docs/seo-indexing-plan.md.
  await notifyIndexNow({
    key: INDEXNOW_KEY, host: new URL(SITE_URL).host,
    urls: [row.is_homepage ? `${SITE_URL}/` : buildPageUrl(SITE_URL, { slug: row.slug, shortId: row.short_id })],
  });

  res.json({ ok: true });
});

// Runs as the caller, not the service role -- the "Users can delete their
// own landing pages" RLS policy is the real ownership boundary here, same
// as create/PATCH above. Exists as a server route (rather than my-pages.html
// deleting directly) specifically so deletion can trigger an IndexNow ping:
// re-submitting the URL prompts a faster re-crawl, so search engines learn
// about the resulting 404 sooner instead of waiting out their own schedule.
app.delete('/api/landing-pages/:id', requireApproved, async (req, res) => {
  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  // Checked before attempting the delete at all, so this gives a clear
  // explanation instead of surfacing the database trigger's raw error (see
  // migration 20261204010000) -- that trigger is the real guarantee this
  // can never happen regardless of code path, this is just the friendly
  // message for the one path a seller can actually hit.
  const { data: targetRow, error: lookupError } = await supabaseAsUser
    .from('landing_pages')
    .select('is_homepage')
    .eq('id', req.params.id)
    .maybeSingle();
  if (lookupError) {
    console.error(lookupError);
    return res.status(500).json({ error: lookupError.message });
  }
  if (!targetRow) {
    return res.status(404).json({ error: 'Landing page not found.' });
  }
  if (targetRow.is_homepage) {
    return res.status(400).json({ error: 'This page is currently set as the site homepage and can\'t be deleted. Contact support if you need this changed.' });
  }

  // .select() after .delete() returns the row(s) actually deleted -- needed
  // here (rather than a plain count) because the IndexNow ping below has to
  // know that row's slug/short_id to re-submit its real public URL.
  const { data, error } = await supabaseAsUser
    .from('landing_pages')
    .delete()
    .eq('id', req.params.id)
    .select('slug, short_id, is_homepage');
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  if (!data?.length) {
    return res.status(404).json({ error: 'Landing page not found.' });
  }

  // Best-effort, same reasoning as the create route above.
  await notifyIndexNow({
    key: INDEXNOW_KEY, host: new URL(SITE_URL).host,
    urls: [data[0].is_homepage ? `${SITE_URL}/` : buildPageUrl(SITE_URL, { slug: data[0].slug, shortId: data[0].short_id })],
  });

  res.json({ ok: true });
});

app.get('/p/:param', async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(503).send('Landing pages are not configured on the server.');
  }

  const { param } = req.params;
  const queryString = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';

  try {
    // A bookmark or backlink using the old plain-id URL format -- 301 to
    // today's readable URL so link equity consolidates onto one format
    // going forward, same treatment as a stale slug below.
    if (isLegacyUuid(param)) {
      const { data: legacyRow, error: legacyError } = await supabaseAdmin
        .from('landing_pages')
        .select('slug, short_id')
        .eq('id', param)
        .maybeSingle();
      if (legacyError || !legacyRow) {
        return res.status(404).send(renderNotFoundPage());
      }
      return res.redirect(301, `/p/${buildSlugId(legacyRow.slug, legacyRow.short_id)}${queryString}`);
    }

    const shortId = parseShortIdFromParam(param);
    if (!shortId) {
      return res.status(404).send(renderNotFoundPage());
    }

    const { data: row, error } = await supabaseAdmin
      .from('landing_pages')
      .select('content, canonical_url, slug, short_id, is_example')
      .eq('short_id', shortId)
      .maybeSingle();

    if (error || !row?.content) {
      return res.status(404).send(renderNotFoundPage());
    }

    // The short_id is the real identity; the slug text in front of it is
    // only ever cosmetic. If it doesn't match what's current (an old link
    // from before a slugging fix, a hand-edited URL, anything), 301 to the
    // canonical spelling rather than silently serving the mismatch -- same
    // reasoning as the legacy-uuid redirect above.
    const canonicalSlugId = buildSlugId(row.slug, row.short_id);
    if (param !== canonicalSlugId) {
      return res.redirect(301, `/p/${canonicalSlugId}${queryString}`);
    }

    // An example page's Etsy listing is deliberately retired -- skipping
    // the live check entirely (never calling buildLiveLandingPageProps)
    // means a later refresh can't bring the "Currently Unavailable" state
    // back; lib/examplePage.js strips the purchase-related sections/FAQ
    // entries from the frozen snapshot instead.
    const { listing, price, originalPrice, pagePlan } = row.is_example
      ? { ...applyExamplePageOverrides(row.content.pagePlan), listing: row.content.listing }
      : await buildLiveLandingPageProps(row.content);

    res.set('Content-Type', 'text/html').send(renderLandingPageDocument({
      ...row.content,
      listing,
      price,
      originalPrice,
      pagePlan,
      isExample: row.is_example,
      pageUrl: `${req.protocol}://${req.get('host')}/p/${canonicalSlugId}`,
      // Independent of pageUrl above (which reflects whatever host the
      // request actually arrived on -- localhost in dev, a Vercel preview
      // domain, etc.) -- the canonical tag and Product JSON-LD's url must
      // always point at the one real production URL regardless of how this
      // page is being viewed right now.
      canonicalUrl: row.canonical_url || buildPageUrl(SITE_URL, { slug: row.slug, shortId: row.short_id }),
      // Every customer /p/ page is noindex, full stop -- LaunchNestAI's own
      // marketing content lives at the homepage now (GET /), and a large
      // number of near-identical auto-generated per-listing pages indexed
      // under this one domain is exactly the kind of thin/doorway content
      // pattern that risks dragging down the whole domain's standing with
      // Google. "follow" (not "nofollow") on the tag itself, not a code
      // param here, is what lets crawlers still follow the Buy-on-Etsy
      // links off this page even though the page itself won't be indexed.
      indexable: false,
      // Kim asked to stop showing the "← Manage My Landing Pages" link on
      // a generated /p/:param page (the homepage is unaffected -- it never
      // set this in the first place, see GET / above). The ?owner=1 marker
      // itself still gets attached and scrubbed from the address bar as
      // before (see the client-side script below); only the link it used to
      // unlock is gone now.
      showBackLink: false,
    }));
  } catch (err) {
    // A malformed content snapshot can make rendering throw. This route is
    // public and unauthenticated, and an uncaught async throw here would take
    // down the whole process -- so fall back to the same 404 page.
    console.error(err);
    res.status(404).send(renderNotFoundPage());
  }
});

// Non-admin customers are restricted to the one shop an admin assigned them
// (etsy_shop_name) -- Etsy's API has no way to verify shop ownership, so this
// is the actual enforcement boundary; the UI just reflects it, doesn't create it.
function assertShopAllowed(req, res, shopName) {
  if (req.profile.role === 'admin') return true;
  if (!req.profile.etsy_shop_name) {
    res.status(403).json({ error: "Your account isn't linked to a shop yet — contact support." });
    return false;
  }
  if (req.profile.etsy_shop_name.toLowerCase() !== shopName.toLowerCase()) {
    res.status(403).json({ error: 'You can only view your own shop.' });
    return false;
  }
  return true;
}

app.get('/api/listing/:listingId', requireApproved, async (req, res) => {
  try {
    const listing = await etsyFetch(
      `/listings/${req.params.listingId}?includes=Images,Videos,Shop,User,Translations`
    );
    if (!assertShopAllowed(req, res, listing.shop?.shop_name || '')) return;
    res.json(listing);
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

// Brand Kit CRUD. Reads happen through RLS from the client for the list
// view (public/pinterest-pins.html does this directly, same as
// public/my-pages.html already does for landing_pages) -- these routes
// exist only for the operations that need real server-side logic: writes
// that must run as the caller (to respect RLS, same rationale as
// POST /api/landing-pages), the logo upload, and the shop-color suggestion.
app.post('/api/brand-kits', requireApproved, async (req, res) => {
  const { name, primaryColor, secondaryColor, accentColor, headlineFont, bodyFont, visualStyle } = req.body ?? {};
  if (!name || !primaryColor) {
    return res.status(400).json({ error: 'A name and a primary color are required.' });
  }

  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  const { data: row, error } = await supabaseAsUser
    .from('brand_kits')
    .insert({
      user_id: req.user.id,
      name,
      primary_color: primaryColor,
      secondary_color: secondaryColor ?? null,
      accent_color: accentColor ?? null,
      headline_font: headlineFont ?? 'inter',
      body_font: bodyFont ?? 'inter',
      visual_style: visualStyle ?? 'minimal',
    })
    .select()
    .single();
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  res.json(row);
});

app.patch('/api/brand-kits/:id', requireApproved, async (req, res) => {
  const { name, primaryColor, secondaryColor, accentColor, headlineFont, bodyFont, visualStyle } = req.body ?? {};

  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  const updates = {};
  if (name !== undefined) updates.name = name;
  if (primaryColor !== undefined) updates.primary_color = primaryColor;
  if (secondaryColor !== undefined) updates.secondary_color = secondaryColor;
  if (accentColor !== undefined) updates.accent_color = accentColor;
  if (headlineFont !== undefined) updates.headline_font = headlineFont;
  if (bodyFont !== undefined) updates.body_font = bodyFont;
  if (visualStyle !== undefined) updates.visual_style = visualStyle;

  const { data: row, error } = await supabaseAsUser
    .from('brand_kits')
    .update(updates)
    .eq('id', req.params.id)
    .select()
    .maybeSingle();
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  if (!row) {
    return res.status(404).json({ error: 'Brand kit not found.' });
  }
  res.json(row);
});

app.delete('/api/brand-kits/:id', requireApproved, async (req, res) => {
  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  const { error } = await supabaseAsUser.from('brand_kits').delete().eq('id', req.params.id);
  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }
  res.json({ ok: true });
});

// Uploads a logo for an existing Brand Kit the caller owns. Stored at
// {user_id}/brand-kits/{brand_kit_id}/logo.{ext} in the private
// pinterest-pin-assets bucket (design doc §16 item 10) -- uploaded via the
// service role (storage has no per-user RLS, same as mto-assets), but only
// after confirming via RLS-scoped read that this brand kit really belongs
// to the caller.
app.post('/api/brand-kits/:id/logo', requireApproved, upload.single('logo'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Missing logo file.' });
  }

  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  const { data: kit, error: fetchError } = await supabaseAsUser
    .from('brand_kits')
    .select('id')
    .eq('id', req.params.id)
    .maybeSingle();
  if (fetchError) {
    console.error(fetchError);
    return res.status(500).json({ error: fetchError.message });
  }
  if (!kit) {
    return res.status(404).json({ error: 'Brand kit not found.' });
  }

  const ext = (req.file.originalname.split('.').pop() || 'png').toLowerCase();
  const logoPath = `${req.user.id}/brand-kits/${req.params.id}/logo.${ext}`;

  const { error: uploadError } = await supabaseAdmin.storage
    .from('pinterest-pin-assets')
    .upload(logoPath, req.file.buffer, { contentType: req.file.mimetype, upsert: true });
  if (uploadError) {
    console.error(uploadError);
    return res.status(500).json({ error: uploadError.message });
  }

  const { error: updateError } = await supabaseAsUser
    .from('brand_kits')
    .update({ logo_path: logoPath })
    .eq('id', req.params.id);
  if (updateError) {
    console.error(updateError);
    return res.status(500).json({ error: updateError.message });
  }

  res.json({ ok: true, logoPath });
});

// Best-effort suggestion for a seller's first Brand Kit, pulled from their
// shop's own icon (design doc §6 step 2 / §16: "never silently applied
// without seeing it" -- the client shows this as an editable pre-fill, it
// never saves anything on its own). Reuses extractAccentColor exactly as
// the landing-page feature already does (server.js's brandImageUrl logic).
app.get('/api/brand-kits/suggested-colors', requireApproved, async (req, res) => {
  const { shopName } = req.query;
  if (!shopName) {
    return res.status(400).json({ error: 'Missing shopName.' });
  }
  if (!assertShopAllowed(req, res, shopName)) return;

  try {
    const shop = await etsyFetch(`/shops/${encodeURIComponent(shopName)}`);
    const iconUrl = shop.icon_url_fullxfull;
    if (!iconUrl) {
      return res.json({ primaryColor: null, accentColor: null });
    }
    const { accent, accentWarm } = await extractAccentColor(iconUrl);
    res.json({ primaryColor: accent, accentColor: accentWarm });
  } catch (err) {
    console.error('Brand kit color suggestion failed:', err.message);
    res.json({ primaryColor: null, accentColor: null });
  }
});

// Generates one batch of 3 Pinterest pins for a listing + chosen photo +
// Brand Kit. Mirrors POST /api/landing-pages' shape closely: a friendly
// allowance pre-check before doing any real work, then insert as the
// caller (not the service role) so the "within their allowance" RLS policy
// is the real enforcement point (design doc §16 item 9) -- not an
// app-layer check that concurrent requests could race past.
app.post('/api/pinterest-pins/generate', requireApproved, async (req, res) => {
  if (!anthropic) {
    return res.status(503).json({ error: 'Pinterest Pins are not configured on the server.' });
  }
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Pinterest Pins are not configured on the server.' });
  }

  const { listingId, photoUrl, brandKitId } = req.body ?? {};
  if (!listingId || !photoUrl) {
    return res.status(400).json({ error: 'Missing listingId or photoUrl.' });
  }

  const { data: allowance, error: allowanceError } = await supabaseAdmin
    .rpc('create_pinterest_pins_allowed', { p_user_id: req.user.id });
  if (allowanceError) {
    console.error(allowanceError);
    return res.status(500).json({ error: allowanceError.message });
  }
  if (!allowance?.[0]?.allowed) {
    return res.status(403).json({ error: "You've reached your Pinterest pin limit — purchase again to unlock more." });
  }

  let listing;
  try {
    listing = await etsyFetch(`/listings/${listingId}?includes=Images,Shop`);
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: err.message });
  }
  if (!assertShopAllowed(req, res, listing.shop?.shop_name || '')) return;

  // photoUrl comes straight from the request body -- verify it's actually
  // one of this listing's own photos before doing any Claude/rendering
  // work, rather than trusting whatever URL the client sends.
  const validPhotoUrls = new Set(
    (listing.images || []).flatMap((img) => [img.url_fullxfull, img.url_570xN].filter(Boolean))
  );
  if (!validPhotoUrls.has(photoUrl)) {
    return res.status(400).json({ error: "photoUrl must be one of this listing's own photos." });
  }

  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  let brandKit = null;
  if (brandKitId) {
    const { data: kitRow, error: kitError } = await supabaseAsUser
      .from('brand_kits')
      .select('primary_color, accent_color, headline_font, visual_style')
      .eq('id', brandKitId)
      .maybeSingle();
    if (kitError) {
      console.error(kitError);
      return res.status(500).json({ error: kitError.message });
    }
    if (kitRow) {
      brandKit = {
        primaryColor: kitRow.primary_color,
        accentColor: kitRow.accent_color,
        headlineFont: kitRow.headline_font,
        visualStyle: kitRow.visual_style,
      };
    }
  }

  try {
    const batch = await generatePinBatch(anthropic, {
      title: listing.title,
      description: listing.description,
      price: listing.price,
      currency: listing.price?.currency_code,
      tags: listing.tags,
      materials: listing.materials,
      shopName: listing.shop?.shop_name,
    }, photoUrl);

    const batchId = crypto.randomUUID();
    const destinationUrl = listing.url;

    // Render and upload all 3 images first, then insert all 3 rows in ONE
    // bulk statement below. This is deliberate, not incidental: the
    // "within their allowance" RLS policy (supabase/migrations/
    // 20261109010000_pinterest_pins.sql) checks
    // count(distinct batch_id) < pin_batch_allowance per row. If these 3
    // rows were inserted as 3 SEPARATE statements, row 1's commit would
    // already push the distinct-batch count up by 1 (all 3 share one new
    // batch_id), so row 2's check would evaluate against that
    // already-incremented count -- a seller with exactly 1 batch of
    // allowance remaining would get row 1 inserted, then row 2 rejected by
    // RLS, leaving a corrupted partial batch. A single multi-row INSERT is
    // atomic (all rows pass together or the whole statement fails) and all
    // 3 rows' checks see the same pre-statement snapshot, which is the
    // semantics the allowance policy was actually designed around.
    const renderedImages = [];
    for (const variation of batch.variations) {
      const imageBuffer = await renderPinImage({ photoUrl, headline: variation.headline, brandKit });
      const imagePath = `${req.user.id}/${batchId}/${variation.angle}.png`;

      const { error: uploadError } = await supabaseAdmin.storage
        .from('pinterest-pin-assets')
        .upload(imagePath, imageBuffer, { contentType: 'image/png' });
      if (uploadError) throw new Error(uploadError.message);

      renderedImages.push({ variation, imagePath });
    }

    const { data: rows, error: insertError } = await supabaseAsUser
      .from('pinterest_pins')
      .insert(renderedImages.map(({ variation, imagePath }) => ({
        user_id: req.user.id,
        listing_id: listing.listing_id,
        brand_kit_id: brandKitId ?? null,
        batch_id: batchId,
        angle: variation.angle,
        headline: variation.headline,
        supporting_text: variation.supportingText,
        pin_title: variation.pinTitle,
        pin_description: variation.pinDescription,
        keywords: variation.keywords,
        board_category: variation.boardCategory,
        destination_url: destinationUrl,
        image_path: imagePath,
        photo_classification: batch.photoClassification,
        classification_confidence: batch.classificationConfidence,
      })))
      .select();
    if (insertError) throw new Error(insertError.message);

    const insertedRows = [];
    for (const row of rows) {
      const { data: signedUrlData, error: signError } = await supabaseAdmin.storage
        .from('pinterest-pin-assets')
        .createSignedUrl(row.image_path, 3600);
      if (signError) throw new Error(signError.message);

      insertedRows.push({
        id: row.id,
        angle: row.angle,
        headline: row.headline,
        pinTitle: row.pin_title,
        pinDescription: row.pin_description,
        destinationUrl: row.destination_url,
        previewUrl: signedUrlData.signedUrl,
        photoClassification: row.photo_classification,
        classificationConfidence: row.classification_confidence,
        status: row.status,
      });
    }

    res.json({ batchId, pins: insertedRows });
  } catch (err) {
    console.error(err);
    if (err instanceof Anthropic.AuthenticationError) {
      return res.status(502).json({ error: 'Invalid Anthropic API key.' });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(502).json({ error: 'Rate limited by Anthropic API — try again shortly.' });
    }
    res.status(502).json({ error: err.message });
  }
});

// Hands out a fresh signed URL for one pin's stored image -- used by the
// library view (previewUrls from the generate response expire after an
// hour) and as the Share-to-Pinterest "media" param, which must be a
// publicly fetchable URL (Pinterest's own servers fetch it) even though the
// bucket itself is private -- a signed URL satisfies both. ?download=1
// sets Content-Disposition so a direct link click saves the file instead
// of opening it. Ownership is checked via the RLS-scoped read before the
// service role (which bypasses RLS) is used to actually sign the URL --
// same split used throughout: RLS decides who owns what, service role
// only ever acts once that's already confirmed.
app.get('/api/pinterest-pins/:id/signed-url', requireApproved, async (req, res) => {
  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Pinterest Pins are not configured on the server.' });
  }

  const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.authorization } },
  });

  const { data: row, error: fetchError } = await supabaseAsUser
    .from('pinterest_pins')
    .select('image_path')
    .eq('id', req.params.id)
    .maybeSingle();
  if (fetchError) {
    console.error(fetchError);
    return res.status(500).json({ error: fetchError.message });
  }
  if (!row) {
    return res.status(404).json({ error: 'Pin not found.' });
  }

  // The RLS-scoped read above only confirms this row belongs to the caller
  // -- it does NOT confirm image_path still points at an object the caller
  // actually owns, because RLS restricts rows by user_id, not by column, so
  // a seller can edit their own row's image_path via the Supabase client.
  // Storage paths are always written server-side as
  // {user_id}/{batchId}/{angle}.png by the generate route, so verify the
  // prefix before using the service-role client (which bypasses RLS) to
  // sign it.
  if (!row.image_path.startsWith(`${req.user.id}/`)) {
    return res.status(403).json({ error: 'Invalid image path.' });
  }

  const options = req.query.download === '1' ? { download: 'pinterest-pin.png' } : undefined;
  const { data: signedUrlData, error: signError } = await supabaseAdmin.storage
    .from('pinterest-pin-assets')
    .createSignedUrl(row.image_path, 3600, options);
  if (signError) {
    console.error(signError);
    return res.status(500).json({ error: signError.message });
  }

  res.json({ url: signedUrlData.signedUrl });
});

app.get('/api/shop/:shopName', requireApproved, async (req, res) => {
  if (!assertShopAllowed(req, res, req.params.shopName)) return;
  try {
    const shop = await findShopByName(req.params.shopName);
    if (!shop) {
      return res.status(404).json({ error: `No Etsy shop found named "${req.params.shopName}"` });
    }

    const rawListings = await getAllActiveListings(shop.shop_id);
    const listingIds = rawListings.map(l => l.listing_id);
    const [imagesByListingId, buyerPriceByListingId] = await Promise.all([
      getListingImages(listingIds),
      getBuyerPrices(listingIds),
    ]);

    res.json({
      shop: {
        id: shop.shop_id,
        name: shop.shop_name,
        title: shop.title,
        icon: shop.icon_url_fullxfull,
        listingCount: rawListings.length,
        // Etsy's own shop-summary counter -- kept separate from listingCount
        // (the actual /listings/active results) so the client can detect when
        // Etsy's search index hasn't caught up yet: the summary says there's
        // an active listing, but the detailed endpoint returns none.
        etsyReportedActiveCount: shop.listing_active_count ?? 0,
      },
      listings: rawListings.map(listing => formatListing(listing, imagesByListingId, buyerPriceByListingId)),
    });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Etsy shop viewer running at http://localhost:${PORT}`);
});

// Lets Vercel's serverless function (api/index.js) import this same app
// instead of running its own server.
export default app;
