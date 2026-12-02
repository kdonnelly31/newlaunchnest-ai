import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notifyIndexNow } from './indexNow.js';

function fakeFetch(response) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({ url, options });
    if (response instanceof Error) throw response;
    return response;
  };
  impl.calls = calls;
  return impl;
}

test('notifyIndexNow: skips without throwing when key/host/urls are missing', async () => {
  assert.deepEqual(await notifyIndexNow({ key: null, host: 'launchnestai.com', urls: ['https://launchnestai.com/p/1'] }), { skipped: true });
  assert.deepEqual(await notifyIndexNow({ key: 'abc', host: null, urls: ['https://launchnestai.com/p/1'] }), { skipped: true });
  assert.deepEqual(await notifyIndexNow({ key: 'abc', host: 'launchnestai.com', urls: [] }), { skipped: true });
});

test('notifyIndexNow: POSTs the expected payload to the real IndexNow endpoint', async () => {
  const fetchImpl = fakeFetch({ ok: true, status: 200 });
  await notifyIndexNow({ key: 'abc123', host: 'launchnestai.com', urls: ['https://launchnestai.com/p/1'], fetchImpl });
  const [call] = fetchImpl.calls;
  assert.equal(call.url, 'https://api.indexnow.org/indexnow');
  assert.equal(call.options.method, 'POST');
  const body = JSON.parse(call.options.body);
  assert.deepEqual(body, {
    host: 'launchnestai.com',
    key: 'abc123',
    keyLocation: 'https://launchnestai.com/abc123.txt',
    urlList: ['https://launchnestai.com/p/1'],
  });
});

test('notifyIndexNow: returns ok:true on a 200 response', async () => {
  const result = await notifyIndexNow({ key: 'abc', host: 'launchnestai.com', urls: ['https://launchnestai.com/p/1'], fetchImpl: fakeFetch({ ok: true, status: 200 }) });
  assert.deepEqual(result, { ok: true, status: 200 });
});

test('notifyIndexNow: never throws on a non-ok response -- logs and returns ok:false', async () => {
  const fetchImpl = fakeFetch({ ok: false, status: 422, text: async () => 'Invalid key' });
  const result = await notifyIndexNow({ key: 'abc', host: 'launchnestai.com', urls: ['https://launchnestai.com/p/1'], fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(result.status, 422);
});

test('notifyIndexNow: never throws when the network call itself fails', async () => {
  const result = await notifyIndexNow({ key: 'abc', host: 'launchnestai.com', urls: ['https://launchnestai.com/p/1'], fetchImpl: fakeFetch(new Error('network down')) });
  assert.equal(result.ok, false);
  assert.match(result.error, /network down/);
});

test('notifyIndexNow: aborts rather than hanging past the given timeout', async () => {
  const slowFetch = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const start = Date.now();
  const result = await notifyIndexNow({ key: 'abc', host: 'launchnestai.com', urls: ['https://launchnestai.com/p/1'], fetchImpl: slowFetch, timeoutMs: 50 });
  assert.ok(Date.now() - start < 1000, 'must not hang anywhere near a full second for a 50ms timeout');
  assert.equal(result.ok, false);
});
