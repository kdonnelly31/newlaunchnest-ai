import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeOlderPages } from './duplicateListings.js';

const SITE_URL = 'https://launchnestai.com';

// Minimal stand-in for the slice of the supabase-js query builder this
// module actually calls (.from().select/update().eq().neq()) -- each
// chain is "thenable" so `await` resolves it without a real client.
function makeAdmin({ rows, failOn } = {}) {
  const calls = [];
  function freshChain() {
    const state = { table: null, op: 'select', payload: null, filters: {} };
    const chain = {
      from(table) { state.table = table; return chain; },
      select() { state.op = 'select'; return chain; },
      update(patch) { state.op = 'update'; state.payload = patch; return chain; },
      eq(col, val) { state.filters[col] = val; return chain; },
      neq(col, val) { state.filters[`${col}__neq`] = val; return chain; },
      then(resolve, reject) {
        calls.push({ table: state.table, op: state.op, payload: state.payload, filters: { ...state.filters } });
        const failure = failOn?.(state);
        const result = failure
          ? { data: null, error: failure }
          : state.op === 'select'
            ? { data: (rows ?? []).filter(r => r.listing_id === state.filters.listing_id && r.id !== state.filters['id__neq']).map(r => ({ id: r.id })), error: null }
            : { data: null, error: null };
        return Promise.resolve(result).then(resolve, reject);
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
