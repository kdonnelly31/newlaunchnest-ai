import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeOlderPages } from './duplicateListings.js';

const SITE_URL = 'https://launchnestai.com';

// Minimal stand-in for the slice of the supabase-js query builder this
// module actually calls (.from().select/update().eq().neq().maybeSingle()) --
// each chain is "thenable" so `await` resolves it without a real client.
function makeAdmin({ rows, failOn } = {}) {
  const calls = [];
  function freshChain() {
    const state = { table: null, op: 'select', payload: null, filters: {}, single: false };
    const chain = {
      from(table) { state.table = table; return chain; },
      select() { state.op = 'select'; return chain; },
      update(patch) { state.op = 'update'; state.payload = patch; return chain; },
      eq(col, val) { state.filters[col] = val; return chain; },
      neq(col, val) { state.filters[`${col}__neq`] = val; return chain; },
      maybeSingle() { state.single = true; return chain; },
      then(resolve, reject) {
        calls.push({ table: state.table, op: state.op, payload: state.payload, filters: { ...state.filters } });
        const failure = failOn?.(state);
        if (failure) return Promise.resolve({ data: null, error: failure }).then(resolve, reject);
        if (state.op !== 'select') return Promise.resolve({ data: null, error: null }).then(resolve, reject);

        const matched = (rows ?? []).filter(r =>
          r.listing_id === state.filters.listing_id &&
          r.id !== state.filters['id__neq'] &&
          (state.filters.is_homepage === undefined || Boolean(r.is_homepage) === state.filters.is_homepage));
        const data = state.single ? (matched[0] ? { id: matched[0].id } : null) : matched.map(r => ({ id: r.id }));
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return chain;
  }
  return { from: () => freshChain(), calls };
}

test('canonicalizeOlderPages: no-op when the listing has no other pages', async () => {
  const admin = makeAdmin({ rows: [] });
  const result = await canonicalizeOlderPages({
    supabaseAdmin: admin, listingId: 4601734929, primaryPageId: 'new-id', primarySlug: 'a-mug', primaryShortId: 'new1234', siteUrl: SITE_URL,
  });
  assert.deepEqual(result, { updated: 0, canonicalUrl: `${SITE_URL}/p/a-mug-new1234` });
  // Only the select ran -- no pointless update calls when there's nothing to update.
  assert.equal(admin.calls.filter(c => c.op === 'update').length, 0);
});

test('canonicalizeOlderPages: points every older page at the new primary and clears the primary\'s own canonical_url', async () => {
  const rows = [
    { id: 'old-1', listing_id: 4601734929 },
    { id: 'old-2', listing_id: 4601734929 },
  ];
  const admin = makeAdmin({ rows });
  const result = await canonicalizeOlderPages({
    supabaseAdmin: admin, listingId: 4601734929, primaryPageId: 'new-id', primarySlug: 'a-mug', primaryShortId: 'new1234', siteUrl: SITE_URL,
  });
  assert.deepEqual(result, { updated: 2, canonicalUrl: `${SITE_URL}/p/a-mug-new1234` });

  const updates = admin.calls.filter(c => c.op === 'update');
  assert.equal(updates.length, 2);
  // Primary's own canonical_url is cleared first (in case it was itself a
  // stale duplicate before becoming primary again).
  assert.deepEqual(updates[0].payload, { canonical_url: null });
  assert.equal(updates[0].filters.id, 'new-id');
  // The older pages are pointed at the primary, scoped by listing_id and
  // excluding the primary itself.
  assert.deepEqual(updates[1].payload, { canonical_url: `${SITE_URL}/p/a-mug-new1234` });
  assert.equal(updates[1].filters.listing_id, 4601734929);
  assert.equal(updates[1].filters['id__neq'], 'new-id');
});

test('canonicalizeOlderPages: defers the new page to the homepage instead of making it primary', async () => {
  const rows = [
    { id: 'homepage-row', listing_id: 4569723339, is_homepage: true },
  ];
  const admin = makeAdmin({ rows });
  const result = await canonicalizeOlderPages({
    supabaseAdmin: admin, listingId: 4569723339, primaryPageId: 'new-id', primarySlug: 'a-mug', primaryShortId: 'new1234', siteUrl: SITE_URL,
  });
  assert.deepEqual(result, { updated: 1, canonicalUrl: `${SITE_URL}/` });

  const updates = admin.calls.filter(c => c.op === 'update');
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].payload, { canonical_url: `${SITE_URL}/` });
  assert.equal(updates[0].filters.id, 'new-id');
});

test('canonicalizeOlderPages: never touches the homepage row itself', async () => {
  const rows = [{ id: 'homepage-row', listing_id: 4569723339, is_homepage: true }];
  const admin = makeAdmin({ rows });
  await canonicalizeOlderPages({
    supabaseAdmin: admin, listingId: 4569723339, primaryPageId: 'new-id', primarySlug: 'a-mug', primaryShortId: 'new1234', siteUrl: SITE_URL,
  });
  const updates = admin.calls.filter(c => c.op === 'update');
  assert.ok(updates.every(u => u.filters.id !== 'homepage-row'), 'the homepage row must never be updated');
});

test('canonicalizeOlderPages: the usual newest-wins rule still applies when no homepage row exists for this listing', async () => {
  const rows = [{ id: 'old-1', listing_id: 4601734929 }];
  const admin = makeAdmin({ rows });
  const result = await canonicalizeOlderPages({
    supabaseAdmin: admin, listingId: 4601734929, primaryPageId: 'new-id', primarySlug: 'a-mug', primaryShortId: 'new1234', siteUrl: SITE_URL,
  });
  assert.deepEqual(result, { updated: 1, canonicalUrl: `${SITE_URL}/p/a-mug-new1234` });
});

test('canonicalizeOlderPages: throws if the lookup query fails', async () => {
  const admin = makeAdmin({ rows: [], failOn: state => state.op === 'select' ? { message: 'db down' } : null });
  await assert.rejects(
    () => canonicalizeOlderPages({ supabaseAdmin: admin, listingId: 1, primaryPageId: 'x', primarySlug: 'x', primaryShortId: 'xxxxxxxx', siteUrl: SITE_URL }),
    err => err.message === 'db down',
  );
});

test('canonicalizeOlderPages: throws if the update fails', async () => {
  const rows = [{ id: 'old-1', listing_id: 1 }];
  const admin = makeAdmin({ rows, failOn: state => state.op === 'update' ? { message: 'write failed' } : null });
  await assert.rejects(
    () => canonicalizeOlderPages({ supabaseAdmin: admin, listingId: 1, primaryPageId: 'new-id', primarySlug: 'x', primaryShortId: 'xxxxxxxx', siteUrl: SITE_URL }),
    err => err.message === 'write failed',
  );
});
