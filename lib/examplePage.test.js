import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyExamplePageOverrides } from './examplePage.js';

function minimalPagePlan(overrides = {}) {
  return {
    images: [],
    sections: [
      { type: 'hero', headline: 'A Lovely Throw', ctaText: 'Get Yours on Etsy' },
      { type: 'price_line', priceLineFact: { price: '42.00', hasDiscount: false } },
      { type: 'availability', availabilityFact: { text: 'In stock.' } },
      {
        type: 'shopper_facts',
        facts: { shipping: { isFree: true }, processingTime: { text: '1-2 days' }, returnPolicy: { acceptsReturns: false, acceptsExchanges: false } },
      },
      { type: 'ways_to_pay', waysToPayFact: { text: 'Checkout completes on Etsy.' } },
      { type: 'product_details', items: [{ label: 'Title', value: 'A Lovely Throw' }] },
      { type: 'who_makes_it', whoMakesItFact: { text: 'Made by a seller.' } },
      { type: 'buy_link', buyLinkFact: { url: 'https://etsy.com/listing/1', label: 'Buy on Etsy' } },
      {
        type: 'faq',
        entries: [
          { question: 'How much does it cost?', answer: '$42.00.' },
          { question: 'Is this available now?', answer: 'In stock.' },
          { question: 'What does shipping cost?', answer: 'Free shipping.' },
          { question: 'How long until it ships?', answer: '1-2 days.' },
          { question: 'What is the return policy?', answer: 'This item cannot be returned or exchanged.' },
          { question: 'What is it made of?', answer: 'Cotton, polyester.' },
          { question: 'Can this be personalized?', answer: 'Yes, personalization is available for this item.' },
        ],
      },
      { type: 'final_cta', headline: 'Ready to make it yours?', ctaText: 'Get Yours on Etsy' },
    ],
    ...overrides,
  };
}

test('applyExamplePageOverrides: strips every purchase-related section', () => {
  const { pagePlan } = applyExamplePageOverrides(minimalPagePlan());
  const types = pagePlan.sections.map(s => s.type);
  assert.ok(!types.includes('price_line'));
  assert.ok(!types.includes('availability'));
  assert.ok(!types.includes('shopper_facts'));
  assert.ok(!types.includes('ways_to_pay'));
});

test('applyExamplePageOverrides: keeps non-purchase sections untouched, same order', () => {
  const { pagePlan } = applyExamplePageOverrides(minimalPagePlan());
  const types = pagePlan.sections.map(s => s.type);
  assert.deepEqual(types, ['hero', 'product_details', 'who_makes_it', 'buy_link', 'faq', 'final_cta']);
});

test('applyExamplePageOverrides: removes the price/availability/shipping/processing/returns FAQ entries', () => {
  const { pagePlan } = applyExamplePageOverrides(minimalPagePlan());
  const faqSection = pagePlan.sections.find(s => s.type === 'faq');
  const questions = faqSection.entries.map(e => e.question);
  assert.deepEqual(questions, ['What is it made of?', 'Can this be personalized?']);
});

test('applyExamplePageOverrides: rebuilds faqJsonLd from the filtered entries only', () => {
  const { pagePlan } = applyExamplePageOverrides(minimalPagePlan());
  const names = pagePlan.faqJsonLd.mainEntity.map(e => e.name);
  assert.deepEqual(names, ['What is it made of?', 'Can this be personalized?']);
  assert.ok(!names.some(q => q.includes('cost') || q.includes('available') || q.includes('shipping') || q.includes('ships') || q.includes('return')));
});

test('applyExamplePageOverrides: faqJsonLd is null when every FAQ entry was hidden', () => {
  const plan = minimalPagePlan();
  const faqSection = plan.sections.find(s => s.type === 'faq');
  faqSection.entries = faqSection.entries.filter(e => e.question === 'How much does it cost?');
  const { pagePlan } = applyExamplePageOverrides(plan);
  assert.equal(pagePlan.faqJsonLd, null);
});

test('applyExamplePageOverrides: nulls price and originalPrice', () => {
  const result = applyExamplePageOverrides(minimalPagePlan());
  assert.equal(result.price, null);
  assert.equal(result.originalPrice, null);
});

test('applyExamplePageOverrides: tolerates a pagePlan with no FAQ section at all', () => {
  const plan = minimalPagePlan();
  plan.sections = plan.sections.filter(s => s.type !== 'faq');
  const { pagePlan } = applyExamplePageOverrides(plan);
  assert.equal(pagePlan.faqJsonLd, null);
  assert.ok(!pagePlan.sections.some(s => s.type === 'faq'));
});

test('applyExamplePageOverrides: does not mutate the input pagePlan', () => {
  const plan = minimalPagePlan();
  const originalSectionCount = plan.sections.length;
  applyExamplePageOverrides(plan);
  assert.equal(plan.sections.length, originalSectionCount);
  assert.ok(plan.sections.some(s => s.type === 'price_line'));
});
