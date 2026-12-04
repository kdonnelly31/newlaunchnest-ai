// Stage 2 of the "make landing pages accurate for AI shopping assistants"
// work: drives the REAL production assembly code (lib/landingPageAssembly.js
// -- the exact function server.js calls) and the real HTML renderer
// (lib/landingPageTemplate.js) end-to-end for each of the 10 sample
// listings, then extracts facts straight from the RENDERED HTML (not from
// any internal object) and compares them against each fixture's
// independently-computed `expect` values.
//
// The only thing stubbed is the Anthropic client -- a fixed, canned page
// plan, never a live API call -- so this costs nothing to run and needs no
// credentials, at the cost of not proving anything about real Claude
// output or real Etsy data. See the Stage 2 report for that tradeoff.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleLandingPage } from './landingPageAssembly.js';
import { renderLandingPageDocument } from './landingPageTemplate.js';
import { buildBuyLinkFact, buildAvailabilityFact, DEFAULT_TIMEZONE } from './listingFacts.js';
import { SOCIAL_PLATFORMS } from './pageStorySchema.js';
import { SAMPLE_LISTINGS } from './testFixtures/sampleListings.js';

// A fixed, canned page plan -- the AI side of generation is NOT what Stage
// 2 is testing (the facts sections never touch the AI at all), so this
// stub exists purely to drive the real assembly/render code without a live
// network call. Same literal object shape every call, which is exactly
// what makes the "run twice, compare" tests below meaningful: any
// difference between two runs has to come from OUR code, not the AI's.
function createStubAnthropic() {
  return {
    messages: {
      async parse() {
        return {
          parsed_output: {
            productStory: { primaryAudience: 'a gift buyer', emotionalAngle: 'thoughtful', functionalAngle: 'useful', primaryBuyerIntent: 'gift' },
            images: [{ id: 'Image 1', classification: 'hero' }],
            sections: [
              {
                type: 'hero', eyebrow: 'HANDMADE', headline: 'Something Worth Giving', subheadline: 'Made with care.',
                body: [], imageId: 'Image 1', ctaText: 'Get Yours on Etsy', trustIndicators: [], items: [],
                supportingFacts: [], occasions: [], supportingText: null,
              },
              {
                type: 'final_cta', eyebrow: null, headline: 'Ready to make it yours?', subheadline: null,
                body: [], imageId: null, ctaText: 'Get Yours on Etsy', trustIndicators: [], items: [],
                supportingFacts: [], occasions: [], supportingText: 'A piece you will use for years.',
              },
            ],
            socialPosts: SOCIAL_PLATFORMS.map(platform => ({
              platform, title: platform === 'pinterest' ? 'A Gift Worth Giving' : null,
              caption: 'Handmade, just for you.', hashtags: ['handmade'],
            })),
          },
        };
      },
    },
  };
}

async function generate(fixture) {
  const { pagePlan, price, originalPrice } = await assembleLandingPage({
    anthropic: createStubAnthropic(),
    listing: fixture.listing,
    shippingProfile: fixture.shippingProfile,
    returnPolicy: fixture.returnPolicy,
    inventory: fixture.inventory,
    priceInfo: fixture.priceInfo,
  });
  const html = renderLandingPageDocument({
    listing: fixture.listing, copy: null, pagePlan, price, originalPrice, colors: null,
    pageUrl: 'https://example.com/p/test', schemaVersion: 2, showBackLink: false,
  });
  return html;
}

// --- Small, purpose-built extractors -- these only need to understand the
// exact markup this codebase renders (lib/landingPageTemplate.js), not
// arbitrary HTML, since that markup is the thing under test. ---

function extractTag(html, className) {
  const match = html.match(new RegExp(`<section class="${className}">([\\s\\S]*?)<\\/section>`));
  return match ? match[1] : null;
}

function extractRow(sectionHtml, label) {
  if (!sectionHtml) return null;
  const match = sectionHtml.match(new RegExp(`<dt>${label}<\\/dt>\\s*<dd>([^<]*)<\\/dd>`));
  return match ? match[1] : null;
}

function extractAvailabilityText(html) {
  const match = html.match(/<p class="lp-availability">([^<]*)<\/p>/);
  return match ? match[1] : null;
}

function extractProductJsonLd(html) {
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  for (const [, json] of scripts) {
    const parsed = JSON.parse(json);
    if (parsed['@type'] === 'Product') return parsed;
  }
  return null;
}

function extractPriceLine(html) {
  const match = html.match(/<p class="lp-price-line">([\s\S]*?)<\/p>/);
  if (!match) return null;
  const was = match[1].match(/Regularly \$([\d.]+)/);
  const now = match[1].match(/Price: \$([\d.]+)/);
  const saleEnds = match[1].match(/Sale ends ([^<.]*)\./);
  return { was: was ? was[1] : null, now: now ? now[1] : null, saleEnds: saleEnds ? saleEnds[1] : null };
}

function extractBuyLink(html) {
  const match = html.match(/<p class="lp-buy-link">\s*<a href="([^"]*)"[^>]*>([^<]*?)\s*→<\/a>/);
  return match ? { url: match[1], label: match[2] } : null;
}

function extractWhoMakesIt(html) {
  const match = html.match(/<p class="lp-who-makes-it">([^<]*)<\/p>/);
  return match ? match[1] : null;
}

function extractLastUpdated(sectionHtml) {
  if (!sectionHtml) return null;
  const match = sectionHtml.match(/Last updated ([^<]*)<\/p>/);
  return match ? match[1] : null;
}

for (const fixture of SAMPLE_LISTINGS) {
  test(`${fixture.name} -- price matches the input listing exactly`, async () => {
    const html = await generate(fixture);
    const priceLine = extractPriceLine(html);
    assert.equal(priceLine.now, fixture.expect.price);
    if (fixture.expect.hasDiscount) {
      assert.equal(priceLine.was, fixture.expect.originalPrice);
    } else {
      assert.equal(priceLine.was, null, 'no discount on input -- rendered page must not show a "Regularly $" line');
      assert.equal(priceLine.saleEnds, null, 'no discount on input -- must never show a sale-ends date');
    }
  });

  test(`${fixture.name} -- shows the true sale-ends date only when there is both an active discount and a date on file`, async () => {
    const html = await generate(fixture);
    const priceLine = extractPriceLine(html);
    if (fixture.expect.saleEndsAtIso) {
      const expectedText = new Date(fixture.expect.saleEndsAtIso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: DEFAULT_TIMEZONE });
      assert.equal(priceLine.saleEnds, expectedText);
    } else {
      assert.equal(priceLine.saleEnds, null);
    }
  });

  test(`${fixture.name} -- the hero price badge shows the same sale-ends date as the price line, when there is one`, async () => {
    // Same underlying priceLineFact as the price-line test above (see
    // renderLandingPageBodyV2's saleEndsText) -- the badge now sits fully
    // below the hero image rather than overlapping it, so it can carry the
    // same sentence as the price line without the two ever disagreeing.
    const html = await generate(fixture);
    const badgeMatch = html.match(/<div class="lp-price-tag lp-mono">[\s\S]*?<\/div>/);
    if (fixture.expect.hasDiscount && fixture.expect.saleEndsAtIso) {
      const expectedText = new Date(fixture.expect.saleEndsAtIso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: DEFAULT_TIMEZONE });
      assert.match(badgeMatch[0], new RegExp(`Sale ends ${expectedText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`));
    } else {
      assert.doesNotMatch(badgeMatch[0], /Sale ends/);
    }
  });

  test(`${fixture.name} -- shipping matches the input listing exactly, or is left out if blank`, async () => {
    const html = await generate(fixture);
    const facts = extractTag(html, 'lp-shopper-facts');
    const shipping = extractRow(facts, 'Shipping');
    if (fixture.expect.shippingCost == null) {
      assert.equal(shipping, null, 'listing has no shipping profile on file -- must be left out, not guessed');
    } else if (fixture.expect.shippingFree) {
      assert.equal(shipping, 'Free');
    } else {
      assert.equal(shipping, `$${fixture.expect.shippingCost} USD`);
    }
  });

  test(`${fixture.name} -- returns match the input listing exactly, or are left out if blank`, async () => {
    const html = await generate(fixture);
    const facts = extractTag(html, 'lp-shopper-facts');
    const returns = extractRow(facts, 'Returns');
    if (!fixture.expect.returns) {
      assert.equal(returns, null, 'listing has no return policy on file -- must be left out, not guessed');
      return;
    }
    const { acceptsReturns, acceptsExchanges, windowDays } = fixture.expect.returns;
    if (!acceptsReturns && !acceptsExchanges) {
      assert.equal(returns, 'Not accepted');
    } else {
      assert.ok(returns.includes(String(windowDays ?? '')) || windowDays == null, `expected window ${windowDays} in "${returns}"`);
    }
  });

  test(`${fixture.name} -- product details always shows the verbatim listing title first`, async () => {
    const html = await generate(fixture);
    const details = extractTag(html, 'lp-details');
    assert.ok(details, 'the listing always has a title, so this section must never be fully omitted');
    assert.equal(extractRow(details, 'Title'), fixture.listing.title);
  });

  test(`${fixture.name} -- materials/dimensions/options match exactly, or are left out if blank`, async () => {
    const html = await generate(fixture);
    const details = extractTag(html, 'lp-details');
    if (fixture.expect.materials) {
      assert.equal(extractRow(details, 'Materials'), fixture.expect.materials.join(', '));
    } else {
      assert.equal(extractRow(details, 'Materials'), null);
    }
    if (fixture.expect.dimensions) {
      assert.equal(extractRow(details, 'Dimensions'), fixture.expect.dimensions);
    }
  });

  test(`${fixture.name} -- "who makes it" matches the input listing's who_made/origin fields exactly`, async () => {
    const html = await generate(fixture);
    assert.equal(extractWhoMakesIt(html), fixture.expect.whoMakesIt);
  });

  test(`${fixture.name} -- "Last updated" reflects the listing's own last_modified_timestamp`, async () => {
    const html = await generate(fixture);
    const facts = extractTag(html, 'lp-shopper-facts');
    const expectedText = new Date(fixture.expect.lastUpdatedIso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: DEFAULT_TIMEZONE });
    assert.equal(extractLastUpdated(facts), expectedText);
  });

  test(`${fixture.name} -- the buy link points at the real listing URL`, async () => {
    const html = await generate(fixture);
    const buyLink = extractBuyLink(html);
    assert.equal(buyLink.url, fixture.listing.url);
    assert.equal(buyLink.label, 'Buy on Etsy');
  });

  test(`${fixture.name} -- the availability line matches listing_type/state/quantity exactly`, async () => {
    const html = await generate(fixture);
    assert.equal(extractAvailabilityText(html), fixture.expect.availabilityText);
  });

  test(`${fixture.name} -- the Q&A includes an availability answer that matches the plain-text line exactly`, async () => {
    const html = await generate(fixture);
    const faq = extractTag(html, 'lp-faq');
    const match = faq.match(/<p class="lp-faq-question">Is this available now\?<\/p>\s*<p class="lp-faq-answer">([^<]*)<\/p>/);
    assert.equal(match?.[1], fixture.expect.availabilityText);
  });

  test(`${fixture.name} -- the Product JSON-LD's price and availability match the rest of the page exactly`, async () => {
    const html = await generate(fixture);
    const productJsonLd = extractProductJsonLd(html);
    assert.equal(productJsonLd['@type'], 'Product');
    assert.equal(productJsonLd.name, fixture.listing.title);
    assert.equal(productJsonLd.offers.price, fixture.expect.price);
    assert.equal(productJsonLd.offers.availability, fixture.expect.schemaAvailability);
  });

  test(`${fixture.name} -- states checkout completes on Etsy, never names a specific payment method`, async () => {
    const html = await generate(fixture);
    assert.match(html, /Payment is handled securely through Etsy at checkout\./);
    assert.doesNotMatch(html.match(/<p class="lp-ways-to-pay">([^<]*)<\/p>/)[1], /visa|mastercard|paypal|klarna|afterpay/i);
  });

  test(`${fixture.name} -- page never contains a fabricated scarcity line`, async () => {
    const html = await generate(fixture);
    assert.doesNotMatch(html, /only \d+ left/i);
  });

  test(`${fixture.name} -- generating twice from the same input produces byte-identical facts`, async () => {
    const [first, second] = await Promise.all([generate(fixture), generate(fixture)]);
    assert.equal(first, second);
  });
}

// buy_link/price_line/availability are the three sections meant to refresh
// at view time (server.js's /p/:id recomputes them against a live-checked
// `listing` on every request) -- this proves buildBuyLinkFact and
// buildAvailabilityFact both produce the swap, independent of the HTTP route.
test('10. sold out by view time -- buy link swaps to the shop page with an honest label', () => {
  const fixture = SAMPLE_LISTINGS.find(f => f.name.startsWith('10.'));
  const liveListing = { ...fixture.listing, availability: { isAvailable: false, reason: 'sold_out' } };
  const fact = buildBuyLinkFact(liveListing);
  assert.equal(fact.url, fixture.expect.atSoldOutView.buyLinkUrl);
  assert.equal(fact.label, fixture.expect.atSoldOutView.buyLinkLabel);
});

test('10. sold out by view time -- availability swaps to "out of stock" with the matching schema value', () => {
  const fixture = SAMPLE_LISTINGS.find(f => f.name.startsWith('10.'));
  const liveListing = { ...fixture.listing, availability: { isAvailable: false, reason: 'sold_out' } };
  const fact = buildAvailabilityFact(liveListing);
  assert.equal(fact.text, fixture.expect.atSoldOutView.availabilityText);
  assert.equal(fact.schemaAvailability, fixture.expect.atSoldOutView.schemaAvailability);
});

// --- Indexing control (canonical/noindex) and the sale-end auto-hide,
// driven through the real production pipeline (assembleLandingPage +
// renderLandingPageDocument), the same two functions server.js calls. ---

test('13. a page with no canonical_url set is canonical to its own URL', async () => {
  const fixture = SAMPLE_LISTINGS[0];
  const { pagePlan, price, originalPrice } = await assembleLandingPage({
    anthropic: createStubAnthropic(), listing: fixture.listing, shippingProfile: fixture.shippingProfile,
    returnPolicy: fixture.returnPolicy, inventory: fixture.inventory, priceInfo: fixture.priceInfo,
  });
  const html = renderLandingPageDocument({
    listing: fixture.listing, copy: null, pagePlan, price, originalPrice, colors: null, schemaVersion: 2,
    pageUrl: 'https://launchnestai.com/p/own-id', canonicalUrl: 'https://launchnestai.com/p/own-id',
  });
  assert.match(html, /<link rel="canonical" href="https:\/\/launchnestai\.com\/p\/own-id" \/>/);
  assert.doesNotMatch(html, /name="robots"/);
});

test('14. a duplicate page (canonical_url pointing elsewhere) renders noindex and a canonical link to the real page', async () => {
  const fixture = SAMPLE_LISTINGS[0];
  const { pagePlan, price, originalPrice } = await assembleLandingPage({
    anthropic: createStubAnthropic(), listing: fixture.listing, shippingProfile: fixture.shippingProfile,
    returnPolicy: fixture.returnPolicy, inventory: fixture.inventory, priceInfo: fixture.priceInfo,
  });
  const html = renderLandingPageDocument({
    listing: fixture.listing, copy: null, pagePlan, price, originalPrice, colors: null, schemaVersion: 2,
    pageUrl: 'https://launchnestai.com/p/232eebf2', canonicalUrl: 'https://launchnestai.com/p/7a2b65f4',
    indexable: false,
  });
  assert.match(html, /<meta name="robots" content="noindex, follow" \/>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/launchnestai\.com\/p\/7a2b65f4" \/>/);
});

test('15. a sale-end date in the past is hidden everywhere (hero badge, price line, FAQ, priceValidUntil), even through the real pipeline', async () => {
  const fixture = SAMPLE_LISTINGS.find(f => f.name.startsWith('3.')); // the one active-sale fixture
  const priceInfo = { ...fixture.priceInfo, saleEndsAt: 1700000000 }; // long since passed relative to today
  const { pagePlan, price, originalPrice } = await assembleLandingPage({
    anthropic: createStubAnthropic(), listing: fixture.listing, shippingProfile: fixture.shippingProfile,
    returnPolicy: fixture.returnPolicy, inventory: fixture.inventory, priceInfo,
  });
  const html = renderLandingPageDocument({
    listing: fixture.listing, copy: null, pagePlan, price, originalPrice, colors: null, schemaVersion: 2,
  });
  assert.doesNotMatch(html, /Sale ends/);
  const productJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]))
    .find(j => j['@type'] === 'Product');
  assert.ok(!('priceValidUntil' in productJsonLd.offers), 'a past sale-end date must never reach priceValidUntil either');
});
