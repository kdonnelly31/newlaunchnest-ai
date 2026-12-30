import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractListingFacts,
  buildPriceLineFact,
  buildFaqEntries,
  buildProductDetailsItems,
  buildFaqJsonLd,
  applyDeterministicSections,
  moneyToDecimal,
  buildBuyLinkFact,
  buildWhoMakesItFact,
  buildWaysToPayFact,
  buildAvailabilityFact,
  formatSellerDate,
  applyHomepageCtaOverride,
  resolveBuyerFacingPrice,
  DEFAULT_TIMEZONE,
} from './listingFacts.js';

function baseListing(overrides = {}) {
  return {
    materials: [],
    has_variations: false,
    is_personalizable: false,
    ...overrides,
  };
}

// --- moneyToDecimal ---

test('moneyToDecimal: converts an Etsy Money object to a decimal string', () => {
  assert.equal(moneyToDecimal({ amount: 2400, divisor: 100, currency_code: 'USD' }), '24.00');
});

test('moneyToDecimal: returns null for a missing amount', () => {
  assert.equal(moneyToDecimal(null), null);
  assert.equal(moneyToDecimal({}), null);
});

// --- extractListingFacts ---

test('extractListingFacts: omits shipping when no shipping profile was found', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.shipping, null);
});

test('extractListingFacts: reads shipping cost from the primary destination', () => {
  const shippingProfile = { shipping_profile_destinations: [{ primary_cost: { amount: 500, divisor: 100, currency_code: 'USD' } }] };
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile, returnPolicy: null, inventory: null });
  assert.equal(facts.shipping.cost, '5.00');
  assert.equal(facts.shipping.isFree, false);
});

test('extractListingFacts: marks $0 shipping as free', () => {
  const shippingProfile = { shipping_profile_destinations: [{ primary_cost: { amount: 0, divisor: 100, currency_code: 'USD' } }] };
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile, returnPolicy: null, inventory: null });
  assert.equal(facts.shipping.isFree, true);
});

test('extractListingFacts: omits processing time when either bound is missing', () => {
  const facts = extractListingFacts({ listing: baseListing({ processing_min: 2 }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.processingTime, null);
});

test('extractListingFacts: formats a processing time range', () => {
  const facts = extractListingFacts({ listing: baseListing({ processing_min: 1, processing_max: 3 }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.processingTime.text, 'Ships in 1-3 business days');
});

test('extractListingFacts: formats a single-day processing time without a range', () => {
  const facts = extractListingFacts({ listing: baseListing({ processing_min: 1, processing_max: 1 }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.processingTime.text, 'Ships in 1 business day');
});

test('extractListingFacts: omits return policy when none was found', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.returnPolicy, null);
});

test('extractListingFacts: reads accepts_returns/accepts_exchanges/return_deadline', () => {
  const returnPolicy = { accepts_returns: true, accepts_exchanges: false, return_deadline: 30 };
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy, inventory: null });
  assert.equal(facts.returnPolicy.acceptsReturns, true);
  assert.equal(facts.returnPolicy.acceptsExchanges, false);
  assert.equal(facts.returnPolicy.windowDays, 30);
});

test('extractListingFacts: always leaves whatsIncluded null -- no Etsy field backs it', () => {
  const facts = extractListingFacts({ listing: baseListing({ description: 'Includes a box and a card' }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.whatsIncluded, null);
});

test('extractListingFacts: omits materials when the listing has none', () => {
  const facts = extractListingFacts({ listing: baseListing({ materials: [] }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.materials, null);
});

test('extractListingFacts: reads materials verbatim from the listing', () => {
  const facts = extractListingFacts({ listing: baseListing({ materials: ['Sterling silver', 'Freshwater pearl'] }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.deepEqual(facts.materials.values, ['Sterling silver', 'Freshwater pearl']);
});

test('extractListingFacts: omits dimensions when all three are missing', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.dimensions, null);
});

test('extractListingFacts: includes dimensions when at least one axis is present', () => {
  const facts = extractListingFacts({ listing: baseListing({ item_length: 10, item_dimensions_unit: 'in' }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.dimensions.length, 10);
  assert.equal(facts.dimensions.width, null);
});

test('extractListingFacts: omits options when the listing has no variations', () => {
  const inventory = { products: [{ property_values: [{ property_name: 'Color', values: ['Red'] }] }] };
  const facts = extractListingFacts({ listing: baseListing({ has_variations: false }), shippingProfile: null, returnPolicy: null, inventory });
  assert.equal(facts.options, null);
});

test('extractListingFacts: de-duplicates option values across product combinations', () => {
  const inventory = {
    products: [
      { property_values: [{ property_name: 'Color', values: ['Red'] }] },
      { property_values: [{ property_name: 'Color', values: ['Red'] }, { property_name: 'Size', values: ['Large'] }] },
    ],
  };
  const facts = extractListingFacts({ listing: baseListing({ has_variations: true }), shippingProfile: null, returnPolicy: null, inventory });
  const color = facts.options.values.find(v => v.name === 'Color');
  assert.deepEqual(color.values, ['Red']);
});

test('extractListingFacts: omits personalization when the listing does not support it', () => {
  const facts = extractListingFacts({ listing: baseListing({ is_personalizable: false }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.personalization, null);
});

test('extractListingFacts: reads personalization instructions verbatim', () => {
  const facts = extractListingFacts({
    listing: baseListing({ is_personalizable: true, personalization_is_required: true, personalization_instructions: 'Enter the name exactly as it should appear.' }),
    shippingProfile: null, returnPolicy: null, inventory: null,
  });
  assert.equal(facts.personalization.required, true);
  assert.equal(facts.personalization.instructions, 'Enter the name exactly as it should appear.');
});

test('extractListingFacts: derives lastUpdated from last_modified_timestamp, not the current time', () => {
  const facts = extractListingFacts({ listing: baseListing({ last_modified_timestamp: 1700000000 }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.lastUpdated.iso, new Date(1700000000 * 1000).toISOString());
});

test('extractListingFacts: formats lastUpdated in the given timezone, not the server default', () => {
  // 1700000000s UTC = Nov 14, 2023 10:13:20pm UTC -- still Nov 14 in New York
  // (5 hours behind) but already into Nov 15 in, say, Tokyo. Picking a
  // timezone where the calendar day actually differs from UTC is the only
  // way this test would catch a formatter that silently ignored `timezone`.
  const facts = extractListingFacts({
    listing: baseListing({ last_modified_timestamp: 1700000000 }),
    shippingProfile: null, returnPolicy: null, inventory: null,
    timezone: 'Asia/Tokyo',
  });
  assert.equal(facts.lastUpdated.formatted, 'November 15, 2023');
});

test('extractListingFacts: defaults to DEFAULT_TIMEZONE when no timezone is given', () => {
  const facts = extractListingFacts({ listing: baseListing({ last_modified_timestamp: 1700000000 }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.lastUpdated.formatted, formatSellerDate(facts.lastUpdated.iso, DEFAULT_TIMEZONE));
});

test('extractListingFacts: reads the listing title verbatim', () => {
  const facts = extractListingFacts({ listing: baseListing({ title: 'Hand-Thrown Stoneware Mug' }), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.title.value, 'Hand-Thrown Stoneware Mug');
  assert.equal(facts.title.source, 'listing.title');
});

test('extractListingFacts: omits title when the listing has none', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.equal(facts.title, null);
});

// --- buildPriceLineFact ---

test('buildPriceLineFact: returns null when there is no price at all', () => {
  assert.equal(buildPriceLineFact({ price: null, originalPrice: null, currencyCode: 'USD' }), null);
});

test('buildPriceLineFact: never claims a discount when originalPrice is not set', () => {
  const fact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  assert.equal(fact.hasDiscount, false);
});

test('buildPriceLineFact: reflects a discount only when originalPrice is present', () => {
  const fact = buildPriceLineFact({ price: '18.00', originalPrice: '24.00', currencyCode: 'USD' });
  assert.equal(fact.hasDiscount, true);
  assert.equal(fact.originalPrice, '24.00');
});

// 1700000000 and 1798779599 are both fixed points in time -- real "now"
// will eventually overtake either of them, so every test below that isn't
// specifically testing the auto-hide-once-passed behavior pins `now` to a
// moment before its epoch, rather than relying on whenever the suite
// happens to run.
const BEFORE_BOTH_EPOCHS = () => 1699999999000;

test('buildPriceLineFact: includes saleEndsAt only alongside an actual discount', () => {
  const fact = buildPriceLineFact({ price: '18.00', originalPrice: '24.00', currencyCode: 'USD', saleEndsAt: 1798779599, now: BEFORE_BOTH_EPOCHS });
  assert.equal(fact.saleEndsAt.iso, new Date(1798779599 * 1000).toISOString());
  assert.equal(fact.saleEndsAt.source, 'buyer_price.discount_end_epoch');
});

test('buildPriceLineFact: never shows a sale-ends date when there is no discount, even if a value was passed', () => {
  const fact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD', saleEndsAt: 1798779599, now: BEFORE_BOTH_EPOCHS });
  assert.equal(fact.saleEndsAt, null);
});

test('buildPriceLineFact: omits saleEndsAt when there is a discount but no end date on file', () => {
  const fact = buildPriceLineFact({ price: '18.00', originalPrice: '24.00', currencyCode: 'USD', saleEndsAt: null, now: BEFORE_BOTH_EPOCHS });
  assert.equal(fact.saleEndsAt, null);
});

test('buildPriceLineFact: formats saleEndsAt in the given timezone, not the server default', () => {
  const fact = buildPriceLineFact({ price: '18.00', originalPrice: '24.00', currencyCode: 'USD', saleEndsAt: 1700000000, timezone: 'Asia/Tokyo', now: BEFORE_BOTH_EPOCHS });
  assert.equal(fact.saleEndsAt.formatted, 'November 15, 2023');
});

test('buildPriceLineFact: formats dateOnly as a seller-timezone-correct YYYY-MM-DD for priceValidUntil', () => {
  // UTC date for this epoch is 2027-01-01 -- taking the date straight off
  // the ISO string instead of converting to the seller's timezone first
  // would silently reintroduce the Jan-1-vs-Dec-31 bug this field exists to
  // prevent (see server.js's priceValidUntil usage).
  const fact = buildPriceLineFact({ price: '18.00', originalPrice: '24.00', currencyCode: 'USD', saleEndsAt: 1798779599, now: BEFORE_BOTH_EPOCHS });
  assert.equal(fact.saleEndsAt.dateOnly, '2026-12-31');
});

test('buildPriceLineFact: hides a sale-ends date that has already passed, even if the caller still reports a discount', () => {
  const fact = buildPriceLineFact({
    price: '18.00', originalPrice: '24.00', currencyCode: 'USD', saleEndsAt: 1700000000,
    now: () => 1700000001000, // 1 second after the sale's own end time
  });
  assert.equal(fact.saleEndsAt, null, 'a past sale-end date must never be shown, independent of hasDiscount');
});

test('buildPriceLineFact: still shows a sale-ends date that has not yet passed', () => {
  const fact = buildPriceLineFact({
    price: '18.00', originalPrice: '24.00', currencyCode: 'USD', saleEndsAt: 1700000000,
    now: () => 1699999999000, // 1 second before the sale's own end time
  });
  assert.ok(fact.saleEndsAt, 'a still-active sale-end date must still be shown');
});

// --- buildAvailabilityFact ---

test('buildAvailabilityFact: returns null for a null listing', () => {
  assert.equal(buildAvailabilityFact(null), null);
});

test('buildAvailabilityFact: a physical listing in stock reads "In stock."', () => {
  const fact = buildAvailabilityFact({ listing_type: 'physical', state: 'active', quantity: 5 });
  assert.equal(fact.text, 'In stock.');
  assert.equal(fact.schemaAvailability, 'https://schema.org/InStock');
  assert.equal(fact.isDigital, false);
});

test('buildAvailabilityFact: a physical listing with zero quantity reads "Currently out of stock."', () => {
  const fact = buildAvailabilityFact({ listing_type: 'physical', state: 'active', quantity: 0 });
  assert.equal(fact.text, 'Currently out of stock.');
  assert.equal(fact.schemaAvailability, 'https://schema.org/OutOfStock');
});

test('buildAvailabilityFact: a deactivated listing is never "in stock" regardless of quantity', () => {
  const fact = buildAvailabilityFact({ listing_type: 'physical', state: 'inactive', quantity: 50 });
  assert.equal(fact.isAvailable, false);
});

test('buildAvailabilityFact: a digital download in stock reads the digital-specific line, not "In stock."', () => {
  const fact = buildAvailabilityFact({ listing_type: 'download', state: 'active', quantity: 999 });
  assert.equal(fact.text, 'Instant digital download — available now.');
  assert.equal(fact.isDigital, true);
});

test('buildAvailabilityFact: never claims a digital download is "always available" when it genuinely is not', () => {
  const fact = buildAvailabilityFact({ listing_type: 'download', state: 'inactive', quantity: 999 });
  assert.equal(fact.text, 'This digital download is currently unavailable.');
  assert.equal(fact.schemaAvailability, 'https://schema.org/OutOfStock');
});

test('buildAvailabilityFact: prefers listing.availability (live-checked) over raw state/quantity when both exist', () => {
  const fact = buildAvailabilityFact({ listing_type: 'physical', state: 'active', quantity: 5, availability: { isAvailable: false, reason: 'sold_out' } });
  assert.equal(fact.isAvailable, false, 'the live availability check overrides the frozen state/quantity fields');
});

// --- buildFaqEntries ---

test('buildFaqEntries: produces no entries when there are no facts at all', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.deepEqual(buildFaqEntries(facts, null), []);
});

test('buildFaqEntries: one entry per present fact, in a fixed order', () => {
  const facts = extractListingFacts({
    listing: baseListing({ processing_min: 2, processing_max: 2, materials: ['Cotton'] }),
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: { amount: 0, divisor: 100, currency_code: 'USD' } }] },
    returnPolicy: { accepts_returns: true, accepts_exchanges: true, return_deadline: 14 },
    inventory: null,
  });
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const availabilityFact = buildAvailabilityFact({ listing_type: 'physical', state: 'active', quantity: 3 });
  const entries = buildFaqEntries(facts, priceLineFact, availabilityFact);
  assert.deepEqual(entries.map(e => e.question), [
    'How much does it cost?',
    'Is this available now?',
    'What does shipping cost?',
    'How long until it ships?',
    'What is the return policy?',
    'What is it made of?',
  ]);
});

test('buildFaqEntries: a digital download always answers "cannot be returned", even if the shop\'s on-file return policy says it accepts returns', () => {
  const facts = extractListingFacts({
    listing: baseListing(),
    shippingProfile: null,
    returnPolicy: { accepts_returns: true, accepts_exchanges: true, return_deadline: 30 },
    inventory: null,
  });
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const availabilityFact = buildAvailabilityFact({ listing_type: 'download', state: 'active', quantity: 999 });
  const entries = buildFaqEntries(facts, priceLineFact, availabilityFact);
  const returnEntry = entries.find(e => e.question === 'What is the return policy?');
  assert.equal(returnEntry.answer, 'This item cannot be returned or exchanged.');
});

test('buildFaqEntries: a digital download gets the "cannot be returned" answer even with no return policy on file at all', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const availabilityFact = buildAvailabilityFact({ listing_type: 'download', state: 'active', quantity: 999 });
  const entries = buildFaqEntries(facts, priceLineFact, availabilityFact);
  const returnEntry = entries.find(e => e.question === 'What is the return policy?');
  assert.equal(returnEntry.answer, 'This item cannot be returned or exchanged.');
});

test('buildFaqEntries: a physical item with no return policy on file still gets no return-policy question (unchanged)', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const availabilityFact = buildAvailabilityFact({ listing_type: 'physical', state: 'active', quantity: 3 });
  const entries = buildFaqEntries(facts, priceLineFact, availabilityFact);
  assert.ok(!entries.some(e => e.question === 'What is the return policy?'));
});

test('buildFaqEntries: omits the availability question entirely when no availabilityFact is given', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const entries = buildFaqEntries(facts, priceLineFact, null);
  assert.ok(!entries.some(e => e.question === 'Is this available now?'));
});

test('buildFaqEntries: includes the sale-end date in the price answer when there is one', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const priceLineFact = buildPriceLineFact({ price: '18.00', originalPrice: '24.00', currencyCode: 'USD', saleEndsAt: 1700000000, now: BEFORE_BOTH_EPOCHS });
  const [entry] = buildFaqEntries(facts, priceLineFact);
  assert.equal(entry.answer, `It's on sale for $18.00 (regularly $24.00) through ${priceLineFact.saleEndsAt.formatted}.`);
});

test('buildFaqEntries: states no discount plainly when there is none', () => {
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const [entry] = buildFaqEntries(facts, priceLineFact);
  assert.equal(entry.answer, '$24.00.');
});

test('buildFaqEntries: caps at 6 entries', () => {
  const facts = extractListingFacts({
    listing: baseListing({
      processing_min: 1, processing_max: 1, materials: ['Cotton'],
      is_personalizable: true, personalization_instructions: 'Say it nice.',
    }),
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: { amount: 500, divisor: 100, currency_code: 'USD' } }] },
    returnPolicy: { accepts_returns: true, accepts_exchanges: false, return_deadline: 30 },
    inventory: { products: [{ property_values: [{ property_name: 'Color', values: ['Red', 'Blue'] }] }] },
  });
  facts.options = { values: [{ name: 'Color', values: ['Red', 'Blue'] }], source: 'x' }; // force options present alongside everything else
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  assert.ok(buildFaqEntries(facts, priceLineFact).length <= 6);
});

// --- buildProductDetailsItems ---

test('buildProductDetailsItems: returns no items when there are no facts to show', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  assert.deepEqual(buildProductDetailsItems(facts), []);
});

test('buildProductDetailsItems: builds one label/value row per available fact', () => {
  const facts = extractListingFacts({
    listing: baseListing({ materials: ['Cotton'], item_length: 10, item_width: 5, item_dimensions_unit: 'in' }),
    shippingProfile: null, returnPolicy: null, inventory: null,
  });
  const items = buildProductDetailsItems(facts);
  assert.deepEqual(items, [
    { label: 'Materials', value: 'Cotton' },
    { label: 'Dimensions', value: '10 x 5 in' },
  ]);
});

test('buildProductDetailsItems: puts the verbatim Title row first, when the listing has a title', () => {
  const facts = extractListingFacts({
    listing: baseListing({ title: 'Hand-Thrown Stoneware Mug', materials: ['Stoneware'] }),
    shippingProfile: null, returnPolicy: null, inventory: null,
  });
  const items = buildProductDetailsItems(facts);
  assert.deepEqual(items[0], { label: 'Title', value: 'Hand-Thrown Stoneware Mug' });
});

// --- buildFaqJsonLd ---

test('buildFaqJsonLd: returns null for an empty FAQ', () => {
  assert.equal(buildFaqJsonLd([]), null);
});

test('buildFaqJsonLd: mirrors the rendered question/answer text exactly', () => {
  const entries = [{ question: 'How much does it cost?', answer: '$24.00.', source: 'x' }];
  const jsonLd = buildFaqJsonLd(entries);
  assert.equal(jsonLd['@type'], 'FAQPage');
  assert.equal(jsonLd.mainEntity[0].name, 'How much does it cost?');
  assert.equal(jsonLd.mainEntity[0].acceptedAnswer.text, '$24.00.');
});

// --- applyDeterministicSections ---

function minimalPagePlan() {
  return {
    sections: [
      { type: 'hero', headline: 'A Mug Worth Waking Up For' },
      { type: 'final_cta', headline: 'Ready to make it yours?' },
    ],
  };
}

test('applyDeterministicSections: inserts sections before final_cta, never after', () => {
  const facts = extractListingFacts({
    listing: baseListing({ materials: ['Cotton'] }),
    shippingProfile: null, returnPolicy: null, inventory: null,
  });
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact });
  assert.equal(result.sections.at(-1).type, 'final_cta');
  assert.equal(result.sections[0].type, 'hero');
});

test('applyDeterministicSections: omits a section with nothing to show, even when toggled on', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact: null });
  assert.ok(!result.sections.some(s => s.type === 'price_line'));
  assert.ok(!result.sections.some(s => s.type === 'shopper_facts'));
  assert.ok(!result.sections.some(s => s.type === 'product_details'));
  assert.ok(!result.sections.some(s => s.type === 'faq'));
});

test('applyDeterministicSections: a toggle set to false always omits that section, even with facts available', () => {
  const facts = extractListingFacts({
    listing: baseListing({ materials: ['Cotton'] }),
    shippingProfile: null, returnPolicy: null, inventory: null,
  });
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact, toggles: { priceLine: false } });
  assert.ok(!result.sections.some(s => s.type === 'price_line'));
  assert.ok(result.sections.some(s => s.type === 'product_details')); // other toggles stay on by default
});

test('applyDeterministicSections: carries the FAQ JSON-LD alongside the plan', () => {
  const facts = extractListingFacts({
    listing: baseListing({ materials: ['Cotton'] }),
    shippingProfile: null, returnPolicy: null, inventory: null,
  });
  const priceLineFact = buildPriceLineFact({ price: '24.00', originalPrice: null, currencyCode: 'USD' });
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact });
  assert.equal(result.faqJsonLd['@type'], 'FAQPage');
});

test('applyDeterministicSections: inserts buy_link and who_makes_it when their facts are present', () => {
  const listing = baseListing({ url: 'https://etsy.com/listing/1', who_made: 'i_did', shop: { shop_name: 'Modiva' } });
  const facts = extractListingFacts({ listing, shippingProfile: null, returnPolicy: null, inventory: null });
  const buyLinkFact = buildBuyLinkFact(listing);
  const whoMakesItFact = buildWhoMakesItFact(listing, null);
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact: null, buyLinkFact, whoMakesItFact });
  assert.ok(result.sections.some(s => s.type === 'buy_link'));
  assert.ok(result.sections.some(s => s.type === 'who_makes_it'));
});

test('applyDeterministicSections: inserts ways_to_pay by default -- it is a fixed fact, not listing-dependent', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact: null });
  assert.ok(result.sections.some(s => s.type === 'ways_to_pay'));
});

test('applyDeterministicSections: inserts availability when the fact is present', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const availabilityFact = buildAvailabilityFact({ listing_type: 'physical', state: 'active', quantity: 3 });
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact: null, availabilityFact });
  assert.ok(result.sections.some(s => s.type === 'availability'));
});

test('applyDeterministicSections: a toggle set to false omits availability even when the fact is present', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const availabilityFact = buildAvailabilityFact({ listing_type: 'physical', state: 'active', quantity: 3 });
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact: null, availabilityFact, toggles: { availability: false } });
  assert.ok(!result.sections.some(s => s.type === 'availability'));
});

test('applyDeterministicSections: a toggle set to false still omits ways_to_pay even though it is otherwise always present', () => {
  const facts = extractListingFacts({ listing: baseListing(), shippingProfile: null, returnPolicy: null, inventory: null });
  const result = applyDeterministicSections(minimalPagePlan(), { facts, priceLineFact: null, toggles: { waysToPay: false } });
  assert.ok(!result.sections.some(s => s.type === 'ways_to_pay'));
});

// --- buildBuyLinkFact ---

test('buildBuyLinkFact: points at the listing URL and labels it "Buy on Etsy" when no availability info exists yet (creation time)', () => {
  const fact = buildBuyLinkFact({ url: 'https://etsy.com/listing/1' });
  assert.equal(fact.url, 'https://etsy.com/listing/1');
  assert.equal(fact.label, 'Buy on Etsy');
  assert.equal(fact.source, 'listing.url');
});

test('buildBuyLinkFact: falls back to the shop URL and an honest label when the listing is unavailable', () => {
  const fact = buildBuyLinkFact({
    url: 'https://etsy.com/listing/1',
    shop: { url: 'https://etsy.com/shop/Modiva' },
    availability: { isAvailable: false, reason: 'sold_out' },
  });
  assert.equal(fact.url, 'https://etsy.com/shop/Modiva');
  assert.equal(fact.label, 'Sold Out');
});

test('buildBuyLinkFact: still points at the listing URL when availability says it IS available', () => {
  const fact = buildBuyLinkFact({ url: 'https://etsy.com/listing/1', availability: { isAvailable: true, reason: null } });
  assert.equal(fact.url, 'https://etsy.com/listing/1');
  assert.equal(fact.label, 'Buy on Etsy');
});

test('buildBuyLinkFact: returns null when there is no URL at all', () => {
  assert.equal(buildBuyLinkFact({}), null);
});

// --- applyHomepageCtaOverride ---

test('applyHomepageCtaOverride: leaves the listing unchanged when it is available', () => {
  const listing = { url: 'https://etsy.com/listing/1', availability: { isAvailable: true, reason: null } };
  assert.equal(applyHomepageCtaOverride(listing, 999, { state: 'active' }), listing);
});

test('applyHomepageCtaOverride: leaves the listing unchanged when there is no ctaListingId', () => {
  const listing = { url: 'https://etsy.com/listing/1', availability: { isAvailable: false, reason: 'deactivated' } };
  assert.equal(applyHomepageCtaOverride(listing, null, null), listing);
});

test('applyHomepageCtaOverride: leaves the listing unchanged when the replacement is not active', () => {
  const listing = { url: 'https://etsy.com/listing/1', availability: { isAvailable: false, reason: 'deactivated' } };
  assert.equal(applyHomepageCtaOverride(listing, 999, { state: 'draft' }), listing);
});

test('applyHomepageCtaOverride: leaves the listing unchanged when the replacement lookup failed (null)', () => {
  const listing = { url: 'https://etsy.com/listing/1', availability: { isAvailable: false, reason: 'deactivated' } };
  assert.equal(applyHomepageCtaOverride(listing, 999, null), listing);
});

test('applyHomepageCtaOverride: points the unavailable listing at the active replacement, marked available', () => {
  const listing = { url: 'https://etsy.com/listing/1', availability: { isAvailable: false, reason: 'deactivated' } };
  const result = applyHomepageCtaOverride(listing, 999, { state: 'active' });
  assert.equal(result.url, 'https://www.etsy.com/listing/999');
  assert.deepEqual(result.availability, { isAvailable: true, reason: null });
});

// --- resolveBuyerFacingPrice ---
// Fixture shapes below mirror the real Etsy response confirmed live against
// a real INR listing (batch endpoint, includes=BuyerPrice&currency=USD).

function usdMoney(amount) {
  return { amount, divisor: 100, currency_code: 'USD' };
}

test('resolveBuyerFacingPrice: no discount -- USD-converted base_price, no original price', () => {
  const buyerPrice = { has_discount: false, base_price: usdMoney(11152) };
  const result = resolveBuyerFacingPrice({ price: { amount: 999900, divisor: 100, currency_code: 'INR' } }, buyerPrice);
  assert.equal(result.price, '111.52');
  assert.equal(result.originalPrice, null);
  assert.equal(result.currencyCode, 'USD');
  assert.equal(result.saleEndsAt, null);
  assert.deepEqual(result.regularMoney, usdMoney(11152));
});

test('resolveBuyerFacingPrice: active discount -- sale price, original price, and sale end all in USD', () => {
  const buyerPrice = {
    has_discount: true,
    base_price: usdMoney(11152),
    original_price: usdMoney(11152),
    discounted_price: usdMoney(8364),
    discount_end_epoch: 1798741799,
  };
  const result = resolveBuyerFacingPrice({ price: { amount: 999900, divisor: 100, currency_code: 'INR' } }, buyerPrice);
  assert.equal(result.price, '83.64');
  assert.equal(result.originalPrice, '111.52');
  assert.equal(result.currencyCode, 'USD');
  assert.equal(result.saleEndsAt, 1798741799);
});

test('resolveBuyerFacingPrice: falls back to the listing\'s own (native-currency) price when buyerPrice is entirely missing', () => {
  const result = resolveBuyerFacingPrice({ price: { amount: 999900, divisor: 100, currency_code: 'INR' } }, null);
  assert.equal(result.price, '9999.00');
  assert.equal(result.currencyCode, 'INR');
  assert.equal(result.originalPrice, null);
  assert.deepEqual(result.regularMoney, { amount: 999900, divisor: 100, currency_code: 'INR' });
});

test('resolveBuyerFacingPrice: has_discount true but no discounted_price is NOT treated as on sale', () => {
  const buyerPrice = { has_discount: true, base_price: usdMoney(2000), discounted_price: null };
  const result = resolveBuyerFacingPrice({ price: { amount: 2000, divisor: 100, currency_code: 'USD' } }, buyerPrice);
  assert.equal(result.price, '20.00');
  assert.equal(result.originalPrice, null);
  assert.equal(result.saleEndsAt, null);
});

test('resolveBuyerFacingPrice: returns nulls when neither buyerPrice nor listing.price exist', () => {
  const result = resolveBuyerFacingPrice({}, null);
  assert.equal(result.price, null);
  assert.equal(result.currencyCode, null);
  assert.equal(result.regularMoney, null);
});

// --- buildWhoMakesItFact ---

test('buildWhoMakesItFact: returns null with no who_made and no origin country', () => {
  assert.equal(buildWhoMakesItFact(baseListing(), null), null);
});

test('buildWhoMakesItFact: states who makes it from who_made + shop_name, sourced', () => {
  const fact = buildWhoMakesItFact(baseListing({ who_made: 'i_did', shop: { shop_name: 'Modiva' } }), null);
  assert.equal(fact.text, 'This item is made by Modiva.');
  assert.equal(fact.whoMadeSource, 'listing.who_made + listing.shop.shop_name');
  assert.equal(fact.originSource, null);
});

test('buildWhoMakesItFact: describes a collective distinctly from a solo maker', () => {
  const fact = buildWhoMakesItFact(baseListing({ who_made: 'collective', shop: { shop_name: 'Modiva' } }), null);
  assert.match(fact.text, /collective/);
});

test('buildWhoMakesItFact: describes a production partner honestly, without naming it as the shop', () => {
  const fact = buildWhoMakesItFact(baseListing({ who_made: 'someone_else', shop: { shop_name: 'Modiva' } }), null);
  assert.match(fact.text, /manufacturing partner/);
  assert.match(fact.text, /not by Modiva directly/);
});

test('buildWhoMakesItFact: omits the who-made sentence when who_made is unrecognized', () => {
  const fact = buildWhoMakesItFact(baseListing({ who_made: 'something_unexpected', shop: { shop_name: 'Modiva' } }), null);
  assert.equal(fact, null);
});

test('buildWhoMakesItFact: adds the US sentence only when origin_country_iso is US, read from the listing first', () => {
  const fact = buildWhoMakesItFact(baseListing({ origin_country_iso: 'US' }), { origin_country_iso: 'CA' });
  assert.equal(fact.text, 'Made and shipped from the US.');
  assert.equal(fact.originSource, 'listing.origin_country_iso');
});

test('buildWhoMakesItFact: falls back to the shipping profile\'s origin_country_iso when the listing has none', () => {
  const fact = buildWhoMakesItFact(baseListing(), { origin_country_iso: 'US' });
  assert.equal(fact.text, 'Made and shipped from the US.');
  assert.equal(fact.originSource, 'shipping_profile.origin_country_iso');
});

test('buildWhoMakesItFact: never claims US origin for a non-US country', () => {
  const fact = buildWhoMakesItFact(baseListing({ origin_country_iso: 'CA' }), null);
  assert.equal(fact, null);
});

test('buildWhoMakesItFact: combines both sentences, in order, when both facts are present', () => {
  const fact = buildWhoMakesItFact(baseListing({ who_made: 'i_did', shop: { shop_name: 'Modiva' }, origin_country_iso: 'US' }), null);
  assert.equal(fact.text, 'This item is made by Modiva. Made and shipped from the US.');
});

// --- buildWaysToPayFact ---

test('buildWaysToPayFact: states that checkout completes on Etsy -- a fixed platform fact, not a per-listing guess', () => {
  const fact = buildWaysToPayFact();
  assert.equal(fact.text, 'Payment is handled securely through Etsy at checkout.');
});

test('buildWaysToPayFact: never names specific payment methods -- those vary by buyer region and aren\'t knowable per listing', () => {
  const fact = buildWaysToPayFact();
  assert.doesNotMatch(fact.text, /visa|mastercard|paypal|card|klarna|afterpay/i);
});
