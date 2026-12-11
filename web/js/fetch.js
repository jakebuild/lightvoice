// Downloading a model file (or one `.partN` piece of it) without giving up on
// the first hiccup: a host's passing 5xx, a dropped connection or a body that
// breaks off mid-stream is tried again after a short wait, so one bad request
// does not fail the whole ~150 MB first load. A 4xx (a missing file) fails at once.

/** Status codes worth asking again for: the host's own errors, a timeout, rate limiting. */
export const retryable = (status) => status >= 500 || status === 408 || status === 429;

/**
 * Fetch `url` and return its body as chunks. `onBytes(n)` reports progress; when an
 * attempt fails after sending some bytes it is called with the negative count, so
 * a running total stays right. Tries `tries` times, waiting `wait`, 2×, 4× … ms.
 */
export async function fetchChunks(url, { tries = 4, wait = 1000, onBytes = () => {}, fetchFn = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let attempt = 1; ; attempt++) {
    const chunks = [];
    let got = 0;
    try {
      const res = await fetchFn(url);
      if (!res.ok) {
        const err = new Error(`${url}: HTTP ${res.status}`);
        err.retry = retryable(res.status);
        throw err;
      }
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return chunks;
        chunks.push(value);
        got += value.length;
        onBytes(value.length);
      }
    } catch (e) {
      if (got) onBytes(-got);
      // A network failure (TypeError from fetch, a broken stream) has no `retry` flag: try again.
      if (e.retry === false || attempt >= tries) throw e;
      await sleep(wait * 2 ** (attempt - 1));
    }
  }
}
