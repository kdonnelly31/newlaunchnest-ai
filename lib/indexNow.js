// IndexNow (https://www.indexnow.org/) lets Bing/Yandex/etc. know a URL
// changed without waiting for their own crawl schedule. This app runs as a
// Vercel serverless function, not a long-lived server -- there's no
// reliable way to truly "fire and forget" work after a response is sent
// (the function can be frozen the moment the response flushes), so this is
// awaited inline with a short timeout instead: slow enough to usually
// succeed, short enough to never meaningfully delay a publish, and it never
// throws, so a down/slow IndexNow endpoint can never break page creation or
// editing.
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
const DEFAULT_TIMEOUT_MS = 3000;

export async function notifyIndexNow({ key, host, urls, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (!key || !host || !urls?.length) return { skipped: true };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host, key, keyLocation: `https://${host}/${key}.txt`, urlList: urls }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error(`IndexNow submission failed (${res.status}): ${body}`);
      return { ok: false, status: res.status };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    console.error('IndexNow submission failed:', err.message);
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timeout);
  }
}
