// Turns raw Etsy API data into the plain shopper facts the "shopper facts",
// "product details", "FAQ", and "price line" sections render -- deliberately
// NOT an AI call. Every value here is a direct field read or simple
// arithmetic/formatting over one, never a generated guess, so the same
// listing always produces the same facts and every fact can be traced back
// to exactly one Etsy field (the `source` on each entry). AI-authored prose
// elsewhere on the page (headlines, benefits, etc.) is free to vary between
// generations; these facts must not.
//
// A fact is omitted (left null) whenever its underlying Etsy field is
// missing -- never filled with a guess. "What's included" has no matching
// Etsy field at all (it only ever exists as free text inside the listing
// description), so it is always omitted; inferring it from the description
// would be exactly the kind of invention these sections exist to avoid.

// Etsy has no per-shop timezone field at all (checked the live Shop API
// response directly -- it isn't there), so this can't be derived from
// listing data the way everything else in this file is. Falls back to the
// seller's own confirmed timezone until there's a per-account setting (this
// product currently has one active seller). Every date this file formats
// goes through formatSellerDate below so there's exactly one place that
// would need to change for a real per-seller setting later.
export const DEFAULT_TIMEZONE = 'America/New_York';

export function formatSellerDate(isoString, timezone = DEFAULT_TIMEZONE) {
  return new Date(isoString).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: timezone });
}

// schema.org's Offer.priceValidUntil wants a plain ISO date (YYYY-MM-DD), not
// a full timestamp -- en-CA is a locale whose short date format happens to
// already be YYYY-MM-DD, so this is just formatSellerDate's own timezone
// conversion read back in a different format, not a second source of truth.
// Taking the date from the ISO string directly (e.g. `.slice(0, 10)`) would
// reintroduce the exact UTC-vs-seller-timezone bug this file exists to avoid.
export function formatSellerDateISO(isoString, timezone = DEFAULT_TIMEZONE) {
  return new Date(isoString).toLocaleDateString('en-CA', { timeZone: timezone });
}

export function moneyToDecimal(money) {
  // `== null` (not a falsy check) deliberately -- amount can legitimately be
  // 0 for free shipping, and a falsy check would wrongly treat that as
  // "missing" and drop the fact instead of reporting free shipping.
  if (money?.amount == null || money?.divisor == null) return null;
  return (Number(money.amount) / Number(money.divisor)).toFixed(2);
}

// The one place that decides what a shopper actually pays, in what
// currency -- every server.js caller that used to duplicate this ternary
// by hand (createLandingPageForListing, the homepage's regenerate-photos
// route, refreshListingAvailability, formatListing) now goes through this
// instead, so a fix here fixes all of them at once.
//
// `buyerPrice` must come from a /listings/batch call that requested
// `currency=USD` -- confirmed directly against the real API: Etsy's
// `buyer_country` param (used for VAT/shipping-inclusive calculations)
// does NOT convert currency, only the separate `currency` param does, and
// only `buyerPrice.base_price`/`original_price`/`discounted_price` get
// converted -- the plain `listing.price` field is never converted (the
// single-listing endpoint has no currency param at all, and the batch
// endpoint's `currency` param doesn't touch it either). That's why
// `listing.price` is only ever used here as a last-resort fallback for
// when buyerPrice itself is missing (e.g. a failed/rate-limited Etsy
// call) -- it's the best information left, just possibly in the shop's
// own currency rather than USD.
export function resolveBuyerFacingPrice(listing, buyerPrice) {
  const onSale = Boolean(buyerPrice?.has_discount && buyerPrice.discounted_price);
  const regularMoney = buyerPrice?.base_price ?? listing?.price ?? null;
  const saleMoney = onSale ? buyerPrice.discounted_price : null;
  const displayMoney = saleMoney ?? regularMoney;

  return {
    // The regular (never-discounted) price, as a money object -- callers
    // that track a listing's own `price` field (e.g. to keep it live-
    // refreshed) use this, not `displayMoney`, so a sale doesn't overwrite
    // what "regular price" means.
    regularMoney,
    price: moneyToDecimal(displayMoney),
    originalPrice: onSale ? moneyToDecimal(buyerPrice.original_price ?? regularMoney) : null,
    currencyCode: displayMoney?.currency_code ?? null,
    saleEndsAt: onSale ? buyerPrice.discount_end_epoch ?? null : null,
  };
}

function formatProcessingTime(min, max) {
  if (min == null || max == null) return null;
  if (min === max) return `Ships in ${min} business day${min === 1 ? '' : 's'}`;
  return `Ships in ${min}-${max} business days`;
}

function extractShippingFact(shippingProfile) {
  // shipping_profile_destinations[0] is the seller's primary (typically
  // domestic/default) destination -- the one fact a shopper reading the
  // page actually wants, not a full per-country rate table.
  const destination = shippingProfile?.shipping_profile_destinations?.[0];
  if (!destination) return null;
  const cost = moneyToDecimal(destination.primary_cost);
  if (cost == null) return null;
  return {
    cost,
    currency: destination.primary_cost?.currency_code ?? null,
    isFree: Number(cost) === 0,
    source: 'shipping_profile.shipping_profile_destinations[0].primary_cost',
  };
}

function extractReturnFact(returnPolicy) {
  if (!returnPolicy) return null;
  return {
    acceptsReturns: Boolean(returnPolicy.accepts_returns),
    acceptsExchanges: Boolean(returnPolicy.accepts_exchanges),
    windowDays: returnPolicy.return_deadline ?? null,
    source: 'return_policy',
  };
}

function extractOptionsFact(listing, inventory) {
  if (!listing?.has_variations) return null;
  const names = new Map(); // property_name -> Set of values, de-duplicated across product combinations
  for (const product of inventory?.products ?? []) {
    for (const pv of product.property_values ?? []) {
      if (!pv.property_name || !pv.values?.length) continue;
      const existing = names.get(pv.property_name) ?? new Set();
      pv.values.forEach(v => existing.add(v));
      names.set(pv.property_name, existing);
    }
  }
  if (names.size === 0) return null;
  return {
    values: [...names.entries()].map(([name, values]) => ({ name, values: [...values] })),
    source: 'inventory.products[].property_values',
  };
}

export function extractListingFacts({ listing, shippingProfile, returnPolicy, inventory, timezone = DEFAULT_TIMEZONE }) {
  const hasDimensions = listing.item_length != null || listing.item_width != null || listing.item_height != null;
  const processingText = formatProcessingTime(listing.processing_min, listing.processing_max);

  return {
    // Your exact Etsy listing title, verbatim -- distinct from the AI
    // -written headline in the hero section, which paraphrases it.
    title: listing.title ? { value: listing.title, source: 'listing.title' } : null,

    shipping: extractShippingFact(shippingProfile),

    processingTime: processingText ? {
      min: listing.processing_min,
      max: listing.processing_max,
      text: processingText,
      source: 'listing.processing_min/processing_max',
    } : null,

    returnPolicy: extractReturnFact(returnPolicy),

    // No Etsy field for this -- see file comment. Kept as an explicit null
    // (not simply omitted from the object) so every caller has to notice
    // it's deliberately absent, not forgotten.
    whatsIncluded: null,

    materials: Array.isArray(listing.materials) && listing.materials.length ? {
      values: listing.materials,
      source: 'listing.materials',
    } : null,

    dimensions: hasDimensions ? {
      length: listing.item_length ?? null,
      width: listing.item_width ?? null,
      height: listing.item_height ?? null,
      unit: listing.item_dimensions_unit ?? null,
      source: 'listing.item_length/item_width/item_height/item_dimensions_unit',
    } : null,

    weight: listing.item_weight != null ? {
      value: listing.item_weight,
      unit: listing.item_weight_unit ?? null,
      source: 'listing.item_weight/item_weight_unit',
    } : null,

    options: extractOptionsFact(listing, inventory),

    personalization: listing.is_personalizable ? {
      required: Boolean(listing.personalization_is_required),
      instructions: listing.personalization_instructions || null,
      source: 'listing.is_personalizable/personalization_is_required/personalization_instructions',
    } : null,

    // Describes the underlying product data, not when this page was built --
    // sourced from Etsy's own last-modified timestamp so it stays truthful
    // even though the page itself is a frozen snapshot (see server.js's
    // refreshListingAvailability comment on why price/quantity/availability
    // are the only fields re-checked live).
    lastUpdated: listing.last_modified_timestamp ? {
      iso: new Date(listing.last_modified_timestamp * 1000).toISOString(),
      formatted: formatSellerDate(new Date(listing.last_modified_timestamp * 1000).toISOString(), timezone),
      source: 'listing.last_modified_timestamp',
    } : null,
  };
}

// The "honest price line" rule lives here, in one place, so both the plain
// -text price_line section and anything else that ever needs to state the
// price (the hero's visual price tag already enforces the same rule
// independently in lib/landingPageTemplate.js's renderPriceTag) agree: a
// former/"was" price is only ever shown when Etsy itself reported an active
// discount for this view -- never fabricated for urgency.
export function buildPriceLineFact({ price, originalPrice, currencyCode, saleEndsAt, timezone = DEFAULT_TIMEZONE, now = () => Date.now() }) {
  if (price == null) return null;
  const hasDiscount = originalPrice != null;
  // Belt-and-suspenders: Etsy's own has_discount flag should already go
  // false the moment a sale ends, but a stale/cached buyer-price response
  // could in principle still say has_discount:true with an end date that's
  // already passed -- this never shows a "Sale ends" date that's in the
  // past, independent of whatever Etsy's has_discount says.
  const saleEndsIso = hasDiscount && saleEndsAt != null && saleEndsAt * 1000 > now()
    ? new Date(saleEndsAt * 1000).toISOString()
    : null;
  return {
    price,
    originalPrice: originalPrice ?? null,
    hasDiscount,
    currency: currencyCode ?? null,
    source: hasDiscount ? 'listing.price (via live buyer-price check)' : 'listing.price',
    // Only ever set alongside an actual active, not-yet-ended discount --
    // Etsy's buyer-price check returns discount_end_epoch itself, so this is
    // a real field, not a countdown invented for urgency. saleEndsAt is unix
    // seconds, same unit Etsy returns it in. `formatted`/`dateOnly` are
    // pre-rendered in the seller's timezone here (not left to each renderer
    // or to Product JSON-LD) so the price line, hero badge, FAQ answer, and
    // priceValidUntil can never disagree with each other.
    saleEndsAt: saleEndsIso ? {
      iso: saleEndsIso,
      formatted: formatSellerDate(saleEndsIso, timezone),
      dateOnly: formatSellerDateISO(saleEndsIso, timezone),
      source: 'buyer_price.discount_end_epoch',
    } : null,
  };
}

// Builds the FAQ as fixed question templates, one per fact that's actually
// present -- never an AI-written answer -- so the same facts always produce
// the same answers. Order is fixed (price, shipping, processing, returns,
// materials, options, personalization) so the FAQ reads in the order a
// shopper actually decides: can I afford it, when do I get it, what if it's
// wrong, what is it.
export function buildFaqEntries(facts, priceLineFact, availabilityFact) {
  const entries = [];

  if (priceLineFact) {
    entries.push({
      question: 'How much does it cost?',
      // AI assistants have been observed quoting FAQ answers directly, so
      // the sale-end date belongs here too, not only in the price_line
      // section -- otherwise a shopper asking an assistant "is this still
      // on sale" gets an answer with no expiration in it.
      answer: priceLineFact.hasDiscount
        ? `It's on sale for $${priceLineFact.price} (regularly $${priceLineFact.originalPrice})${priceLineFact.saleEndsAt ? ` through ${priceLineFact.saleEndsAt.formatted}` : ''}.`
        : `$${priceLineFact.price}.`,
      source: priceLineFact.source,
    });
  }

  if (availabilityFact) {
    entries.push({
      question: 'Is this available now?',
      answer: availabilityFact.text,
      source: availabilityFact.source,
    });
  }

  if (facts.shipping) {
    entries.push({
      question: 'What does shipping cost?',
      answer: facts.shipping.isFree ? 'Free shipping.' : `Shipping is $${facts.shipping.cost}.`,
      source: facts.shipping.source,
    });
  }

  if (facts.processingTime) {
    entries.push({
      question: 'How long until it ships?',
      answer: `${facts.processingTime.text}.`,
      source: facts.processingTime.source,
    });
  }

  // A digital download can never actually be returned or exchanged --
  // there's no physical item to send back -- regardless of what the shop's
  // on-file return policy says (that policy is shop-level and may have been
  // written with the shop's physical items in mind, or never updated for a
  // digital listing at all). availabilityFact.isDigital is the same
  // listing.listing_type === 'download' check buildAvailabilityFact already
  // uses, so this can't disagree with the availability line above it.
  if (availabilityFact?.isDigital) {
    entries.push({
      question: 'What is the return policy?',
      answer: 'This item cannot be returned or exchanged.',
      source: 'listing.listing_type (digital downloads cannot be returned)',
    });
  } else if (facts.returnPolicy) {
    const { acceptsReturns, acceptsExchanges, windowDays } = facts.returnPolicy;
    let answer;
    if (!acceptsReturns && !acceptsExchanges) {
      answer = 'This item cannot be returned or exchanged.';
    } else {
      const kinds = [acceptsReturns && 'returns', acceptsExchanges && 'exchanges'].filter(Boolean).join(' or ');
      answer = windowDays
        ? `Accepted within ${windowDays} days of delivery (${kinds}).`
        : `This seller accepts ${kinds}.`;
    }
    entries.push({ question: 'What is the return policy?', answer, source: facts.returnPolicy.source });
  }

  if (facts.materials) {
    entries.push({
      question: 'What is it made of?',
      answer: `${facts.materials.values.join(', ')}.`,
      source: facts.materials.source,
    });
  }

  if (facts.options) {
    entries.push({
      question: 'What options are available?',
      answer: facts.options.values.map(o => `${o.name}: ${o.values.join(', ')}`).join('. ') + '.',
      source: facts.options.source,
    });
  }

  if (facts.personalization) {
    entries.push({
      question: 'Can this be personalized?',
      answer: facts.personalization.instructions
        ? facts.personalization.instructions
        : `Yes, personalization is ${facts.personalization.required ? 'required' : 'available'} for this item.`,
      source: facts.personalization.source,
    });
  }

  return entries.slice(0, 6);
}

// Builds the product_details section's {label, value} items deterministically
// from facts -- this REPLACES what used to be an AI-authored product_details
// section (see lib/pageStoryGenerator.js). The renderer (renderProductDetailsSection
// in lib/landingPageTemplate.js) is unchanged; only where its items come from changed.
export function buildProductDetailsItems(facts) {
  const items = [];
  if (facts.title) items.push({ label: 'Title', value: facts.title.value });
  if (facts.materials) items.push({ label: 'Materials', value: facts.materials.values.join(', ') });
  if (facts.dimensions) {
    const { length, width, height, unit } = facts.dimensions;
    const parts = [length, width, height].filter(v => v != null);
    if (parts.length) items.push({ label: 'Dimensions', value: `${parts.join(' x ')}${unit ? ` ${unit}` : ''}` });
  }
  if (facts.weight) items.push({ label: 'Weight', value: `${facts.weight.value}${facts.weight.unit ? ` ${facts.weight.unit}` : ''}` });
  if (facts.options) {
    for (const option of facts.options.values) {
      items.push({ label: option.name, value: option.values.join(', ') });
    }
  }
  return items;
}

const AVAILABILITY_LABELS = { sold_out: 'Sold Out', deactivated: 'Currently Unavailable' };

// Deliberately re-derived from `listing` on every call rather than cached --
// `listing.availability` only exists after server.js's refreshListingAvailability
// runs (never at page-creation time, always on every live /p/:id view), so
// calling this again at view time with the live listing is what keeps the
// link from sending a shopper to a listing that's since sold out or been
// taken down, exactly like the hero/final_cta buttons already do.
export function buildBuyLinkFact(listing) {
  const availability = listing?.availability;
  if (availability && !availability.isAvailable) {
    const url = listing.shop?.url || listing.url;
    if (!url) return null;
    return { url, label: AVAILABILITY_LABELS[availability.reason] ?? 'Currently Unavailable', source: 'listing.shop.url (listing unavailable)' };
  }
  if (!listing?.url) return null;
  return { url: listing.url, label: 'Buy on Etsy', source: 'listing.url' };
}

// Only meaningful on the one landing_pages row flagged is_homepage -- when
// its own listing has gone inactive (live-checked, same `listing.availability`
// buildBuyLinkFact above reads), an admin can set cta_listing_id (via POST
// /api/admin/homepage, migration 20261221135414) to redirect every buy
// button to a replacement listing instead of showing "Currently
// Unavailable". Deliberately re-verifies the replacement is itself active
// right now (not just whatever it was when the admin picked it) -- `ctaListing`
// is the live Etsy listing server.js fetches for ctaListingId (or null, if
// there's no ctaListingId or that fetch failed), so this stays a pure,
// synchronous function with no network call of its own. If the replacement
// isn't active either, this returns `listing` unchanged and the existing
// shop-link fallback in buildBuyLinkFact/renderCta applies as normal.
export function applyHomepageCtaOverride(listing, ctaListingId, ctaListing) {
  if (!listing?.availability || listing.availability.isAvailable) return listing;
  if (!ctaListingId || ctaListing?.state !== 'active') return listing;

  return {
    ...listing,
    url: `https://www.etsy.com/listing/${ctaListingId}`,
    availability: { isAvailable: true, reason: null },
  };
}

// Whether a shopper can actually buy this right now, stated plainly, plus
// the matching schema.org Offer.availability value for the page's Product
// JSON-LD. `listing.listing_type === 'download'` is a real Etsy field (not
// inferred from the description) -- confirmed against a real digital
// listing before relying on it. Same live-vs-frozen split as buildBuyLinkFact:
// before a live view refresh, `listing.availability` doesn't exist yet, so
// this falls back to the listing's own state/quantity from its original
// fetch, which is accurate at creation time regardless.
export function buildAvailabilityFact(listing) {
  if (!listing) return null;
  const isDigital = listing.listing_type === 'download';
  const isAvailable = listing.availability
    ? listing.availability.isAvailable
    : listing.state === 'active' && listing.quantity !== 0;

  return {
    isAvailable,
    isDigital,
    text: isDigital
      ? (isAvailable ? 'Instant digital download — available now.' : 'This digital download is currently unavailable.')
      : (isAvailable ? 'In stock.' : 'Currently out of stock.'),
    schemaAvailability: isAvailable ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    source: 'listing.listing_type/listing.state/listing.quantity',
  };
}

const WHO_MADE_SENTENCES = {
  i_did: shopName => `This item is made by ${shopName}.`,
  collective: shopName => `This item is made by a collective of makers, including ${shopName}.`,
  someone_else: shopName => `This item is produced by a manufacturing partner, not by ${shopName} directly.`,
};

// Two independent sentences, each gated by its own field -- "who made it"
// and "made/shipped from the US" are deliberately not combined into one
// inferred claim. origin_country_iso is read from the listing first (some
// Etsy accounts expose country-of-origin directly on the listing) and the
// shipping profile second -- whichever is actually present is recorded as
// the source, so Stage 2 testing can verify which field backed the claim.
export function buildWhoMakesItFact(listing, shippingProfile) {
  const sentences = [];
  let whoMadeSource = null;
  let originSource = null;

  const shopName = listing?.shop?.shop_name;
  const sentenceBuilder = WHO_MADE_SENTENCES[listing?.who_made];
  if (sentenceBuilder && shopName) {
    sentences.push(sentenceBuilder(shopName));
    whoMadeSource = 'listing.who_made + listing.shop.shop_name';
  }

  const originCountry = listing?.origin_country_iso ?? shippingProfile?.origin_country_iso ?? null;
  if (originCountry === 'US') {
    sentences.push('Made and shipped from the US.');
    originSource = listing?.origin_country_iso === 'US' ? 'listing.origin_country_iso' : 'shipping_profile.origin_country_iso';
  }

  if (!sentences.length) return null;
  return { text: sentences.join(' '), whoMadeSource, originSource };
}

// Not sourced from a listing field, unlike every other fact in this file --
// deliberately the one exception. Which specific payment methods (card
// brands, PayPal, Afterpay/Klarna, etc.) are available to a given buyer
// varies by region and isn't something Etsy's API exposes per listing, so
// that specific claim is still never made. But every LaunchNestAI page's
// "Buy"/"Get Yours" link always routes to Etsy, and checkout always
// completes there (see CLAUDE.md: "checkout always stays on Etsy") -- that
// part is a fixed fact about how this product works, true for every page
// it generates, not a per-listing guess. This states only that invariant
// fact, not which payment methods Etsy happens to offer.
export function buildWaysToPayFact() {
  return { text: 'Payment is handled securely through Etsy at checkout.', source: 'platform (checkout always completes on Etsy, see CLAUDE.md)' };
}

// FAQPage structured data -- deliberately built from the exact same
// `entries` the faq section renders, never regenerated separately, so the
// JSON-LD can never drift from what's visibly on the page.
export function buildFaqJsonLd(entries) {
  if (!entries.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: entries.map(e => ({
      '@type': 'Question',
      name: e.question,
      acceptedAnswer: { '@type': 'Answer', text: e.answer },
    })),
  };
}

const DEFAULT_TOGGLES = {
  shopperFacts: true, productDetails: true, faq: true, priceLine: true,
  buyLink: true, whoMakesIt: true, waysToPay: true, availability: true,
};

// Splices the deterministic sections into an AI-authored page plan, just
// before its final_cta (pageStoryGenerator.js's validatePagePlan already
// guarantees the plan ends with exactly one final_cta section). Each
// section is skipped individually -- both when its toggle is off and when
// it would have had nothing to show (e.g. no shipping/returns/materials
// data at all) -- rather than rendering an empty or all-blank section.
export function applyDeterministicSections(pagePlan, { facts, priceLineFact, buyLinkFact, whoMakesItFact, availabilityFact, toggles = {} } = {}) {
  const on = { ...DEFAULT_TOGGLES, ...toggles };
  const inserted = [];

  if (on.priceLine && priceLineFact) {
    inserted.push({ type: 'price_line', priceLineFact });
  }

  if (on.buyLink && buyLinkFact) {
    inserted.push({ type: 'buy_link', buyLinkFact });
  }

  if (on.availability && availabilityFact) {
    inserted.push({ type: 'availability', availabilityFact });
  }

  if (on.shopperFacts && (facts.shipping || facts.processingTime || facts.returnPolicy || facts.lastUpdated)) {
    inserted.push({ type: 'shopper_facts', facts });
  }

  if (on.productDetails) {
    const items = buildProductDetailsItems(facts);
    if (items.length) inserted.push({ type: 'product_details', items, headline: null });
  }

  if (on.whoMakesIt && whoMakesItFact) {
    inserted.push({ type: 'who_makes_it', whoMakesItFact });
  }

  if (on.waysToPay) {
    const waysToPayFact = buildWaysToPayFact();
    if (waysToPayFact) inserted.push({ type: 'ways_to_pay', waysToPayFact });
  }

  let faqJsonLd = null;
  if (on.faq) {
    const entries = buildFaqEntries(facts, priceLineFact, availabilityFact);
    if (entries.length >= 1) {
      inserted.push({ type: 'faq', entries });
      faqJsonLd = buildFaqJsonLd(entries);
    }
  }

  const sections = [...pagePlan.sections];
  const finalCta = sections.pop(); // validatePagePlan guarantees this is the final_cta section
  return { ...pagePlan, sections: [...sections, ...inserted, finalCta], faqJsonLd };
}
