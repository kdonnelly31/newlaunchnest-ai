import { buildAvailabilityFact } from './listingFacts.js';

// Escapes '<' inside a JSON payload destined for a <script> tag's text
// content. Without this, a seller-authored field that made it into the
// FAQ JSON-LD (personalization_instructions is free text the seller wrote)
// containing the literal string "</script>" would close the tag early and
// let the rest of its content be parsed as HTML instead of JSON.
function safeJsonLd(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

// Server-safe HTML escaping. public/create.html's escapeHtml relies on
// document.createElement('div'), which doesn't exist in Node — this is a
// plain regex equivalent.
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Moved out of create.html's (public/index.html at the time) <style id="lp-styles"> block. The rules
// that only existed for the close-tab button and social-posting cards
// (.lp-close*, .lp-social*, .lp-copy-btn, .lp-pin-*) are dropped — this
// module never renders those elements. The share bar below is a new,
// unrelated addition (a copy-link button), not a revival of .lp-close.
export const LP_STYLES = `
  .lp-share-bar {
    position: sticky;
    top: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: .75rem;
    padding: .9rem 1.5rem;
    background: var(--lp-paper);
    border-bottom: 1px solid var(--lp-line);
  }
  .lp-share-btn {
    display: inline-flex;
    align-items: center;
    gap: .4rem;
    margin-left: auto;
    padding: .5rem 1rem;
    border: 1px solid var(--lp-ink);
    border-radius: 999px;
    background: transparent;
    color: var(--lp-ink);
    font-family: "Inter", sans-serif;
    font-size: .82rem;
    font-weight: 600;
    cursor: pointer;
    transition: background .15s ease, color .15s ease;
  }
  .lp-share-btn:hover { background: var(--lp-ink); color: var(--lp-paper); }
  .lp-share-btn:focus-visible { outline: 2px solid var(--lp-accent); outline-offset: 2px; }

  .lp-back-link {
    display: inline-flex;
    align-items: center;
    gap: .35rem;
    color: var(--lp-ink-soft);
    text-decoration: none;
    font-family: "Inter", sans-serif;
    font-size: .82rem;
    font-weight: 600;
  }
  .lp-back-link:hover { color: var(--lp-ink); }
  .lp-back-link:focus-visible { outline: 2px solid var(--lp-accent); outline-offset: 2px; }

  .lp-login-prompt {
    display: inline-flex;
    align-items: center;
    gap: .35rem;
    color: var(--lp-ink-soft);
    font-family: "Inter", sans-serif;
    font-size: .82rem;
  }
  .lp-login-link {
    color: var(--lp-accent);
    text-decoration: underline;
    text-underline-offset: .15em;
    font-weight: 600;
  }
  .lp-login-link:hover { color: var(--lp-ink); }
  .lp-login-link:focus-visible { outline: 2px solid var(--lp-accent); outline-offset: 2px; }
  .lp-login-text-short { display: none; }
  @media (max-width: 480px) {
    .lp-login-text-full { display: none; }
    .lp-login-text-short { display: inline; }
  }

  .lp-homepage-proof {
    text-align: center;
    font-size: 13.5px;
    line-height: 1.4;
    color: var(--lp-ink-soft);
    margin: 0;
    padding: .7rem 1rem;
  }

  .lp-root {
    --lp-paper: #F8F5EF;
    --lp-ink: #1D1B17;
    --lp-ink-soft: #57534A;
    --lp-accent: #2E4636;
    --lp-accent-warm: #C79A53;
    --lp-line: #E4DECE;
    background: var(--lp-paper);
    color: var(--lp-ink);
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    min-height: 100vh;
  }
  .lp-root .lp-display { font-family: "Lora", Georgia, serif; }
  .lp-root .lp-mono { font-family: "JetBrains Mono", ui-monospace, monospace; }

  .lp-hero {
    display: grid;
    grid-template-columns: 1.05fr 1fr;
    gap: 4.5rem;
    align-items: center;
    max-width: 1160px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem 5rem;
  }
  .lp-hero-media { position: relative; min-width: 0; }
  .lp-hero-media img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 3px;
    background: #eee7d9;
  }
  .lp-price-tag {
    position: absolute;
    left: 0;
    /* top: 100% + margin-top (not a negative "bottom" offset) deliberately
       -- this places the tag fully below the hero image regardless of the
       tag's own height, so it can never hang back up over the photo's own
       bottom edge (some sellers' photos have their own banner/text baked in
       right at the bottom, which a negative-bottom offset used to cover). */
    top: 100%;
    margin-top: .9rem;
    background: var(--lp-paper);
    border: 1px solid var(--lp-ink);
    box-shadow: 5px 5px 0 var(--lp-accent-warm);
    padding: .65rem 1.1rem .65rem 2rem;
    font-size: .95rem;
    font-weight: 500;
  }
  .lp-price-tag::before {
    content: "";
    position: absolute;
    left: .7rem;
    top: 50%;
    transform: translateY(-50%);
    width: 7px;
    height: 7px;
    border-radius: 50%;
    border: 1.5px solid var(--lp-ink);
    background: var(--lp-paper);
  }
  .lp-price-tag .lp-currency { color: var(--lp-ink-soft); font-size: .75rem; margin-left: .3rem; }
  .lp-price-original {
    display: block;
    text-decoration: line-through;
    color: var(--lp-ink-soft);
    font-size: .78rem;
    font-weight: 400;
    margin-bottom: .15rem;
  }
  .lp-price-tag-sale-ends {
    display: block;
    font-weight: 400;
    font-size: .68rem;
    color: var(--lp-ink-soft);
    margin-top: .2rem;
  }
  .lp-eyebrow {
    display: inline-block;
    font-family: "JetBrains Mono", monospace;
    font-size: .72rem;
    letter-spacing: .09em;
    color: var(--lp-accent);
    border: 1px solid var(--lp-accent);
    border-radius: 999px;
    padding: .3rem .8rem;
    margin-bottom: 1.1rem;
  }
  .lp-headline {
    font-size: clamp(2.2rem, 4.2vw, 3.4rem);
    line-height: 1.05;
    font-weight: 500;
    letter-spacing: -.01em;
    margin: 0 0 1rem;
  }
  .lp-subheadline {
    font-size: 1.1rem;
    line-height: 1.5;
    color: var(--lp-ink-soft);
    margin: 0 0 1.8rem;
    max-width: 34ch;
  }
  .lp-cta {
    display: inline-flex;
    align-items: center;
    gap: .5rem;
    background: var(--lp-accent);
    color: var(--lp-paper);
    text-decoration: none;
    font-weight: 600;
    font-size: .95rem;
    padding: .85rem 1.6rem;
    border-radius: 3px;
    transition: transform .15s ease, box-shadow .15s ease;
  }
  .lp-cta:hover { transform: translateY(-2px); box-shadow: 0 8px 20px rgba(46,70,54,.28); }
  .lp-cta:focus-visible { outline: 2px solid var(--lp-ink); outline-offset: 3px; }
  .lp-cta-unavailable {
    background: var(--lp-ink-soft);
    color: var(--lp-paper);
  }
  .lp-cta-unavailable:hover { box-shadow: 0 8px 20px rgba(0,0,0,.2); }
  .lp-example-cta-caption {
    margin: .5rem 0 0;
    font-size: .8rem;
    color: var(--lp-ink-soft);
  }
  .lp-availability-banner {
    text-align: center;
    padding: .8rem 1.5rem;
    background: #fff4e5;
    color: #7a4a12;
    border-bottom: 1px solid #f0c987;
    font-size: .9rem;
    font-weight: 600;
  }
  .lp-stock {
    margin: 1.1rem 0 0;
    font-size: .82rem;
    color: var(--lp-ink-soft);
  }

  .lp-story {
    max-width: 720px;
    margin: 0 auto;
    padding: 1rem 1.75rem 4rem;
  }
  .lp-pullquote {
    font-family: "Lora", Georgia, serif;
    font-style: italic;
    font-weight: 500;
    font-size: clamp(1.3rem, 2.4vw, 1.7rem);
    line-height: 1.4;
    color: var(--lp-ink);
    margin: 0 0 1.4rem;
  }
  .lp-story-body p {
    font-size: 1.02rem;
    line-height: 1.75;
    color: var(--lp-ink-soft);
    margin: 0 0 1.1rem;
  }

  .lp-highlights {
    max-width: 1160px;
    margin: 0 auto;
    padding: 1rem 1.75rem 4rem;
  }
  .lp-highlights ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 1.4rem 2rem;
    border-top: 1px solid var(--lp-line);
    padding-top: 1.8rem;
  }
  .lp-highlights li {
    font-size: .95rem;
    line-height: 1.4;
    padding-left: 1.6rem;
    position: relative;
  }
  .lp-highlights li::before {
    content: "";
    position: absolute;
    left: 0;
    top: .3rem;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--lp-accent-warm);
  }

  .lp-gallery {
    max-width: 1160px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
    display: flex;
    gap: 1rem;
    overflow-x: auto;
  }
  .lp-gallery img {
    width: 220px;
    height: 220px;
    object-fit: cover;
    border-radius: 3px;
    flex: 0 0 auto;
    background: #eee7d9;
  }

  .lp-final-cta {
    text-align: center;
    padding: 4.5rem 1.75rem 5rem;
  }
  .lp-final-cta h2 {
    font-family: "Lora", Georgia, serif;
    font-weight: 500;
    font-size: clamp(1.6rem, 3vw, 2.2rem);
    margin: 0 0 1.6rem;
  }

  .lp-footer {
    border-top: 1px solid var(--lp-line);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: .5rem;
    padding: 1.6rem;
    font-size: .82rem;
    color: var(--lp-ink-soft);
    text-align: center;
  }
  .lp-footer-credit {
    display: flex;
    align-items: center;
    gap: .5rem;
  }
  .lp-footer a { color: var(--lp-ink); }
  .lp-footer-disclaimer { font-size: .72rem; }
  .lp-shop-icon {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }

  @media (prefers-reduced-motion: no-preference) {
    .lp-hero-content > * { animation: lp-rise .6s ease both; }
    .lp-hero-content > *:nth-child(2) { animation-delay: .06s; }
    .lp-hero-content > *:nth-child(3) { animation-delay: .12s; }
    .lp-hero-content > *:nth-child(4) { animation-delay: .18s; }
    .lp-hero-content > *:nth-child(5) { animation-delay: .24s; }
    @keyframes lp-rise {
      from { opacity: 0; transform: translateY(10px); }
      to { opacity: 1; transform: translateY(0); }
    }
  }

  @media (max-width: 760px) {
    .lp-hero { grid-template-columns: 1fr; gap: 2.5rem; padding-top: 2rem; }
    .lp-price-tag { position: static; display: inline-block; margin-top: 1rem; box-shadow: none; border: 1px solid var(--lp-ink); }
  }
`;

// Additional rules for the schemaVersion 2 (conversion-story) section renderers.
// Kept separate from LP_STYLES (rather than appended to it) and only included
// in the <style> block when rendering a v2 page, so that v1 pages' rendered
// HTML — including the <style> tag contents — stays byte-for-byte identical
// to what they rendered before this file gained v2 support.
const LP_STYLES_V2 = `
  .lp-section-headline {
    font-size: clamp(1.5rem, 2.6vw, 2rem);
    font-weight: 500;
    text-align: center;
    margin: 0 0 2rem;
  }

  .lp-emotional-centered {
    max-width: 720px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
    text-align: center;
  }
  .lp-emotional-centered .lp-story-body p {
    font-size: 1.05rem;
    line-height: 1.75;
    color: var(--lp-ink-soft);
    margin: 0 0 1.1rem;
  }
  .lp-emotional-split {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 3rem;
    align-items: center;
    max-width: 1160px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
  }
  .lp-emotional-media { min-width: 0; }
  .lp-emotional-media img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 3px;
    background: #eee7d9;
  }
  .lp-emotional-split .lp-story-body p {
    font-size: 1.02rem;
    line-height: 1.75;
    color: var(--lp-ink-soft);
    margin: 0 0 1.1rem;
  }

  .lp-benefits {
    max-width: 1160px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
  }
  .lp-benefits-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 1.75rem;
  }
  .lp-benefit-card {
    padding: 1.5rem;
    border: 1px solid var(--lp-line);
    border-radius: 4px;
  }
  .lp-benefit-heading {
    font-size: 1.02rem;
    font-weight: 600;
    margin: 0 0 .5rem;
  }
  .lp-benefit-body {
    font-size: .92rem;
    line-height: 1.5;
    color: var(--lp-ink-soft);
    margin: 0;
  }

  .lp-lifestyle {
    max-width: 1160px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
  }
  .lp-how-it-works {
    max-width: 640px;
    margin: 0 auto 2rem;
    padding-left: 1.4rem;
    font-size: 1rem;
    line-height: 1.65;
    color: var(--lp-ink-soft);
  }
  .lp-how-it-works li { margin-bottom: .5rem; }
  .lp-lifestyle-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 1.5rem;
  }
  .lp-lifestyle-item { min-width: 0; }
  .lp-lifestyle-item img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 3px;
    background: #eee7d9;
    margin: 0 0 .6rem;
  }
  .lp-lifestyle-item figcaption {
    font-size: .85rem;
    color: var(--lp-ink-soft);
    text-align: center;
  }

  .lp-details {
    max-width: 720px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
  }
  .lp-details-list { margin: 0; }
  .lp-details-row {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding: .75rem 0;
    border-bottom: 1px solid var(--lp-line);
  }
  .lp-details-row dt { font-weight: 600; color: var(--lp-ink); }
  .lp-details-row dd { margin: 0; color: var(--lp-ink-soft); text-align: right; }

  /* Product Details specifically reads left-to-right (label, then value,
     both starting at the left edge) rather than the label/value-on-opposite
     -edges layout .lp-details-row otherwise defaults to (still used
     as-is by .lp-shopper-facts below). */
  .lp-details .lp-details-row { justify-content: flex-start; }
  .lp-details .lp-details-row dd { text-align: left; }

  .lp-trust {
    max-width: 720px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
    text-align: center;
  }
  .lp-trust-body {
    font-size: 1.02rem;
    line-height: 1.65;
    color: var(--lp-ink-soft);
    margin: 0 0 1.4rem;
  }
  .lp-trust-facts {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: .6rem;
  }
  .lp-trust-facts li {
    font-family: "JetBrains Mono", monospace;
    font-size: .78rem;
    border: 1px solid var(--lp-accent);
    color: var(--lp-accent);
    border-radius: 999px;
    padding: .35rem .9rem;
  }

  .lp-buyer-intent {
    max-width: 860px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
    text-align: center;
  }
  .lp-occasion-chips {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: .6rem;
  }
  .lp-occasion-chips li {
    font-size: .88rem;
    background: var(--lp-line);
    color: var(--lp-ink);
    border-radius: 999px;
    padding: .45rem 1.1rem;
  }

  .lp-trust-indicators {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: .5rem 1.2rem;
    margin: 1.2rem 0 0;
    padding: 0;
  }
  .lp-trust-indicators li {
    font-size: .82rem;
    color: var(--lp-ink-soft);
    padding-left: 1.1rem;
    position: relative;
  }
  .lp-trust-indicators li::before {
    content: "✓";
    position: absolute;
    left: 0;
    color: var(--lp-accent);
    font-weight: 600;
  }

  .lp-final-cta-image {
    width: 160px;
    height: 160px;
    object-fit: cover;
    border-radius: 3px;
    margin: 0 auto 1.5rem;
    display: block;
    background: #eee7d9;
  }
  .lp-final-cta-support {
    color: var(--lp-ink-soft);
    max-width: 46ch;
    margin: 0 auto 1.8rem;
  }

  .lp-price-line {
    max-width: 720px;
    margin: 0 auto;
    padding: 1.5rem 1.75rem 0;
    font-size: 1.05rem;
  }
  .lp-price-line .lp-price-was {
    text-decoration: line-through;
    color: var(--lp-ink-soft);
    margin-right: .5rem;
  }
  .lp-price-line .lp-sale-ends {
    display: block;
    font-size: .82rem;
    color: var(--lp-ink-soft);
    margin-top: .3rem;
  }

  .lp-shopper-facts {
    max-width: 720px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
  }
  .lp-shopper-facts dl {
    margin: 0;
  }
  .lp-shopper-facts .lp-details-row dt { font-weight: 600; color: var(--lp-ink); }
  .lp-shopper-facts .lp-details-row dd { margin: 0; color: var(--lp-ink-soft); text-align: right; }
  .lp-shopper-facts .lp-last-updated {
    margin: 1.2rem 0 0;
    font-size: .78rem;
    color: var(--lp-ink-soft);
  }
  .lp-shopper-facts .lp-returns-followup {
    margin: .6rem 0 0;
    font-size: .85rem;
    line-height: 1.5;
    color: var(--lp-ink-soft);
  }

  .lp-faq {
    max-width: 720px;
    margin: 0 auto;
    padding: 3.5rem 1.75rem;
  }
  .lp-faq-item {
    border-bottom: 1px solid var(--lp-line);
    padding: 1.1rem 0;
  }
  .lp-faq-item:last-child { border-bottom: none; }
  .lp-faq-question {
    font-weight: 600;
    margin: 0 0 .4rem;
  }
  .lp-faq-answer {
    color: var(--lp-ink-soft);
    margin: 0;
    line-height: 1.6;
  }

  .lp-buy-link {
    max-width: 720px;
    margin: 0 auto;
    padding: 1rem 1.75rem 0;
  }
  .lp-buy-link a {
    color: var(--lp-accent);
    font-weight: 600;
    text-decoration: none;
  }
  .lp-buy-link a:hover { text-decoration: underline; }

  .lp-who-makes-it, .lp-ways-to-pay, .lp-availability {
    max-width: 720px;
    margin: 0 auto;
    padding: .75rem 1.75rem 0;
    color: var(--lp-ink-soft);
    font-size: .92rem;
  }

  @media (max-width: 760px) {
    .lp-emotional-split { grid-template-columns: 1fr; gap: 1.75rem; }
    .lp-details-row { flex-direction: column; gap: .2rem; }
    .lp-details-row dd { text-align: left; }
  }
`;

function getHeroImage(listing) {
  return listing.images?.[0]?.url_fullxfull || listing.images?.[0]?.url_570xN || '';
}

const AVAILABILITY_LABELS = {
  sold_out: { cta: 'Sold Out', banner: 'This item is currently sold out.' },
  deactivated: { cta: 'Currently Unavailable', banner: 'This listing is no longer available.' },
};

// Kim's admin-only "example page" setting (is_example, migration
// 20261228000000) -- one place to edit the link/label/banner text for
// every example page at once, per her own request. EXAMPLE_CTA_URL is her
// own "turn 3 products into pages" Etsy listing, not the sample product's
// listing -- every buy button on an example page pitches LaunchNestAI
// itself, not the retired product the page happens to show.
export const EXAMPLE_CTA_URL = 'https://www.etsy.com/listing/4643850698/etsy-landing-page-maker-turn-3-product';
export const EXAMPLE_CTA_LABEL = 'Make a page like this';
export const EXAMPLE_BANNER_TEXT = 'This is an example page made with LaunchNestAI.';
// Shown under the hero and final_cta buttons only -- the plain-text buy_link
// line (renderBuyLinkSection) isn't styled as a button, so it doesn't carry
// this caption.
export const EXAMPLE_CTA_CAPTION = 'No Design Needed';

// originalPrice is only ever set (by server.js's refreshListingAvailability)
// when Etsy reports an active sale on the listing -- shown struck through
// above the sale price so a shopper sees the discount, not just a lower
// number with no context for why. saleEndsText also only ever appears
// alongside an actual discount, same as the price_line paragraph and FAQ
// answer it's duplicated from (see findPriceLineFact's caller) -- the badge
// now sits fully below the hero image (see .lp-price-tag's top/margin-top
// above) rather than overlapping it, so the extra line no longer crowds it.
function renderPriceTag(price, originalPrice, currencyCode, saleEndsText) {
  if (!price) return '';
  return `
    <div class="lp-price-tag lp-mono">
      ${originalPrice ? `<span class="lp-price-original">$${originalPrice}</span>` : ''}
      $${price}<span class="lp-currency">${escapeHtml(currencyCode ?? '')}</span>
      ${originalPrice && saleEndsText ? `<span class="lp-price-tag-sale-ends">${escapeHtml(saleEndsText)}</span>` : ''}
    </div>
  `;
}

// Shared by both v1 and v2 -- shows the seller's shop icon (when Etsy has
// one on file) next to the "Designed by" credit, so the page carries a bit
// of the seller's own branding, not just LaunchNestAI's default look.
function renderFooter(listing) {
  const shop = listing.shop;
  return `
    <footer class="lp-footer">
      <div class="lp-footer-credit">
        ${shop?.icon_url_fullxfull ? `<img src="${escapeHtml(shop.icon_url_fullxfull)}" alt="${escapeHtml(shop.shop_name)} shop icon" class="lp-shop-icon" />` : ''}
        Designed by <a href="${escapeHtml(shop?.url || listing.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shop?.shop_name || 'the seller')}</a> on Etsy
      </div>
      <p class="lp-footer-disclaimer">Etsy is a trademark of Etsy, Inc. This page is not created or endorsed by Etsy, Inc.</p>
    </footer>
  `;
}

// Every "Get Yours on Etsy" button on the page routes through here so
// there's one place deciding what happens once a live availability check
// (server.js's refreshListingAvailability) finds the listing sold out or
// gone -- swaps the button to a clear, honest label and sends shoppers to
// the shop's main page instead of a dead listing link.
// isExample short-circuits BEFORE the availability check, not after --
// an example page's underlying listing is deliberately retired (that's
// the whole reason it needed this setting), so every button here must
// always read as a normal, active-looking CTA pointed at Kim's own
// listing, never "Currently Unavailable" styling.
function renderCta(listing, ctaText, isExample) {
  if (isExample) {
    return `
      <a class="lp-cta" href="${escapeHtml(EXAMPLE_CTA_URL)}" target="_blank" rel="noopener noreferrer">${escapeHtml(EXAMPLE_CTA_LABEL)} →</a>
      <p class="lp-example-cta-caption">${escapeHtml(EXAMPLE_CTA_CAPTION)}</p>
    `;
  }
  const availability = listing.availability;
  if (availability && !availability.isAvailable) {
    const label = AVAILABILITY_LABELS[availability.reason]?.cta ?? 'Currently Unavailable';
    const fallbackUrl = listing.shop?.url || listing.url;
    return `<a class="lp-cta lp-cta-unavailable" href="${escapeHtml(fallbackUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} →</a>`;
  }
  return `<a class="lp-cta" href="${escapeHtml(listing.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ctaText)} →</a>`;
}

function renderAvailabilityBanner(listing, isExample) {
  if (isExample) {
    return `<div class="lp-availability-banner">${escapeHtml(EXAMPLE_BANNER_TEXT)}</div>`;
  }
  const availability = listing.availability;
  if (!availability || availability.isAvailable) return '';
  const message = AVAILABILITY_LABELS[availability.reason]?.banner ?? 'This listing is no longer available.';
  return `<div class="lp-availability-banner">${escapeHtml(message)}</div>`;
}

// The Back link only shows right after the seller creates the page (see
// server.js's /p/:param handling of the ?owner=1 marker) -- it's never shown
// to a shopper who received the page as a shared link. showBackLink alone
// decides whether it renders; the share bar's own "Copy link" button strips
// that marker when copying (and an inline script scrubs it from the address
// bar on load), so a shared/copied link never carries the marker onward.
//
// isHomepage is separate and only ever true for the homepage render (see
// server.js's GET /) -- this is the one landing page that also doubles as
// the site's entry point for existing customers, so it's the only one that
// needs a way back into the tool at /create.html. Copy link still shows
// here too -- it copies the canonical URL (see the click handler below),
// which for the homepage is just https://launchnestai.com/.
function renderShareBar(showBackLink, isHomepage) {
  return `
    <div class="lp-share-bar">
      ${showBackLink ? `<a class="lp-back-link" href="/my-pages.html">← Manage My Landing Pages</a>` : ''}
      ${isHomepage ? `<span class="lp-login-prompt">Already purchased? <a class="lp-login-link" href="/create.html"><span class="lp-login-text-full">Log in to create your pages →</span><span class="lp-login-text-short">Log in →</span></a></span>` : ''}
      <button type="button" id="lp-share-btn" class="lp-share-btn">Copy link</button>
    </div>
  `;
}

// A slim, quiet line only the homepage carries -- real customer /p/...
// pages never show this. Server-rendered (not injected by JS) so it's in
// the HTML search engines and AI assistants actually see.
function renderHomepageProofLine(isHomepage) {
  if (!isHomepage) return '';
  return `<p class="lp-homepage-proof">This landing page was made with LaunchNestAI from our own Etsy listing — the same way yours will be.</p>`;
}

function renderLandingPageBody({ listing, copy, price, originalPrice, showBackLink, isHomepage }) {
  const heroImage = getHeroImage(listing);
  const galleryImages = (listing.images || []).slice(1);
  const shop = listing.shop;

  return `
    <div class="lp-root">
      ${renderShareBar(showBackLink, isHomepage)}
      ${renderHomepageProofLine(isHomepage)}
      ${renderAvailabilityBanner(listing)}

      <section class="lp-hero">
        <div class="lp-hero-media">
          ${heroImage ? `<img src="${escapeHtml(heroImage)}" alt="${escapeHtml(listing.title)}" />` : ''}
          ${renderPriceTag(price, originalPrice, listing.price?.currency_code)}
        </div>
        <div class="lp-hero-content">
          <span class="lp-eyebrow">${escapeHtml(copy.eyebrow)}</span>
          <h1 class="lp-headline lp-display">${escapeHtml(copy.headline)}</h1>
          <p class="lp-subheadline">${escapeHtml(copy.subheadline)}</p>
          ${renderCta(listing, copy.cta)}
          <p class="lp-stock">${listing.availability?.isAvailable === false ? (listing.availability.reason === 'sold_out' ? 'Sold out' : 'No longer available') : `${listing.quantity} in stock`}${shop ? ` · Designed by ${escapeHtml(shop.shop_name)}` : ''}</p>
        </div>
      </section>

      <section class="lp-story">
        <p class="lp-pullquote">${escapeHtml(copy.story[0])}</p>
        <div class="lp-story-body">
          ${copy.story.slice(1).map(p => `<p>${escapeHtml(p)}</p>`).join('')}
        </div>
      </section>

      <section class="lp-highlights">
        <ul>
          ${copy.highlights.map(h => `<li>${escapeHtml(h)}</li>`).join('')}
        </ul>
      </section>

      ${galleryImages.length ? `
        <div class="lp-gallery">
          ${galleryImages.map(img => `<img src="${escapeHtml(img.url_570xN || img.url_fullxfull)}" alt="${escapeHtml(listing.title)}" loading="lazy" />`).join('')}
        </div>
      ` : ''}

      <section class="lp-final-cta">
        <h2 class="lp-display">Ready to make it yours?</h2>
        ${renderCta(listing, copy.cta)}
      </section>

      ${renderFooter(listing)}
    </div>
  `;
}

function renderHeroSection(section, imagesById, listing, price, originalPrice, saleEndsText, _isHomepage, isExample) {
  const image = imagesById.get(section.imageId);
  return `
    <section class="lp-hero">
      <div class="lp-hero-media">
        ${image ? `<img src="${escapeHtml(image.url)}" alt="${escapeHtml(listing.title)}" />` : ''}
        ${renderPriceTag(price, originalPrice, listing.price?.currency_code, saleEndsText)}
      </div>
      <div class="lp-hero-content">
        ${section.eyebrow ? `<span class="lp-eyebrow">${escapeHtml(section.eyebrow)}</span>` : ''}
        <h1 class="lp-headline lp-display">${escapeHtml(section.headline)}</h1>
        <p class="lp-subheadline">${escapeHtml(section.subheadline)}</p>
        ${renderCta(listing, section.ctaText, isExample)}
        ${section.trustIndicators.length ? `
          <ul class="lp-trust-indicators">
            ${section.trustIndicators.map(t => `<li>${escapeHtml(t)}</li>`).join('')}
          </ul>
        ` : ''}
      </div>
    </section>
  `;
}

function renderEmotionalStorySection(section, imagesById, listing) {
  const image = section.imageId ? imagesById.get(section.imageId) : null;
  const bodyHtml = section.body.map(p => `<p>${escapeHtml(p)}</p>`).join('');
  if (image) {
    return `
      <section class="lp-emotional-split">
        <div class="lp-emotional-media"><img src="${escapeHtml(image.url)}" alt="${escapeHtml(listing.title)}" loading="lazy" /></div>
        <div>
          <h2 class="lp-section-headline lp-display">${escapeHtml(section.headline)}</h2>
          <div class="lp-story-body">${bodyHtml}</div>
        </div>
      </section>
    `;
  }
  return `
    <section class="lp-emotional-centered">
      <h2 class="lp-section-headline lp-display">${escapeHtml(section.headline)}</h2>
      <div class="lp-story-body">${bodyHtml}</div>
    </section>
  `;
}

// Homepage-only overrides, keyed by the benefit card's own heading text
// (lowercased/trimmed) -- these two cards describe how LaunchNestAI itself
// works (AI-written copy, repurchase credits), not a fact about whatever
// product a seller's own /p/... page is selling, so neither lib/
// listingFacts.js nor the AI's generic benefits copy can state them. If a
// future regeneration rewords either heading enough to miss this match, the
// card just falls back to showing the AI's own unmodified text.
const HOMEPAGE_BENEFIT_OVERRIDES = {
  'copy written for you': {
    appendBody: 'AI writes the page copy from your listing details, and you can edit the text anytime. Your photos are never changed.',
  },
  'no subscription to cancel': {
    replaceBody: 'One purchase, three pages. Need more? Buy again on Etsy and 3 more pages are added to your account automatically. No new order number needed.',
  },
};

function renderBenefitsSection(section, _images, _listing, _price, _originalPrice, _saleEndsText, isHomepage) {
  return `
    <section class="lp-benefits">
      <h2 class="lp-section-headline lp-display">${escapeHtml(section.headline)}</h2>
      <div class="lp-benefits-grid">
        ${section.items.map(item => {
          const override = isHomepage ? HOMEPAGE_BENEFIT_OVERRIDES[item.heading?.trim().toLowerCase()] : null;
          const body = override?.replaceBody
            ?? (override?.appendBody ? `${item.body} ${override.appendBody}` : item.body);
          return `
          <div class="lp-benefit-card">
            <h3 class="lp-benefit-heading">${escapeHtml(item.heading)}</h3>
            <p class="lp-benefit-body">${escapeHtml(body)}</p>
          </div>
        `;
        }).join('')}
      </div>
    </section>
  `;
}

// Homepage-only: a plain-text "how it works" sequence for LaunchNestAI
// itself, not a fact about whatever product a seller's own /p/... page is
// selling -- so this can only ever belong here, gated on isHomepage, never
// derived from the AI's own (optional, re-wordable) lifestyle copy.
const HOMEPAGE_HOW_IT_WORKS_STEPS = [
  'Buy on Etsy and download your Start Guide right away.',
  'Log in, verify your order and pick the Etsy listing you want to feature.',
  'LaunchNestAI builds your page from your listing. Your first page takes about 5 minutes.',
  'Copy your page link and share it on Pinterest, Instagram, Facebook or in an email.',
];

function renderLifestyleSection(section, imagesById, _listing, _price, _originalPrice, _saleEndsText, isHomepage) {
  const items = section.items
    .map(item => ({ ...item, image: imagesById.get(item.imageId) }))
    .filter(item => item.image);
  if (!items.length) return '';
  return `
    <section class="lp-lifestyle">
      <h2 class="lp-section-headline lp-display">${escapeHtml(section.headline)}</h2>
      ${isHomepage ? `
        <ol class="lp-how-it-works">
          ${HOMEPAGE_HOW_IT_WORKS_STEPS.map(step => `<li>${escapeHtml(step)}</li>`).join('')}
        </ol>
      ` : ''}
      <div class="lp-lifestyle-grid">
        ${items.map(item => `
          <figure class="lp-lifestyle-item">
            <img src="${escapeHtml(item.image.url)}" alt="${escapeHtml(item.caption)}" loading="lazy" />
            <figcaption>${escapeHtml(item.caption)}</figcaption>
          </figure>
        `).join('')}
      </div>
    </section>
  `;
}

function renderProductDetailsSection(section) {
  return `
    <section class="lp-details">
      <h2 class="lp-section-headline lp-display">Product Details</h2>
      <dl class="lp-details-list">
        ${section.items.map(item => `
          <div class="lp-details-row">
            <dt>${escapeHtml(item.label)}</dt>
            <dd>${escapeHtml(item.value)}</dd>
          </div>
        `).join('')}
      </dl>
    </section>
  `;
}

// Homepage-only: what a seller needs before buying -- not a per-listing
// fact, so it can't come from lib/listingFacts.js or the AI's own trust
// copy (which is about the product being sold, not the requirements to buy
// LaunchNestAI itself). Every seller's own /p/... page has no equivalent.
const HOMEPAGE_TRUST_FOLLOWUP = "Before you buy, you'll need an Etsy shop, at least one active listing, and your Etsy order number to verify your purchase.";

function renderTrustSection(section, _images, _listing, _price, _originalPrice, _saleEndsText, isHomepage) {
  return `
    <section class="lp-trust">
      <h2 class="lp-section-headline lp-display">${escapeHtml(section.headline)}</h2>
      <p class="lp-trust-body">${section.body.map(p => escapeHtml(p)).join(' ')}</p>
      ${isHomepage ? `<p class="lp-trust-body">${escapeHtml(HOMEPAGE_TRUST_FOLLOWUP)}</p>` : ''}
      <ul class="lp-trust-facts">
        ${section.supportingFacts.map(f => `<li>${escapeHtml(f)}</li>`).join('')}
      </ul>
    </section>
  `;
}

function renderBuyerIntentSection(section) {
  return `
    <section class="lp-buyer-intent">
      <h2 class="lp-section-headline lp-display">${escapeHtml(section.headline)}</h2>
      <ul class="lp-occasion-chips">
        ${section.occasions.map(o => `<li>${escapeHtml(o)}</li>`).join('')}
      </ul>
    </section>
  `;
}

function renderFinalCtaSection(section, imagesById, listing, _price, _originalPrice, _saleEndsText, _isHomepage, isExample) {
  const image = section.imageId ? imagesById.get(section.imageId) : null;
  return `
    <section class="lp-final-cta">
      ${image ? `<img class="lp-final-cta-image" src="${escapeHtml(image.url)}" alt="${escapeHtml(listing.title)}" loading="lazy" />` : ''}
      <h2 class="lp-display">${escapeHtml(section.headline)}</h2>
      <p class="lp-final-cta-support">${escapeHtml(section.supportingText)}</p>
      ${renderCta(listing, section.ctaText, isExample)}
    </section>
  `;
}

// The sections below render facts built deterministically by
// lib/listingFacts.js, never AI copy -- see that file's header comment for
// why. Each one is independently omittable (both by toggle and by having
// nothing to show), so none of these ever render an empty shell.

// A plain-text, in-document-flow statement of price -- distinct from the
// hero's visually-styled lp-price-tag, specifically so an AI shopping
// assistant or any other text-based reader has one unambiguous sentence to
// extract, not a floating/absolutely-positioned element. Only ever shows a
// "was" price when priceLineFact.hasDiscount is true, i.e. only when Etsy
// itself reported an active discount -- never fabricated for urgency, the
// same rule renderPriceTag above already enforces independently.
function renderPriceLineSection(section) {
  const { priceLineFact } = section;
  const currency = priceLineFact.currency ? ` ${escapeHtml(priceLineFact.currency)}` : '';
  const saleEndsText = priceLineFact.saleEndsAt ? `Sale ends ${priceLineFact.saleEndsAt.formatted}.` : null;
  return `
    <p class="lp-price-line">
      ${priceLineFact.hasDiscount ? `<span class="lp-price-was">Regularly $${escapeHtml(priceLineFact.originalPrice)}${currency}</span>` : ''}
      Price: $${escapeHtml(priceLineFact.price)}${currency}
      ${saleEndsText ? `<span class="lp-sale-ends">${escapeHtml(saleEndsText)}</span>` : ''}
    </p>
  `;
}

// Homepage-only: a quiet support nudge shown right under "Returns: Not
// accepted" -- a real seller's /p/... page must never imply a visitor
// should message Kim about that seller's own listing.
const HOMEPAGE_RETURNS_SUPPORT_FOLLOWUP = "Stuck on setup? Message me and I'll help you get your pages live.";

function renderShopperFactsSection(section, _images, _listing, _price, _originalPrice, _saleEndsText, isHomepage) {
  const { facts } = section;
  const rows = [];
  if (facts.shipping) {
    rows.push([ 'Shipping', facts.shipping.isFree ? 'Free' : `$${facts.shipping.cost}${facts.shipping.currency ? ` ${facts.shipping.currency}` : ''}` ]);
  }
  if (facts.processingTime) rows.push(['Processing time', facts.processingTime.text]);
  if (facts.returnPolicy) {
    const { acceptsReturns, acceptsExchanges, windowDays } = facts.returnPolicy;
    let value;
    if (!acceptsReturns && !acceptsExchanges) {
      value = 'Not accepted';
    } else {
      const kinds = [acceptsReturns && 'Returns', acceptsExchanges && 'exchanges'].filter(Boolean).join(' & ');
      value = windowDays ? `${kinds} within ${windowDays} days` : kinds;
    }
    rows.push(['Returns', value]);
  }
  const showReturnsFollowup = isHomepage
    && facts.returnPolicy
    && !facts.returnPolicy.acceptsReturns
    && !facts.returnPolicy.acceptsExchanges;
  // Not "!rows.length" alone -- a listing with no shipping/processing/
  // returns on file but a real last_modified_timestamp (true for every
  // real listing) would otherwise lose its "Last updated" line entirely,
  // even though applyDeterministicSections only inserted this section
  // BECAUSE facts.lastUpdated was present.
  if (!rows.length && !facts.lastUpdated) return '';

  return `
    <section class="lp-shopper-facts">
      <h2 class="lp-section-headline lp-display">Shipping &amp; Policies</h2>
      ${rows.length ? `
        <dl class="lp-details-list">
          ${rows.map(([label, value]) => `
            <div class="lp-details-row">
              <dt>${escapeHtml(label)}</dt>
              <dd>${escapeHtml(value)}</dd>
            </div>
          `).join('')}
        </dl>
      ` : ''}
      ${showReturnsFollowup ? `<p class="lp-returns-followup">${escapeHtml(HOMEPAGE_RETURNS_SUPPORT_FOLLOWUP)}</p>` : ''}
      ${facts.lastUpdated ? `<p class="lp-last-updated">Last updated ${escapeHtml(facts.lastUpdated.formatted)}</p>` : ''}
    </section>
  `;
}

// Homepage-only: a first-person promise from Kim herself, about her own
// Etsy listing (the LaunchNestAI digital download) -- not part of the
// fact-based return-policy answer in lib/listingFacts.js, which is reused
// verbatim on every seller's own /p/... page and can't speak for them.
const HOMEPAGE_RETURN_POLICY_FOLLOWUP = "Digital downloads can't be returned, but if anything isn't working, message me through Etsy and I'll walk you through it.";

// Homepage-only Q&A about LaunchNestAI itself (not per-listing facts, so
// lib/listingFacts.js's buildFaqEntries can't produce these) -- appended to
// both the visible FAQ section and the FAQPage JSON-LD (see
// renderLandingPageDocument) so an AI assistant reading either one sees the
// same three answers. Requested 2026-12-08 (AI readability pass).
const HOMEPAGE_FAQ_ENTRIES = [
  {
    question: 'How long does it take?',
    answer: "Your first page takes about 5 minutes, from logging in to having a link you can share. Pages 2 and 3 are quicker because you're already set up.",
  },
  {
    question: 'Can I edit my page?',
    answer: "Yes. You can edit the text anytime. Your product photos stay exactly as they are on your Etsy listing and can't be changed.",
  },
  {
    question: 'What do I need before I buy?',
    answer: "An Etsy shop with at least one active listing. After you buy, you'll also need your Etsy order number to verify your purchase.",
  },
];

function renderFaqSection(section, _images, _listing, _price, _originalPrice, _saleEndsText, isHomepage) {
  const { entries } = section;
  if (!entries?.length) return '';
  const allEntries = isHomepage ? [...entries, ...HOMEPAGE_FAQ_ENTRIES] : entries;
  return `
    <section class="lp-faq">
      <h2 class="lp-section-headline lp-display">Questions &amp; Answers</h2>
      ${allEntries.map(e => `
        <div class="lp-faq-item">
          <p class="lp-faq-question">${escapeHtml(e.question)}</p>
          <p class="lp-faq-answer">${escapeHtml(e.answer)}</p>
          ${isHomepage && e.question === 'What is the return policy?' && e.answer === 'This item cannot be returned or exchanged.'
            ? `<p class="lp-faq-answer">${escapeHtml(HOMEPAGE_RETURN_POLICY_FOLLOWUP)}</p>`
            : ''}
        </div>
      `).join('')}
    </section>
  `;
}

// One clear, plain link back to the seller's own Etsy listing -- separate
// from the hero/final_cta buttons so there's a single unstyled <a> an AI
// shopping assistant (or anything else reading plain text) can find
// unambiguously. buyLinkFact.url/label already account for availability
// (see buildBuyLinkFact) -- never a second, independent availability check
// here.
function renderBuyLinkSection(section, _images, _listing, _price, _originalPrice, _saleEndsText, _isHomepage, isExample) {
  const { url, label } = isExample
    ? { url: EXAMPLE_CTA_URL, label: EXAMPLE_CTA_LABEL }
    : { url: section.buyLinkFact.url, label: section.buyLinkFact.label };
  return `
    <p class="lp-buy-link">
      <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} →</a>
    </p>
  `;
}

// Homepage-only: the generic deterministic fact (buildWhoMakesItFact in
// lib/listingFacts.js) reads listing.who_made + shop name and would say
// "This item is made by LaunchNestAI" -- technically true but impersonal
// for Kim's own page, where a named, specific claim reads better. Every
// seller's own /p/... page keeps the generic fact-based sentence.
const HOMEPAGE_WHO_MAKES_IT_TEXT = 'Made by Kim, an Etsy seller in Atlanta and the founder of LaunchNestAI.';

function renderWhoMakesItSection(section, _images, _listing, _price, _originalPrice, _saleEndsText, isHomepage) {
  const text = isHomepage ? HOMEPAGE_WHO_MAKES_IT_TEXT : section.whoMakesItFact.text;
  return `<p class="lp-who-makes-it">${escapeHtml(text)}</p>`;
}

// buildWaysToPayFact() states only that checkout always completes on Etsy
// (a fixed fact about how LaunchNestAI works, true for every page) -- never
// which specific payment methods Etsy offers a given buyer, since that
// varies by region and isn't backed by any listing field.
function renderWaysToPaySection(section) {
  if (!section.waysToPayFact?.text) return '';
  return `<p class="lp-ways-to-pay">${escapeHtml(section.waysToPayFact.text)}</p>`;
}

// Plain-text stock/availability statement -- built from listing.listing_type
// and listing.state/quantity (buildAvailabilityFact in lib/listingFacts.js),
// so an "Instant digital download, always available"-style line only ever
// appears for a listing that's genuinely a digital download, never assumed.
function renderAvailabilitySection(section) {
  if (!section.availabilityFact?.text) return '';
  return `<p class="lp-availability">${escapeHtml(section.availabilityFact.text)}</p>`;
}

const SECTION_RENDERERS = {
  hero: renderHeroSection,
  emotional_story: renderEmotionalStorySection,
  benefits: renderBenefitsSection,
  lifestyle: renderLifestyleSection,
  product_details: renderProductDetailsSection,
  trust: renderTrustSection,
  buyer_intent: renderBuyerIntentSection,
  final_cta: renderFinalCtaSection,
  price_line: renderPriceLineSection,
  shopper_facts: renderShopperFactsSection,
  faq: renderFaqSection,
  buy_link: renderBuyLinkSection,
  who_makes_it: renderWhoMakesItSection,
  ways_to_pay: renderWaysToPaySection,
  availability: renderAvailabilitySection,
};

// Shared by renderLandingPageBodyV2 (the hero badge) and
// renderLandingPageDocument (Product JSON-LD's priceValidUntil) so both
// read the exact same priceLineFact rather than two separate lookups.
function findPriceLineFact(pagePlan) {
  return pagePlan.sections.find(s => s.type === 'price_line')?.priceLineFact ?? null;
}

function renderLandingPageBodyV2({ listing, pagePlan, price, originalPrice, showBackLink, isHomepage, isExample }) {
  const imagesById = new Map(pagePlan.images.map(img => [img.id, img]));
  // Read from the price_line section itself (not recomputed here) so the
  // hero badge and the price_line paragraph can never disagree -- one
  // already-formatted string, reused everywhere it's shown. An example
  // page never has a price_line section at all (lib/examplePage.js strips
  // it), so this is just null there -- renderPriceTag already treats a
  // null price as "don't show a price tag."
  const priceLineFact = findPriceLineFact(pagePlan);
  const saleEndsText = priceLineFact?.saleEndsAt ? `Sale ends ${priceLineFact.saleEndsAt.formatted}.` : null;
  const sectionsHtml = pagePlan.sections
    .map(section => SECTION_RENDERERS[section.type](section, imagesById, listing, price, originalPrice, saleEndsText, isHomepage, isExample))
    .join('');

  return `
    <div class="lp-root">
      ${renderShareBar(showBackLink, isHomepage)}
      ${renderHomepageProofLine(isHomepage)}
      ${renderAvailabilityBanner(listing, isExample)}
      ${sectionsHtml}
      ${renderFooter(listing)}
    </div>
  `;
}

// The page's display title -- shared by the <title>/og:title tags here and
// by the admin panel's per-page list, so both describe a page the same way.
export function getPageTitle({ schemaVersion, pagePlan, copy }) {
  return schemaVersion === 2 ? pagePlan.sections[0].headline : copy.headline;
}

// name/url/sameAs are the same on every page -- a fixed statement of who
// publishes these pages, true regardless of which listing's page this is,
// which both Product JSON-LD and general SEO practice expect somewhere on
// a commerce page. logo is different: it must be LaunchNestAI's own shop
// icon, never whichever seller's listing this particular page happens to
// be about, so it's only ever included on the homepage render, where
// `listing` genuinely is LaunchNestAI's own Etsy listing.
function buildOrganizationJsonLd({ listing, isHomepage }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'LaunchNestAI',
    url: 'https://launchnestai.com/',
    sameAs: ['https://www.etsy.com/shop/LaunchNestAI'],
    ...(isHomepage && listing.shop?.icon_url_fullxfull ? { logo: listing.shop.icon_url_fullxfull } : {}),
  };
}

export function renderLandingPageDocument({ listing, copy, pagePlan, price, originalPrice, colors, pageUrl, canonicalUrl, indexable = true, schemaVersion, showBackLink, isHomepage, isExample }) {
  let styles = LP_STYLES;
  if (colors?.accent && colors?.accentWarm) {
    styles = styles
      .replace(/--lp-accent:\s*#[0-9a-fA-F]{6};/, `--lp-accent: ${colors.accent};`)
      .replace(/--lp-accent-warm:\s*#[0-9a-fA-F]{6};/, `--lp-accent-warm: ${colors.accentWarm};`);
  }

  const isV2 = schemaVersion === 2;
  if (isV2) {
    styles += LP_STYLES_V2;
  }
  const bodyHtml = isV2
    ? renderLandingPageBodyV2({ listing, pagePlan, price, originalPrice, showBackLink, isHomepage, isExample })
    : renderLandingPageBody({ listing, copy, price, originalPrice, showBackLink, isHomepage });

  const heroSection = isV2 ? pagePlan.sections[0] : null;
  const ogTitle = getPageTitle({ schemaVersion, pagePlan, copy });
  // Only the homepage gets the "| LaunchNestAI" brand suffix -- a regular
  // /p/... page is about a seller's own product, not LaunchNestAI itself,
  // so branding its title the same way would be wrong.
  const pageTitle = isHomepage ? `${ogTitle} | LaunchNestAI` : ogTitle;
  const ogDescription = isV2 ? heroSection.subheadline : copy.subheadline;
  const heroImage = isV2
    ? (pagePlan.images.find(img => img.id === heroSection.imageId)?.url || getHeroImage(listing))
    : getHeroImage(listing);

  // Standard schema.org Product/Offer markup -- separate from the FAQPage
  // JSON-LD above, and built from whatever `listing`/`price` this call
  // actually received (the live-refreshed values on every /p/:id view, same
  // as the price tag and buy link), so availability/price here can't go
  // stale the way the old AI-written headline did.
  const availabilityFact = isV2 ? buildAvailabilityFact(listing) : null;
  const priceLineFact = isV2 ? findPriceLineFact(pagePlan) : null;
  const productJsonLd = (isV2 && price) ? {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: listing.title,
    description: ogDescription,
    ...(heroImage ? { image: [heroImage] } : {}),
    offers: {
      '@type': 'Offer',
      // The real Etsy listing, not this page's own URL -- schema.org's
      // Offer.url is where the item can actually be bought, and that's
      // always Etsy, never launchnestai.com itself (checkout always stays
      // on Etsy, see CLAUDE.md).
      url: listing.url,
      priceCurrency: listing.price?.currency_code || 'USD',
      price,
      availability: availabilityFact?.schemaAvailability || 'https://schema.org/InStock',
      // dateOnly is already timezone-corrected (see buildPriceLineFact) --
      // schema.org's priceValidUntil wants a plain date, and only ever
      // appears alongside an actual, not-yet-ended discount.
      ...(priceLineFact?.saleEndsAt ? { priceValidUntil: priceLineFact.saleEndsAt.dateOnly } : {}),
    },
  } : null;

  // Homepage-only: merges HOMEPAGE_FAQ_ENTRIES (see renderFaqSection above,
  // which renders the same three Q&A into the visible page) into the
  // FAQPage JSON-LD too, so an AI assistant reading either the page or just
  // its structured data sees the identical three answers. Builds a fresh
  // FAQPage from scratch if pagePlan.faqJsonLd is somehow null (no
  // fact-based FAQ entries at all) rather than skipping these three.
  const homepageFaqJsonLd = isHomepage
    ? {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        ...(pagePlan?.faqJsonLd?.mainEntity ?? []),
        ...HOMEPAGE_FAQ_ENTRIES.map(e => ({ '@type': 'Question', name: e.question, acceptedAnswer: { '@type': 'Answer', text: e.answer } })),
      ],
    }
    : pagePlan?.faqJsonLd;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(pageTitle)}</title>
<meta name="description" content="${escapeHtml(ogDescription)}" />
${!indexable ? '<meta name="robots" content="noindex, follow" />' : ''}
${canonicalUrl ? `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />` : ''}
<meta property="og:type" content="website" />
<meta property="og:title" content="${escapeHtml(pageTitle)}" />
<meta property="og:description" content="${escapeHtml(ogDescription)}" />
${heroImage ? `<meta property="og:image" content="${escapeHtml(heroImage)}" />` : ''}
${(canonicalUrl || pageUrl) ? `<meta property="og:url" content="${escapeHtml(canonicalUrl || pageUrl)}" />` : ''}
${isHomepage ? `<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(pageTitle)}" />
<meta name="twitter:description" content="${escapeHtml(ogDescription)}" />
${heroImage ? `<meta name="twitter:image" content="${escapeHtml(heroImage)}" />` : ''}` : ''}
${isV2 && homepageFaqJsonLd ? `<script type="application/ld+json">${safeJsonLd(homepageFaqJsonLd)}</script>` : ''}
${productJsonLd ? `<script type="application/ld+json">${safeJsonLd(productJsonLd)}</script>` : ''}
<script type="application/ld+json">${safeJsonLd(buildOrganizationJsonLd({ listing, isHomepage }))}</script>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,600;1,500&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet" />
<style>${styles}</style>
</head>
<body>
${bodyHtml}
<script>
// The ?owner=1 marker that unlocks the Back link above is only meant for
// the seller's own tab right after creating the page -- scrubbing it from
// the address bar here means a copy-paste of the visible URL (instead of
// clicking Copy link below) still produces a clean, shareable link.
if (window.location.search.includes('owner=')) {
  history.replaceState(null, '', window.location.pathname);
}
document.getElementById('lp-share-btn')?.addEventListener('click', async () => {
  const btn = document.getElementById('lp-share-btn');
  const original = btn.textContent;
  try {
    // Always this page's own URL, never window.location.href (see the
    // ?owner=1 comment above) and never <link rel="canonical"> either --
    // canonical is an SEO signal for crawlers, not a share target. A page
    // canonicalized to the homepage (same listing as the homepage, see
    // lib/duplicateListings.js) still has its own real, viewable URL, and
    // that's what Copy Link must hand out -- not the homepage's URL.
    await navigator.clipboard.writeText(window.location.origin + window.location.pathname);
    btn.textContent = 'Copied!';
  } catch {
    btn.textContent = 'Copy failed';
  }
  setTimeout(() => { btn.textContent = original; }, 1500);
});
<\/script>
</body>
</html>`;
}

export function renderNotFoundPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Page not found</title>
<style>
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #F8F5EF;
    color: #1D1B17;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 100vh;
    margin: 0;
    text-align: center;
  }
  .wrap { padding: 2rem; }
  h1 { font-size: 1.4rem; margin: 0 0 .5rem; }
  p { color: #57534A; }
</style>
</head>
<body>
  <div class="wrap">
    <h1>This page doesn't exist</h1>
    <p>The link may be broken, or the page may have been removed.</p>
  </div>
</body>
</html>`;
}
