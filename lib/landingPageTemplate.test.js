import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, getPageTitle, renderLandingPageDocument, renderNotFoundPage } from './landingPageTemplate.js';
import { buildImageContentBlocks, validatePagePlan } from './pageStoryGenerator.js';

test('escapeHtml escapes HTML-significant characters', () => {
  assert.equal(
    escapeHtml(`<script>alert("hi") & 'bye'</script>`),
    '&lt;script&gt;alert(&quot;hi&quot;) &amp; &#39;bye&#39;&lt;/script&gt;',
  );
});

test('escapeHtml treats null/undefined as an empty string', () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
});

const sampleListing = {
  title: 'Hand-thrown Ceramic Mug',
  url: 'https://www.etsy.com/listing/123/mug',
  quantity: 4,
  num_favorers: 12,
  images: [{
    url_fullxfull: 'https://img.etsystatic.com/full.jpg',
    url_570xN: 'https://img.etsystatic.com/570.jpg',
  }],
  price: { amount: 1800, divisor: 100, currency_code: 'USD' },
  shop: {
    shop_name: 'ClayAndCo',
    url: 'https://www.etsy.com/shop/ClayAndCo',
    review_average: 4.9,
    review_count: 210,
    transaction_sold_count: 900,
  },
};

const sampleCopy = {
  eyebrow: 'HANDCRAFTED',
  headline: 'A Mug Worth Waking Up For',
  subheadline: 'Thrown by hand, one at a time.',
  story: ['Every piece starts as a lump of clay.', 'No two mugs are exactly alike.'],
  highlights: ['Dishwasher safe', 'Made to order', 'Ships in 3 days'],
  cta: 'Get Yours on Etsy',
  socialPosts: [],
};

test('renderLandingPageDocument includes headline, story, highlights, price, and CTA link', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.match(html, /A Mug Worth Waking Up For/);
  assert.match(html, /Every piece starts as a lump of clay\./);
  assert.match(html, /Dishwasher safe/);
  assert.match(html, /\$18\.00/);
  assert.match(html, /href="https:\/\/www\.etsy\.com\/listing\/123\/mug"/);
});

test('renderLandingPageDocument shows only the regular price when there is no active sale', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.match(html, /\$18\.00/);
  assert.doesNotMatch(html, /<span class="lp-price-original">/);
});

test('renderLandingPageDocument shows the original price struck through next to the sale price when originalPrice is set', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: sampleCopy, price: '14.40', originalPrice: '18.00', colors: null,
  });
  assert.match(html, /<span class="lp-price-original">\$18\.00<\/span>/);
  assert.match(html, /\$14\.40/);
});

test('renderLandingPageDocument never includes social-posting buttons or scripts', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.doesNotMatch(html, /Post to Pinterest/);
  assert.doesNotMatch(html, /Post to Facebook/);
  assert.doesNotMatch(html, /Post to Instagram/);
  assert.doesNotMatch(html, /Post to TikTok/);
  assert.doesNotMatch(html, /authedFetch/);
  assert.doesNotMatch(html, /lp-close/);
});

test('renderLandingPageDocument applies custom accent colors when provided', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: sampleCopy, price: '18.00',
    colors: { accent: '#003030', accentWarm: '#738d8d' },
  });
  assert.match(html, /--lp-accent: #003030;/);
  assert.match(html, /--lp-accent-warm: #738d8d;/);
});

test('renderLandingPageDocument escapes untrusted listing text', () => {
  const maliciousListing = { ...sampleListing, title: '<img src=x onerror=alert(1)>' };
  const html = renderLandingPageDocument({ listing: maliciousListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.doesNotMatch(html, /<img src=x onerror=alert\(1\)>/);
});

test('renderLandingPageDocument does not throw for a listing with no images, shop, or price', () => {
  const sparseListing = {
    title: 'Bare Listing',
    url: 'https://www.etsy.com/listing/999/bare',
    quantity: 1,
    num_favorers: 0,
  };
  assert.doesNotThrow(() => {
    renderLandingPageDocument({ listing: sparseListing, copy: sampleCopy, price: null, colors: null });
  });
});

test('renderLandingPageDocument omits the shop icon when Etsy has none on file', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.doesNotMatch(html, /<img[^>]*class="lp-shop-icon"/);
});

test('renderLandingPageDocument shows the shop icon next to the footer credit when Etsy has one on file', () => {
  const brandedListing = {
    ...sampleListing,
    shop: { ...sampleListing.shop, icon_url_fullxfull: 'https://img.etsystatic.com/shop-icon.jpg' },
  };
  const html = renderLandingPageDocument({ listing: brandedListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.match(html, /<img src="https:\/\/img\.etsystatic\.com\/shop-icon\.jpg" alt="ClayAndCo shop icon" class="lp-shop-icon" \/>/);
});

test('renderLandingPageDocument always shows the Etsy trademark disclaimer in the footer', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.match(html, /Etsy is a trademark of Etsy, Inc\. This page is not created or endorsed by Etsy, Inc\./);
});

test('getPageTitle uses copy.headline for v1 content (no schemaVersion)', () => {
  assert.equal(getPageTitle({ copy: sampleCopy }), 'A Mug Worth Waking Up For');
});

test('renderLandingPageDocument includes a copy-link button that copies the page URL', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.match(html, /id="lp-share-btn"/);
  assert.match(html, /Copy link/);
  // Not window.location.href -- that would carry the seller-only ?owner=1
  // marker (see the Back-link tests below) into a link the button's whole
  // job is to hand to someone else. Not <link rel="canonical"> either --
  // canonical is an SEO signal for crawlers (can point at the homepage for
  // a page canonicalized to it), not the share target for a human.
  assert.match(html, /navigator\.clipboard\.writeText\(window\.location\.origin \+ window\.location\.pathname\)/);
});

test('renderLandingPageDocument omits the Back link by default (shopper-facing view)', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.doesNotMatch(html, /<a class="lp-back-link"/);
});

test('renderLandingPageDocument shows a Back link to My Landing Pages when showBackLink is set', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null, showBackLink: true,
  });
  assert.match(html, /<a class="lp-back-link" href="\/my-pages\.html">/);
});

test('renderLandingPageDocument omits the login link by default (regular shopper-facing view)', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.doesNotMatch(html, /<a class="lp-login-link"/);
});

test('renderLandingPageDocument shows a login link to /create.html when isHomepage is set (the homepage render)', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null, isHomepage: true,
  });
  assert.match(html, /<span class="lp-login-prompt">Already purchased\? <a class="lp-login-link" href="\/create\.html"><span class="lp-login-text-full">Log in to create your pages →<\/span><span class="lp-login-text-short">Log in →<\/span><\/a><\/span>/);
});

test('renderLandingPageDocument still shows the Copy link button when isHomepage is set', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null, isHomepage: true,
  });
  assert.match(html, /id="lp-share-btn"/);
});

test('renderLandingPageDocument omits the homepage proof line by default (regular /p/... pages)', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.doesNotMatch(html, /class="lp-homepage-proof"/);
});

test('renderLandingPageDocument shows the homepage proof line, with the exact required text, when isHomepage is set', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null, isHomepage: true,
  });
  assert.match(html, /<p class="lp-homepage-proof">This landing page was made with LaunchNestAI from our own Etsy listing — the same way yours will be\.<\/p>/);
});

test('renderLandingPageDocument includes Open Graph tags for link previews', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null,
    pageUrl: 'https://example.com/p/abc-123',
  });
  assert.match(html, /<meta property="og:title" content="A Mug Worth Waking Up For" \/>/);
  assert.match(html, /<meta property="og:description" content="Thrown by hand, one at a time\." \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/img\.etsystatic\.com\/full\.jpg" \/>/);
  assert.match(html, /<meta property="og:url" content="https:\/\/example\.com\/p\/abc-123" \/>/);
});

test('renderLandingPageDocument escapes HTML-significant characters in Open Graph tags', () => {
  const copyWithSpecialChars = { ...sampleCopy, headline: 'He said "hello" & left' };
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: copyWithSpecialChars, price: '18.00', colors: null,
    pageUrl: 'https://example.com/p/abc-123',
  });
  assert.match(html, /<meta property="og:title" content="He said &quot;hello&quot; &amp; left" \/>/);
});

test('renderLandingPageDocument uses the canonical URL for og:url on a non-primary (duplicate) page, not the page\'s own URL', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null,
    pageUrl: 'https://example.com/p/old-duplicate-abc123xy',
    canonicalUrl: 'https://example.com/p/a-mug-worth-waking-up-for-newnewne',
  });
  assert.match(html, /<meta property="og:url" content="https:\/\/example\.com\/p\/a-mug-worth-waking-up-for-newnewne" \/>/);
  assert.doesNotMatch(html, /og:url" content="https:\/\/example\.com\/p\/old-duplicate-abc123xy"/);
});

test('renderLandingPageDocument omits og:image and og:url when there is no image or pageUrl', () => {
  const listingNoImages = { ...sampleListing, images: [] };
  const html = renderLandingPageDocument({ listing: listingNoImages, copy: sampleCopy, price: '18.00', colors: null });
  assert.doesNotMatch(html, /property="og:image"/);
  assert.doesNotMatch(html, /property="og:url"/);
});

test('renderNotFoundPage renders a plain HTML page, not JSON', () => {
  const html = renderNotFoundPage();
  assert.match(html, /<!DOCTYPE html>/);
  assert.match(html, /doesn't exist/i);
});

// --- schemaVersion 2 (conversion-story) rendering ---

const sampleHeroSection = {
  type: 'hero',
  eyebrow: 'HANDCRAFTED',
  headline: 'A Mug Worth Waking Up For',
  subheadline: 'Thrown by hand, one at a time.',
  imageId: 'Image 1',
  ctaText: 'Get Yours on Etsy',
  trustIndicators: ['Made to order', 'Ships in 3 days'],
};

const sampleFinalCtaSection = {
  type: 'final_cta',
  headline: 'Ready to make it yours?',
  supportingText: 'Every piece ships within 3 days.',
  ctaText: 'Get Yours on Etsy',
  imageId: 'Image 1',
};

const samplePagePlan = {
  productStory: { primaryAudience: 'x', emotionalAngle: 'x', functionalAngle: 'x', primaryBuyerIntent: 'x' },
  images: [{ id: 'Image 1', classification: 'hero', url: 'https://img.etsystatic.com/full.jpg' }],
  sections: [sampleHeroSection, sampleFinalCtaSection],
  socialPosts: [],
};

test('getPageTitle uses the hero section headline for v2 content (schemaVersion 2)', () => {
  assert.equal(getPageTitle({ schemaVersion: 2, pagePlan: samplePagePlan }), 'A Mug Worth Waking Up For');
});

test('v2: renders the hero section headline, subheadline, CTA, and trust indicators', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2,
  });
  assert.match(html, /A Mug Worth Waking Up For/);
  assert.match(html, /Thrown by hand, one at a time\./);
  assert.match(html, /Made to order/);
  assert.match(html, /href="https:\/\/www\.etsy\.com\/listing\/123\/mug"/);
});

test('v2: shows the original price struck through next to the sale price when originalPrice is set', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '14.40', originalPrice: '18.00', colors: null, schemaVersion: 2,
  });
  assert.match(html, /<span class="lp-price-original">\$18\.00<\/span>/);
  assert.match(html, /\$14\.40/);
});

test('v2: renders the final_cta section', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2,
  });
  assert.match(html, /Ready to make it yours\?/);
  assert.match(html, /Every piece ships within 3 days\./);
});

test('v2: no image anywhere on the page renders an empty alt attribute', () => {
  const richPagePlan = {
    ...samplePagePlan,
    images: [
      { id: 'Image 1', classification: 'hero', url: 'https://img.etsystatic.com/full.jpg' },
      { id: 'Image 2', classification: 'use_case', url: 'https://img.etsystatic.com/story.jpg' },
      { id: 'Image 3', classification: 'lifestyle', url: 'https://img.etsystatic.com/lifestyle.jpg' },
    ],
    sections: [
      sampleHeroSection,
      { type: 'emotional_story', headline: 'The Story', body: ['One paragraph.'], imageId: 'Image 2' },
      { type: 'lifestyle', headline: 'See It In Use', items: [{ caption: 'Shown on a kitchen counter', imageId: 'Image 3' }] },
      sampleFinalCtaSection,
    ],
  };
  const brandedListing = { ...sampleListing, shop: { ...sampleListing.shop, icon_url_fullxfull: 'https://img.etsystatic.com/shop-icon.jpg' } };
  const html = renderLandingPageDocument({ listing: brandedListing, pagePlan: richPagePlan, price: '18.00', colors: null, schemaVersion: 2 });

  assert.doesNotMatch(html, /alt=""/);
  assert.match(html, /<img src="https:\/\/img\.etsystatic\.com\/story\.jpg" alt="Hand-thrown Ceramic Mug" loading="lazy" \/>/);
  assert.match(html, /<img src="https:\/\/img\.etsystatic\.com\/lifestyle\.jpg" alt="Shown on a kitchen counter" loading="lazy" \/>/);
  assert.match(html, /<img class="lp-final-cta-image" src="https:\/\/img\.etsystatic\.com\/full\.jpg" alt="Hand-thrown Ceramic Mug" loading="lazy" \/>/);
  assert.match(html, /alt="ClayAndCo shop icon"/);
});

test('v2: shows the shop icon next to the footer credit when Etsy has one on file', () => {
  const brandedListing = {
    ...sampleListing,
    shop: { ...sampleListing.shop, icon_url_fullxfull: 'https://img.etsystatic.com/shop-icon.jpg' },
  };
  const html = renderLandingPageDocument({
    listing: brandedListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2,
  });
  assert.match(html, /<img src="https:\/\/img\.etsystatic\.com\/shop-icon\.jpg" alt="ClayAndCo shop icon" class="lp-shop-icon" \/>/);
});

test('v2: renders sections in the order given', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'trust', headline: 'Handmade with care', body: ['Every mug is made by hand.'], supportingFacts: ['Small batch'] },
      sampleFinalCtaSection,
    ],
  };
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  const heroIndex = html.indexOf('A Mug Worth Waking Up For');
  const trustIndex = html.indexOf('Handmade with care');
  const ctaIndex = html.indexOf('Ready to make it yours?');
  assert.ok(heroIndex < trustIndex, 'hero should render before trust');
  assert.ok(trustIndex < ctaIndex, 'trust should render before final_cta');
});

test('v2: renders an emotional_story section with a null imageId (no image) without throwing', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'emotional_story', headline: 'A quiet ritual', body: ['Every piece starts as a lump of clay.'], imageId: null },
      sampleFinalCtaSection,
    ],
  };
  assert.doesNotThrow(() => {
    const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
    assert.match(html, /A quiet ritual/);
    assert.match(html, /Every piece starts as a lump of clay\./);
  });
});

test('v2: renders a benefits section with 3+ items', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'benefits', headline: 'Why you will love it', items: [
        { heading: 'Keeps drinks warm', body: 'Thick stoneware holds heat.' },
        { heading: 'Dishwasher safe', body: 'No hand-washing required.' },
        { heading: 'Made to order', body: 'Thrown fresh for your order.' },
      ] },
      sampleFinalCtaSection,
    ],
  };
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.match(html, /Keeps drinks warm/);
  assert.match(html, /Dishwasher safe/);
  assert.match(html, /Made to order/);
});

test('v2: renders a lifestyle section, matching each item to its classified image', () => {
  const plan = {
    ...samplePagePlan,
    images: [
      { id: 'Image 1', classification: 'hero', url: 'https://img.etsystatic.com/full.jpg' },
      { id: 'Image 2', classification: 'lifestyle', url: 'https://img.etsystatic.com/lifestyle.jpg' },
    ],
    sections: [
      sampleHeroSection,
      { type: 'lifestyle', headline: 'Right at home', items: [{ caption: 'Morning coffee', imageId: 'Image 2' }] },
      sampleFinalCtaSection,
    ],
  };
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.match(html, /Morning coffee/);
  assert.match(html, /https:\/\/img\.etsystatic\.com\/lifestyle\.jpg/);
});

test('v2: renders product_details as a label/value list, with no AI-supplied headline (fixed heading)', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'product_details', items: [{ label: 'Material', value: 'Stoneware' }, { label: 'Capacity', value: '12 oz' }] },
      sampleFinalCtaSection,
    ],
  };
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.match(html, /Material/);
  assert.match(html, /Stoneware/);
  assert.match(html, /Capacity/);
  assert.match(html, /12 oz/);
});

test('v2: renders a faq section', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'faq', entries: [{ question: 'What is the return policy?', answer: 'This item cannot be returned or exchanged.' }] },
      sampleFinalCtaSection,
    ],
  };
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.match(html, /Questions &amp; Answers/);
  assert.match(html, /What is the return policy\?/);
});

test('v2: faq section adds a first-person follow-up to the no-returns answer on the homepage only', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'faq', entries: [{ question: 'What is the return policy?', answer: 'This item cannot be returned or exchanged.' }] },
      sampleFinalCtaSection,
    ],
  };
  const regularHtml = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.doesNotMatch(regularHtml, /message me through Etsy/);

  const homepageHtml = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true });
  assert.match(homepageHtml, /Digital downloads can&#39;t be returned, but if anything isn&#39;t working, message me through Etsy and I&#39;ll walk you through it\./);
});

test('v2: shopper_facts section adds a support nudge under "Returns: Not accepted" on the homepage only', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'shopper_facts', facts: { returnPolicy: { acceptsReturns: false, acceptsExchanges: false, windowDays: null } } },
      sampleFinalCtaSection,
    ],
  };
  const regularHtml = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.doesNotMatch(regularHtml, /Stuck on setup/);

  const homepageHtml = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true });
  assert.match(homepageHtml, /<p class="lp-returns-followup">Stuck on setup\? Message me and I&#39;ll help you get your pages live\.<\/p>/);
});

test('v2: shopper_facts section does not add the homepage support nudge when returns/exchanges are accepted', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'shopper_facts', facts: { returnPolicy: { acceptsReturns: true, acceptsExchanges: false, windowDays: 30 } } },
      sampleFinalCtaSection,
    ],
  };
  const homepageHtml = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true });
  assert.doesNotMatch(homepageHtml, /Stuck on setup/);
});

test('v2: faq section does not add the homepage follow-up to a different/present return policy answer', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'faq', entries: [{ question: 'What is the return policy?', answer: 'This seller accepts returns.' }] },
      sampleFinalCtaSection,
    ],
  };
  const homepageHtml = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true });
  assert.doesNotMatch(homepageHtml, /message me through Etsy/);
});

test('v2: renders trust and buyer_intent sections', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'trust', headline: 'Handmade with care', body: ['Every mug is thrown by hand.'], supportingFacts: ['Small batch', 'Handmade'] },
      { type: 'buyer_intent', headline: 'A gift they will use daily', occasions: ['Housewarming', 'Birthday'] },
      sampleFinalCtaSection,
    ],
  };
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.match(html, /Handmade with care/);
  assert.match(html, /Small batch/);
  assert.match(html, /A gift they will use daily/);
  assert.match(html, /Housewarming/);
});

test('v2: escapes HTML-significant characters in section copy', () => {
  const plan = {
    ...samplePagePlan,
    sections: [
      { ...sampleHeroSection, headline: '<img src=x onerror=alert(1)>' },
      sampleFinalCtaSection,
    ],
  };
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.doesNotMatch(html, /<img src=x onerror=alert\(1\)>/);
});

test('v2: <title> and og:title/og:description use the hero section, not `copy`', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2,
    pageUrl: 'https://example.com/p/abc-123',
  });
  assert.match(html, /<title>A Mug Worth Waking Up For<\/title>/);
  assert.match(html, /<meta property="og:title" content="A Mug Worth Waking Up For" \/>/);
  assert.match(html, /<meta property="og:description" content="Thrown by hand, one at a time\." \/>/);
});

test('v2: og:image uses the hero section\'s classified image URL', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2,
    pageUrl: 'https://example.com/p/abc-123',
  });
  assert.match(html, /<meta property="og:image" content="https:\/\/img\.etsystatic\.com\/full\.jpg" \/>/);
});

test('v2: includes a meta description built from the same text as og:description', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.match(html, /<meta name="description" content="Thrown by hand, one at a time\." \/>/);
});

test('v2: always includes a canonical link when canonicalUrl is given', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2,
    canonicalUrl: 'https://launchnestai.com/p/abc-123',
  });
  assert.match(html, /<link rel="canonical" href="https:\/\/launchnestai\.com\/p\/abc-123" \/>/);
});

test('v2: omits noindex by default (indexable defaults to true)', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.doesNotMatch(html, /name="robots"/);
});

test('v2: adds a noindex meta tag when indexable is explicitly false', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, indexable: false,
  });
  assert.match(html, /<meta name="robots" content="noindex, follow" \/>/);
});

test('v2: always includes an Organization JSON-LD block identifying LaunchNestAI, with its Etsy shop as sameAs', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  const orgJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]))
    .find(j => j['@type'] === 'Organization');
  assert.equal(orgJsonLd?.name, 'LaunchNestAI');
  assert.equal(orgJsonLd?.url, 'https://launchnestai.com/');
  assert.deepEqual(orgJsonLd?.sameAs, ['https://www.etsy.com/shop/LaunchNestAI']);
});

test('v2: Organization JSON-LD omits logo on a regular /p/... page (the listing\'s own shop icon is not LaunchNestAI\'s logo)', () => {
  const brandedListing = { ...sampleListing, shop: { ...sampleListing.shop, icon_url_fullxfull: 'https://img.etsystatic.com/shop-icon.jpg' } };
  const html = renderLandingPageDocument({ listing: brandedListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  const orgJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]))
    .find(j => j['@type'] === 'Organization');
  assert.ok(!('logo' in orgJsonLd), 'expected no logo field on a non-homepage render');
});

test('v2: Organization JSON-LD includes logo on the homepage render, from that listing\'s own shop icon', () => {
  const brandedListing = { ...sampleListing, shop: { ...sampleListing.shop, icon_url_fullxfull: 'https://img.etsystatic.com/shop-icon.jpg' } };
  const html = renderLandingPageDocument({
    listing: brandedListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true,
  });
  const orgJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]))
    .find(j => j['@type'] === 'Organization');
  assert.equal(orgJsonLd?.logo, 'https://img.etsystatic.com/shop-icon.jpg');
});

test('v2: title and og:title get the " | LaunchNestAI" suffix on the homepage only', () => {
  const regular = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.match(regular, /<title>A Mug Worth Waking Up For<\/title>/);
  assert.doesNotMatch(regular, /LaunchNestAI<\/title>/);

  const homepage = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true,
  });
  assert.match(homepage, /<title>A Mug Worth Waking Up For \| LaunchNestAI<\/title>/);
  assert.match(homepage, /<meta property="og:title" content="A Mug Worth Waking Up For \| LaunchNestAI" \/>/);
});

test('v2: Twitter Card tags only appear on the homepage', () => {
  const regular = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.doesNotMatch(regular, /name="twitter:card"/);

  const homepage = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true,
  });
  assert.match(homepage, /<meta name="twitter:card" content="summary_large_image" \/>/);
  assert.match(homepage, /<meta name="twitter:title" content="A Mug Worth Waking Up For \| LaunchNestAI" \/>/);
  assert.match(homepage, /<meta name="twitter:description" content="Thrown by hand, one at a time\." \/>/);
  assert.match(homepage, /<meta name="twitter:image" content="https:\/\/img\.etsystatic\.com\/full\.jpg" \/>/);
});

test('v2: Product JSON-LD includes priceValidUntil as a seller-timezone-correct date when the page has an active sale', () => {
  const planWithSale = {
    ...samplePagePlan,
    sections: [
      sampleHeroSection,
      { type: 'price_line', priceLineFact: { price: '14.40', originalPrice: '18.00', hasDiscount: true, currency: 'USD', source: 'x', saleEndsAt: { iso: '2027-01-01T04:59:59.000Z', formatted: 'December 31, 2026', dateOnly: '2026-12-31', source: 'x' } } },
      sampleFinalCtaSection,
    ],
  };
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: planWithSale, price: '14.40', originalPrice: '18.00', colors: null, schemaVersion: 2 });
  const productJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]))
    .find(j => j['@type'] === 'Product');
  assert.equal(productJsonLd.offers.priceValidUntil, '2026-12-31');
});

test('v2: Product JSON-LD omits priceValidUntil entirely when there is no active sale', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  const productJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]))
    .find(j => j['@type'] === 'Product');
  assert.ok(!('priceValidUntil' in productJsonLd.offers));
});

test('v2: Product JSON-LD offer.url is always the real Etsy listing, never this page\'s own URL or its canonical', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2,
    pageUrl: 'https://example.com/p/old-duplicate-abc123xy',
    canonicalUrl: 'https://example.com/p/a-mug-worth-waking-up-for-newnewne',
  });
  const productJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]))
    .find(j => j['@type'] === 'Product');
  // sampleListing.url -- where the item can actually be bought.
  assert.equal(productJsonLd.offers.url, 'https://www.etsy.com/listing/123/mug');
});

test('v2: Product JSON-LD includes a description', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  const productJsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]))
    .find(j => j['@type'] === 'Product');
  assert.equal(productJsonLd.description, 'Thrown by hand, one at a time.');
});

test('v2: includes the same share-link button as v1', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.match(html, /id="lp-share-btn"/);
  // Not window.location.href, not <link rel="canonical"> -- see the v1
  // copy-link test above for the full reasoning.
  assert.match(html, /navigator\.clipboard\.writeText\(window\.location\.origin \+ window\.location\.pathname\)/);
});

test('v2: shows a Back link to My Landing Pages when showBackLink is set', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, showBackLink: true,
  });
  assert.match(html, /<a class="lp-back-link" href="\/my-pages\.html">/);
});

test('v2: shows a login link to /create.html when isHomepage is set (the homepage render)', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true,
  });
  assert.match(html, /<span class="lp-login-prompt">Already purchased\? <a class="lp-login-link" href="\/create\.html"><span class="lp-login-text-full">Log in to create your pages →<\/span><span class="lp-login-text-short">Log in →<\/span><\/a><\/span>/);
});

test('v2: the hero checklist never includes a "Search-ready" item, even on the homepage', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true,
  });
  assert.doesNotMatch(html, /Search-ready for Google, Bing and AI Assistants/);
});

test('v2: still shows the Copy link button when isHomepage is set', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true,
  });
  assert.match(html, /id="lp-share-btn"/);
});

test('v2: omits the homepage proof line by default (regular /p/... pages)', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2 });
  assert.doesNotMatch(html, /class="lp-homepage-proof"/);
});

test('v2: shows the homepage proof line, with the exact required text, when isHomepage is set', () => {
  const html = renderLandingPageDocument({
    listing: sampleListing, pagePlan: samplePagePlan, price: '18.00', colors: null, schemaVersion: 2, isHomepage: true,
  });
  assert.match(html, /<p class="lp-homepage-proof">This landing page was made with LaunchNestAI from our own Etsy listing — the same way yours will be\.<\/p>/);
});

test('a call with no schemaVersion still renders the original v1 template (backward compatibility)', () => {
  const html = renderLandingPageDocument({ listing: sampleListing, copy: sampleCopy, price: '18.00', colors: null });
  assert.match(html, /A Mug Worth Waking Up For/);
  assert.doesNotMatch(html, /lp-benefits-grid/);
});

test('v2 seam: a page plan that went through the real buildImageContentBlocks -> validatePagePlan pipeline renders real image URLs, never an empty src', () => {
  const rawImages = [{ url_fullxfull: 'https://img.etsystatic.com/real-full.jpg', url_570xN: 'https://img.etsystatic.com/real-570.jpg' }];
  const { manifest } = buildImageContentBlocks(rawImages);

  const rawPlanFromAI = {
    productStory: { primaryAudience: 'x', emotionalAngle: 'x', functionalAngle: 'x', primaryBuyerIntent: 'x' },
    images: [{ id: 'Image 1', classification: 'hero' }],
    sections: [
      { type: 'hero', eyebrow: null, headline: 'A Mug Worth Waking Up For', subheadline: 'Thrown by hand.', imageId: 'Image 1', ctaText: 'Get Yours on Etsy', trustIndicators: [] },
      { type: 'final_cta', headline: 'Ready?', supportingText: 'Ships fast.', ctaText: 'Get Yours on Etsy', imageId: 'Image 1' },
    ],
    socialPosts: [{ platform: 'instagram', title: null, caption: 'x', hashtags: [] }],
  };

  const plan = validatePagePlan(rawPlanFromAI, manifest);
  const html = renderLandingPageDocument({ listing: sampleListing, pagePlan: plan, price: '18.00', colors: null, schemaVersion: 2 });

  assert.doesNotMatch(html, /src=""/);
  assert.match(html, /https:\/\/img\.etsystatic\.com\/real-full\.jpg/);
});
