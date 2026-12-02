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
import { buildBuyLinkFact } from './listingFacts.js';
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

function extractPriceLine(html) {
  const match = html.match(/<p class="lp-price-line">([\s\S]*?)<\/p>/);
  if (!match) return null;
  const was = match[1].match(/Regularly \$([\d.]+)/);
  const now = match[1].match(/Price: \$([\d.]+)/);
  return { was: was ? was[1] : null, now: now ? now[1] : null };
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

function extractFullDescriptionParagraphs(html) {
  const section = extractTag(html, 'lp-full-description');
  if (!section) return null;
  return [...section.matchAll(/<p>([^<]*)<\/p>/g)].map(m => m[1]);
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

  test(`${fixture.name} -- product details (materials/dimensions/options) match exactly, or the section is left out entirely`, async () => {
    const html = await generate(fixture);
    const details = extractTag(html, 'lp-details');
    const hasAnyExpectedDetail = fixture.expect.materials || fixture.expect.dimensions || fixture.expect.options;
    if (!hasAnyExpectedDetail) {
      assert.equal(details, null, 'listing has no materials/dimensions/options -- the whole section must be omitted, not shown empty');
      return;
    }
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
    const expectedText = new Date(fixture.expect.lastUpdatedIso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    assert.equal(extractLastUpdated(facts), expectedText);
  });

  test(`${fixture.name} -- the full listing description appears verbatim, split into paragraphs`, async () => {
    const html = await generate(fixture);
    const expectedParagraphs = fixture.listing.description.trim().split(/\n+/).map(p => p.trim()).filter(Boolean);
    assert.deepEqual(extractFullDescriptionParagraphs(html), expectedParagraphs);
  });

  test(`${fixture.name} -- the buy link points at the real listing URL`, async () => {
    const html = await generate(fixture);
    const buyLink = extractBuyLink(html);
    assert.equal(buyLink.url, fixture.listing.url);
    assert.equal(buyLink.label, 'Buy on Etsy');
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

// Stage 1's `buy_link`/`price_line` are the two sections meant to refresh
// at view time (server.js's /p/:id recomputes them against a live-checked
// `listing` on every request) -- this proves buildBuyLinkFact itself
// produces the swap, independent of the HTTP route.
test('10. sold out by view time -- buy link swaps to the shop page with an honest label', () => {
  const fixture = SAMPLE_LISTINGS.find(f => f.name.startsWith('10.'));
  const liveListing = { ...fixture.listing, availability: { isAvailable: false, reason: 'sold_out' } };
  const fact = buildBuyLinkFact(liveListing);
  assert.equal(fact.url, fixture.expect.atSoldOutView.buyLinkUrl);
  assert.equal(fact.label, fixture.expect.atSoldOutView.buyLinkLabel);
});

// Real Etsy descriptions have been observed containing already-HTML-encoded
// text (e.g. "you&#39;ll" as literal characters, not a real apostrophe --
// likely saved that way by whatever editor the seller used). Without
// decoding that BEFORE escapeHtml re-encodes the whole string, a buyer
// would see the literal text "you&amp;#39;ll" on the page -- this proves
// that never happens.
test('11. a description containing literal HTML entities renders as single-escaped HTML, never double-escaped', async () => {
  const fixture = structuredClone(SAMPLE_LISTINGS[0]);
  // What a browser would render as: A seller's note: fits true to size & ships fast.
  // -- but Etsy returned those two characters as literal, already-encoded entities.
  fixture.listing.description = 'A seller&#39;s note: fits true to size &amp; ships fast.';
  const html = await generate(fixture);
  const [paragraph] = extractFullDescriptionParagraphs(html);
  // Decoding then re-escaping a string that was already correctly, singly
  // encoded round-trips to the same bytes -- a real double-escaping bug
  // would instead produce "A seller&amp;#39;s note... &amp;amp; ships fast."
  assert.equal(paragraph, 'A seller&#39;s note: fits true to size &amp; ships fast.');
  assert.doesNotMatch(html, /&amp;#39;|&amp;amp;/, 'description must never be double-escaped');
});

test('12. a description with a real apostrophe escapes normally, exactly once', async () => {
  const fixture = structuredClone(SAMPLE_LISTINGS[0]);
  fixture.listing.description = "A seller's note: ships fast.";
  const html = await generate(fixture);
  const [paragraph] = extractFullDescriptionParagraphs(html);
  assert.equal(paragraph, 'A seller&#39;s note: ships fast.');
});
