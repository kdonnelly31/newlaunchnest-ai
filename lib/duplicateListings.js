import { buildPageUrl } from './sitemap.js';

// When a seller re-generates a page for a listing she already has one for
// (e.g. refreshing stale AI copy), the newest page becomes "primary" and
// every other page for that same listing_id gets canonicalized to it --
// every /p/ page is noindex regardless (see server.js's GET /p/:param), so
// this isn't about sitemap inclusion; it's so a crawler that does follow a
// link to an older page anyway is told, via its canonical tag, to credit
// the primary page instead of treating each as separate content. Older
// pages stay fully viewable either way.
//
// Requires the service-role client: this can reach across every row for
// a listing_id regardless of which user's RLS session created the new page.
export async function canonicalizeOlderPages({ supabaseAdmin, listingId, primaryPageId, primarySlug, primaryShortId, siteUrl }) {
  // A listing's homepage row (is_homepage) is permanently primary, no
  // matter when other pages for the same listing were created -- the usual
  // "newest wins" rule never applies here. The new page defers to the
  // homepage directly instead of the homepage ever deferring to it.
  const { data: homepageRow, error: homepageError } = await supabaseAdmin
    .from('landing_pages')
    .select('id')
    .eq('listing_id', listingId)
    .eq('is_homepage', true)
    .maybeSingle();
  if (homepageError) throw homepageError;

  if (homepageRow && homepageRow.id !== primaryPageId) {
    const homepageUrl = `${siteUrl}/`;
    const { error: deferError } = await supabaseAdmin
      .from('landing_pages')
      .update({ canonical_url: homepageUrl })
      .eq('id', primaryPageId);
    if (deferError) throw deferError;
    return { updated: 1, canonicalUrl: homepageUrl };
  }

  const canonicalUrl = buildPageUrl(siteUrl, { slug: primarySlug, shortId: primaryShortId });

  const { data: others, error: selectError } = await supabaseAdmin
    .from('landing_pages')
    .select('id')
    .eq('listing_id', listingId)
    .neq('id', primaryPageId);
  if (selectError) throw selectError;
  if (!others?.length) return { updated: 0, canonicalUrl };

  // The primary itself must not carry a stale canonical_url from a previous
  // round (e.g. it used to be the oldest page in an even older pair) --
  // clear it so it's unambiguously its own canonical.
  const { error: clearError } = await supabaseAdmin
    .from('landing_pages')
    .update({ canonical_url: null })
    .eq('id', primaryPageId);
  if (clearError) throw clearError;

  const { error: updateError } = await supabaseAdmin
    .from('landing_pages')
    .update({ canonical_url: canonicalUrl })
    .eq('listing_id', listingId)
    .neq('id', primaryPageId);
  if (updateError) throw updateError;

  return { updated: others.length, canonicalUrl };
}
