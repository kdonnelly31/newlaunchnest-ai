// The non-HTTP core of POST /api/landing-pages: given a listing and its
// shipping/return/inventory/price data, runs the AI page-story call and the
// deterministic fact sections (lib/listingFacts.js) and returns one
// assembled pagePlan. Pulled out of server.js so the same code server.js
// runs in production is exactly what lib/pageGeneration.e2e.test.js drives
// with a stubbed `anthropic` client -- a test that re-implemented this
// orchestration separately could pass while production drifted out from
// under it.
//
// shippingProfile/returnPolicy/inventory/priceInfo are each "awaitable":
// server.js passes in-flight Etsy-fetch Promises it already started before
// calling this (so they resolve concurrently with the slow AI call below,
// not sequentially after it), while tests just pass plain fixture objects
// -- Promise.all treats a non-Promise value as already resolved, so both
// callers work with the same code path.
import { generatePageStory } from './pageStoryGenerator.js';
import { SOCIAL_PLATFORMS } from './pageStorySchema.js';
import {
  extractListingFacts,
  buildPriceLineFact,
  buildBuyLinkFact,
  buildWhoMakesItFact,
  buildAvailabilityFact,
  applyDeterministicSections,
  DEFAULT_TIMEZONE,
} from './listingFacts.js';

export async function assembleLandingPage({
  anthropic, listing, shippingProfile, returnPolicy, inventory, priceInfo, platforms = SOCIAL_PLATFORMS,
  timezone = DEFAULT_TIMEZONE,
}) {
  const pagePlanPromise = generatePageStory(
    anthropic,
    {
      title: listing.title,
      description: listing.description,
      price: listing.price,
      currency: listing.price?.currency_code,
      tags: listing.tags,
      materials: listing.materials,
      shopName: listing.shop?.shop_name,
      images: listing.images,
    },
    platforms,
  );

  const [resolvedShippingProfile, resolvedReturnPolicy, resolvedInventory, resolvedPriceInfo] = await Promise.all([
    shippingProfile, returnPolicy, inventory, priceInfo,
  ]);

  const facts = extractListingFacts({ listing, shippingProfile: resolvedShippingProfile, returnPolicy: resolvedReturnPolicy, inventory: resolvedInventory, timezone });
  const priceLineFact = buildPriceLineFact({
    price: resolvedPriceInfo.price,
    originalPrice: resolvedPriceInfo.originalPrice,
    // From priceInfo (server.js's resolveBuyerFacingPrice), not
    // listing.price?.currency_code -- the plain listing field is never
    // currency-converted (confirmed against the real API: only the
    // buyer-price batch call's own fields are), so reading it here would
    // show the shop's native currency next to a USD-converted price/
    // originalPrice above.
    currencyCode: resolvedPriceInfo.currencyCode,
    saleEndsAt: resolvedPriceInfo.saleEndsAt,
    timezone,
  });
  // listing has no .availability yet at creation time (only ever set by
  // server.js's refreshListingAvailability on a live /p/:id view), so this
  // always takes buildBuyLinkFact's normal "Buy on Etsy" branch here, and
  // buildAvailabilityFact falls back to listing.state/quantity directly.
  const buyLinkFact = buildBuyLinkFact(listing);
  const whoMakesItFact = buildWhoMakesItFact(listing, resolvedShippingProfile);
  const availabilityFact = buildAvailabilityFact(listing);

  let pagePlan = await pagePlanPromise;
  pagePlan = applyDeterministicSections(pagePlan, { facts, priceLineFact, buyLinkFact, whoMakesItFact, availabilityFact });

  return {
    pagePlan, facts, priceLineFact, buyLinkFact, whoMakesItFact, availabilityFact,
    price: resolvedPriceInfo.price,
    originalPrice: resolvedPriceInfo.originalPrice,
  };
}
