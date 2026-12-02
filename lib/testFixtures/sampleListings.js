// Stage 0's proposed test set: 10 synthetic listings covering the spread of
// real-world shapes a seller's actual Etsy data takes -- a full listing, a
// sale, variations, blank optional fields, a messy description, a digital
// good with no shipping, missing processing time, personalization, and a
// sold-out item. Each export pairs the raw Etsy-shaped input (`listing`,
// `shippingProfile`, `returnPolicy`, `inventory`, `priceInfo`) with
// `expect`, the facts an accurate page must show -- computed independently
// here from the raw input fields, not by calling the extraction code being
// tested, so lib/pageGeneration.e2e.test.js is a genuine cross-check rather
// than the extraction code grading its own homework.
//
// These are synthetic, not pulled from a real shop -- see the Stage 2
// report for why (an offline/no-API-cost run was chosen over a live run
// against real Etsy listings and the real Anthropic API).

const IMAGE = { url_fullxfull: 'https://img.etsystatic.com/sample-full.jpg', url_570xN: 'https://img.etsystatic.com/sample-570.jpg' };

function money(amount, currency_code = 'USD') {
  return { amount: Math.round(amount * 100), divisor: 100, currency_code };
}

export const SAMPLE_LISTINGS = [
  {
    name: '1. Standard listing -- full shipping/returns, no variations, no sale',
    listing: {
      listing_id: 1, url: 'https://www.etsy.com/listing/1/stoneware-mug',
      title: 'Hand-Thrown Stoneware Mug', description: 'A simple mug, thrown by hand.',
      price: money(24), tags: ['mug', 'pottery'], materials: ['Stoneware'],
      shop: { shop_name: 'Modiva', shop_id: 100, url: 'https://www.etsy.com/shop/Modiva' },
      images: [IMAGE],
      processing_min: 1, processing_max: 3,
      item_length: 4, item_width: 4, item_height: 5, item_dimensions_unit: 'in',
      item_weight: 12, item_weight_unit: 'oz',
      who_made: 'i_did', origin_country_iso: 'US',
      has_variations: false, is_personalizable: false,
      shipping_profile_id: 500, return_policy_id: 700,
      last_modified_timestamp: 1700000000,
      listing_type: 'physical', state: 'active', quantity: 5,
    },
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: money(5) }] },
    returnPolicy: { accepts_returns: true, accepts_exchanges: true, return_deadline: 30 },
    inventory: null,
    priceInfo: { price: '24.00', originalPrice: null },
    expect: {
      price: '24.00', hasDiscount: false,
      shippingCost: '5.00', shippingFree: false,
      processingText: 'Ships in 1-3 business days',
      returns: { acceptsReturns: true, acceptsExchanges: true, windowDays: 30 },
      materials: ['Stoneware'],
      dimensions: '4 x 4 x 5 in',
      whoMakesIt: 'This item is made by Modiva. Made and shipped from the US.',
      lastUpdatedIso: new Date(1700000000 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '2. No discount, no shipping profile on file',
    listing: {
      listing_id: 2, url: 'https://www.etsy.com/listing/2/wool-scarf',
      title: 'Hand-Knit Wool Scarf', description: 'Knit from undyed wool.',
      price: money(38), tags: ['scarf'], materials: ['Wool'],
      shop: { shop_name: 'Modiva', shop_id: 100 },
      images: [IMAGE],
      processing_min: 2, processing_max: 4,
      who_made: 'i_did',
      has_variations: false, is_personalizable: false,
      shipping_profile_id: null, return_policy_id: 700,
      last_modified_timestamp: 1700000001,
      listing_type: 'physical', state: 'active', quantity: 8,
    },
    shippingProfile: null, // no shipping_profile_id -- getShippingProfile is never even called in server.js
    returnPolicy: { accepts_returns: true, accepts_exchanges: false, return_deadline: 14 },
    inventory: null,
    priceInfo: { price: '38.00', originalPrice: null },
    expect: {
      price: '38.00', hasDiscount: false,
      shippingCost: null,
      processingText: 'Ships in 2-4 business days',
      returns: { acceptsReturns: true, acceptsExchanges: false, windowDays: 14 },
      materials: ['Wool'],
      dimensions: null,
      whoMakesIt: 'This item is made by Modiva.', // no origin_country_iso anywhere -- no US sentence
      lastUpdatedIso: new Date(1700000001 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '3. Active sale (discounted price)',
    listing: {
      listing_id: 3, url: 'https://www.etsy.com/listing/3/necklace',
      title: 'Freshwater Pearl Necklace', description: 'Single strand, hand-knotted.',
      price: money(60), tags: ['necklace'], materials: ['Freshwater pearl', 'Sterling silver'],
      shop: { shop_name: 'Modiva', shop_id: 100 },
      images: [IMAGE],
      processing_min: 1, processing_max: 1,
      who_made: 'i_did', origin_country_iso: 'US',
      has_variations: false, is_personalizable: false,
      shipping_profile_id: 500, return_policy_id: 700,
      last_modified_timestamp: 1700000002,
      listing_type: 'physical', state: 'active', quantity: 2,
    },
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: money(0) }] }, // free shipping
    returnPolicy: { accepts_returns: false, accepts_exchanges: false, return_deadline: null },
    inventory: null,
    priceInfo: { price: '45.00', originalPrice: '60.00', saleEndsAt: 1798779599 }, // 25% off
    expect: {
      price: '45.00', hasDiscount: true, originalPrice: '60.00',
      saleEndsAtIso: new Date(1798779599 * 1000).toISOString(),
      shippingCost: '0.00', shippingFree: true,
      processingText: 'Ships in 1 business day',
      returns: { acceptsReturns: false, acceptsExchanges: false, windowDays: null },
      materials: ['Freshwater pearl', 'Sterling silver'],
      dimensions: null,
      whoMakesIt: 'This item is made by Modiva. Made and shipped from the US.',
      lastUpdatedIso: new Date(1700000002 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '4. Has variations (color/size options)',
    listing: {
      listing_id: 4, url: 'https://www.etsy.com/listing/4/tote-bag',
      title: 'Canvas Tote Bag', description: 'Heavy canvas, screen-printed.',
      price: money(28), tags: ['tote'], materials: ['Cotton canvas'],
      shop: { shop_name: 'Modiva', shop_id: 100 },
      images: [IMAGE],
      processing_min: 3, processing_max: 5,
      who_made: 'i_did',
      has_variations: true, is_personalizable: false,
      shipping_profile_id: 500, return_policy_id: 700,
      last_modified_timestamp: 1700000003,
      listing_type: 'physical', state: 'active', quantity: 20,
    },
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: money(4.5) }] },
    returnPolicy: { accepts_returns: true, accepts_exchanges: true, return_deadline: 30 },
    inventory: {
      products: [
        { property_values: [{ property_name: 'Color', values: ['Natural'] }] },
        { property_values: [{ property_name: 'Color', values: ['Black'] }, { property_name: 'Size', values: ['Large'] }] },
      ],
    },
    priceInfo: { price: '28.00', originalPrice: null },
    expect: {
      price: '28.00', hasDiscount: false,
      shippingCost: '4.50', shippingFree: false,
      processingText: 'Ships in 3-5 business days',
      returns: { acceptsReturns: true, acceptsExchanges: true, windowDays: 30 },
      materials: ['Cotton canvas'],
      dimensions: null,
      options: [{ name: 'Color', values: ['Natural', 'Black'] }, { name: 'Size', values: ['Large'] }],
      whoMakesIt: 'This item is made by Modiva.',
      lastUpdatedIso: new Date(1700000003 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '5. Blank materials AND blank dimensions',
    listing: {
      listing_id: 5, url: 'https://www.etsy.com/listing/5/print',
      title: 'Botanical Print', description: 'An art print.',
      price: money(15), tags: ['print'], materials: [],
      shop: { shop_name: 'Modiva', shop_id: 100 },
      images: [IMAGE],
      processing_min: 1, processing_max: 2,
      who_made: 'i_did',
      has_variations: false, is_personalizable: false,
      shipping_profile_id: 500, return_policy_id: 700,
      last_modified_timestamp: 1700000004,
      listing_type: 'physical', state: 'active', quantity: 15,
    },
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: money(3) }] },
    returnPolicy: { accepts_returns: true, accepts_exchanges: true, return_deadline: 30 },
    inventory: null,
    priceInfo: { price: '15.00', originalPrice: null },
    expect: {
      price: '15.00', hasDiscount: false,
      shippingCost: '3.00', shippingFree: false,
      processingText: 'Ships in 1-2 business days',
      returns: { acceptsReturns: true, acceptsExchanges: true, windowDays: 30 },
      materials: null, // blank on the listing -- must be left out, never guessed
      dimensions: null, // blank on the listing -- must be left out, never guessed
      whoMakesIt: 'This item is made by Modiva.',
      lastUpdatedIso: new Date(1700000004 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '6. Long, messy description + a collective of makers',
    listing: {
      listing_id: 6, url: 'https://www.etsy.com/listing/6/quilt',
      title: 'Patchwork Quilt',
      description: 'ok so this quilt!! is made from scrap fabric we collect over MONTHS from other projects in our studio, every single piece is different which means no two quilts will EVER be the same, we hand quilt everything ourselves using a technique passed down through three generations of our family and honestly it takes forever but its so worth it, washable, durable, will last decades if cared for, perfect for a bed or a couch or even hung on a wall as art, we ship these folded in a reusable cotton bag not plastic because we care about the planet!!',
      price: money(180), tags: ['quilt'], materials: ['Cotton scraps', 'Cotton batting'],
      shop: { shop_name: 'Modiva', shop_id: 100 },
      images: [IMAGE],
      processing_min: 7, processing_max: 14,
      who_made: 'collective',
      has_variations: false, is_personalizable: false,
      shipping_profile_id: 500, return_policy_id: 700,
      last_modified_timestamp: 1700000005,
      listing_type: 'physical', state: 'active', quantity: 3,
    },
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: money(12) }] },
    returnPolicy: { accepts_returns: true, accepts_exchanges: false, return_deadline: 14 },
    inventory: null,
    priceInfo: { price: '180.00', originalPrice: null },
    expect: {
      price: '180.00', hasDiscount: false,
      shippingCost: '12.00', shippingFree: false,
      processingText: 'Ships in 7-14 business days',
      returns: { acceptsReturns: true, acceptsExchanges: false, windowDays: 14 },
      materials: ['Cotton scraps', 'Cotton batting'],
      dimensions: null,
      whoMakesIt: 'This item is made by a collective of makers, including Modiva.',
      lastUpdatedIso: new Date(1700000005 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '7. Digital download -- no discount, no shipping at all',
    listing: {
      listing_id: 7, url: 'https://www.etsy.com/listing/7/planner',
      title: 'Printable Weekly Planner', description: 'A PDF you print at home.',
      price: money(6), tags: ['printable'], materials: [],
      shop: { shop_name: 'Modiva', shop_id: 100 },
      images: [IMAGE],
      processing_min: null, processing_max: null, // digital -- no processing time
      who_made: 'i_did',
      has_variations: false, is_personalizable: false,
      shipping_profile_id: null, return_policy_id: null, // digital -- no shipping, no returns
      last_modified_timestamp: 1700000006,
      listing_type: 'download', state: 'active', quantity: 999,
    },
    shippingProfile: null,
    returnPolicy: null,
    inventory: null,
    priceInfo: { price: '6.00', originalPrice: null },
    expect: {
      price: '6.00', hasDiscount: false,
      shippingCost: null,
      processingText: null,
      returns: null,
      materials: null,
      dimensions: null,
      whoMakesIt: 'This item is made by Modiva.',
      lastUpdatedIso: new Date(1700000006 * 1000).toISOString(),
      availabilityText: 'Instant digital download — available now.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '8. No processing time set',
    listing: {
      listing_id: 8, url: 'https://www.etsy.com/listing/8/earrings',
      title: 'Hammered Copper Earrings', description: 'Lightweight hammered copper.',
      price: money(22), tags: ['earrings'], materials: ['Copper'],
      shop: { shop_name: 'Modiva', shop_id: 100 },
      images: [IMAGE],
      processing_min: null, processing_max: null,
      who_made: 'i_did', origin_country_iso: 'US',
      has_variations: false, is_personalizable: false,
      shipping_profile_id: 500, return_policy_id: 700,
      last_modified_timestamp: 1700000007,
      listing_type: 'physical', state: 'active', quantity: 6,
    },
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: money(4) }] },
    returnPolicy: { accepts_returns: true, accepts_exchanges: true, return_deadline: 30 },
    inventory: null,
    priceInfo: { price: '22.00', originalPrice: null },
    expect: {
      price: '22.00', hasDiscount: false,
      shippingCost: '4.00', shippingFree: false,
      processingText: null, // blank on the listing -- must be left out, never guessed
      returns: { acceptsReturns: true, acceptsExchanges: true, windowDays: 30 },
      materials: ['Copper'],
      dimensions: null,
      whoMakesIt: 'This item is made by Modiva. Made and shipped from the US.',
      lastUpdatedIso: new Date(1700000007 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '9. Personalization required, with seller instructions',
    listing: {
      listing_id: 9, url: 'https://www.etsy.com/listing/9/name-necklace',
      title: 'Custom Name Necklace', description: 'Personalized with any name.',
      price: money(32), tags: ['necklace'], materials: ['Sterling silver'],
      shop: { shop_name: 'Modiva', shop_id: 100 },
      images: [IMAGE],
      processing_min: 3, processing_max: 5,
      who_made: 'i_did',
      has_variations: false,
      is_personalizable: true, personalization_is_required: true,
      personalization_instructions: 'Enter the name exactly as it should appear, up to 12 characters.',
      shipping_profile_id: 500, return_policy_id: 700,
      last_modified_timestamp: 1700000008,
      listing_type: 'physical', state: 'active', quantity: 10,
    },
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: money(5) }] },
    returnPolicy: { accepts_returns: false, accepts_exchanges: false, return_deadline: null },
    inventory: null,
    priceInfo: { price: '32.00', originalPrice: null },
    expect: {
      price: '32.00', hasDiscount: false,
      shippingCost: '5.00', shippingFree: false,
      processingText: 'Ships in 3-5 business days',
      returns: { acceptsReturns: false, acceptsExchanges: false, windowDays: null },
      materials: ['Sterling silver'],
      dimensions: null,
      personalization: { required: true, instructions: 'Enter the name exactly as it should appear, up to 12 characters.' },
      whoMakesIt: 'This item is made by Modiva.',
      lastUpdatedIso: new Date(1700000008 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
    },
  },

  {
    name: '10. Available at creation, sold out by the time it\'s viewed',
    listing: {
      listing_id: 10, url: 'https://www.etsy.com/listing/10/vase',
      title: 'Ceramic Bud Vase', description: 'A single small vase.',
      price: money(19), tags: ['vase'], materials: ['Ceramic'],
      shop: { shop_name: 'Modiva', shop_id: 100, url: 'https://www.etsy.com/shop/Modiva' },
      images: [IMAGE],
      processing_min: 2, processing_max: 3,
      who_made: 'i_did',
      has_variations: false, is_personalizable: false,
      shipping_profile_id: 500, return_policy_id: 700,
      last_modified_timestamp: 1700000009,
      listing_type: 'physical', state: 'active', quantity: 1,
    },
    shippingProfile: { shipping_profile_destinations: [{ primary_cost: money(6) }] },
    returnPolicy: { accepts_returns: true, accepts_exchanges: true, return_deadline: 30 },
    inventory: null,
    priceInfo: { price: '19.00', originalPrice: null },
    expect: {
      price: '19.00', hasDiscount: false,
      shippingCost: '6.00', shippingFree: false,
      processingText: 'Ships in 2-3 business days',
      returns: { acceptsReturns: true, acceptsExchanges: true, windowDays: 30 },
      materials: ['Ceramic'],
      dimensions: null,
      whoMakesIt: 'This item is made by Modiva.',
      lastUpdatedIso: new Date(1700000009 * 1000).toISOString(),
      availabilityText: 'In stock.', schemaAvailability: 'https://schema.org/InStock',
      // Simulated live view, after creation, with the listing now sold out --
      // see the '10.' tests in pageGeneration.e2e.test.js.
      atSoldOutView: {
        buyLinkUrl: 'https://www.etsy.com/shop/Modiva', buyLinkLabel: 'Sold Out',
        availabilityText: 'Currently out of stock.', schemaAvailability: 'https://schema.org/OutOfStock',
      },
    },
  },
];
