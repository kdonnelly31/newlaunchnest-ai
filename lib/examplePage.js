// Backs the admin-only "example page" setting (is_example, migration
// 20261228000000) -- Kim flags one of her own landing pages (whose Etsy
// listing is deliberately retired) as a sample of what LaunchNestAI makes.
// This strips every purchase-related section and FAQ entry from an
// already-assembled pagePlan, leaving the headline/photos/story/benefits/
// materials/size alone. Pure and synchronous: server.js calls this instead
// of the live Etsy availability check (see GET /p/:param) -- an example
// page's underlying listing is never re-checked, so a later Etsy refresh
// can't bring the old "Currently Unavailable" state back.
import { buildFaqJsonLd } from './listingFacts.js';

// Each of these sections is entirely about buying the sample product --
// price, sale timing, in-stock/digital-availability wording, and
// shipping/processing/returns/checkout-on-Etsy facts -- so none of them
// belong on a page whose point is "here's what LaunchNestAI makes," not
// "here's how to buy this blanket." product_details/who_makes_it/benefits/
// lifestyle/buyer_intent describe the PRODUCT, not the transaction, and
// stay untouched.
const HIDDEN_SECTION_TYPES = new Set(['price_line', 'availability', 'shopper_facts', 'ways_to_pay']);

// Mirrors the fixed question templates buildFaqEntries (lib/listingFacts.js)
// generates for exactly the facts behind the hidden sections above --
// matched by question text since that's the one thing guaranteed to be
// stable, unlike the (possibly live-refreshed) answer text next to it.
const HIDDEN_FAQ_QUESTIONS = new Set([
  'How much does it cost?',
  'Is this available now?',
  'What does shipping cost?',
  'How long until it ships?',
  'What is the return policy?',
]);

export function applyExamplePageOverrides(pagePlan) {
  const sections = pagePlan.sections
    .filter(section => !HIDDEN_SECTION_TYPES.has(section.type))
    .map(section => {
      if (section.type !== 'faq') return section;
      return { ...section, entries: section.entries.filter(entry => !HIDDEN_FAQ_QUESTIONS.has(entry.question)) };
    });

  const faqEntries = sections.find(section => section.type === 'faq')?.entries ?? [];

  return {
    // null, not omitted -- renderPriceTag (lib/landingPageTemplate.js)
    // already treats a falsy price as "show no price tag at all," and
    // renderLandingPageDocument only builds Product JSON-LD when price is
    // truthy, so this one change is what keeps every hidden product price
    // out of the page search engines see too.
    price: null,
    originalPrice: null,
    pagePlan: { ...pagePlan, sections, faqJsonLd: buildFaqJsonLd(faqEntries) },
  };
}
