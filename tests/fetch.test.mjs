// The model download's retries (web/js/fetch.js), against a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchChunks, retryable } from "../web/js/fetch.js";

const body = (parts, breakAfter) => ({
  getReader() {
    let i = 0;
    return {
      read: async () => {
        if (breakAfter !== undefined && i === breakAfter) throw new TypeError("network error");
        return i < parts.length ? { done: false, value: parts[i++] } : { done: true };
      },
    };
  },
});
const ok = (parts, breakAfter) => ({ ok: true, status: 200, body: body(parts, breakAfter) });
const status = (s) => ({ ok: false, status: s });
const noSleep = { sleep: async () => {} };
function fake(...replies) {
  const calls = [];
  return { calls, fetchFn: async (u) => { calls.push(u); const r = replies.shift(); if (r instanceof Error) throw r; return r; } };
}
const a = new Uint8Array([1, 2]), b = new Uint8Array([3]);

test("a 500 is tried again and the second answer is used", async () => {
  const f = fake(status(500), ok([a, b]));
  assert.deepEqual(await fetchChunks("x", { ...f, ...noSleep }), [a, b]);
  assert.equal(f.calls.length, 2);
});

test("a dropped connection is tried again", async () => {
  const f = fake(new TypeError("Failed to fetch"), ok([a]));
  assert.deepEqual(await fetchChunks("x", { ...f, ...noSleep }), [a]);
});

test("a body broken off mid-stream starts over, and progress is taken back", async () => {
  const f = fake(ok([a, b], 1), ok([a, b]));
  let total = 0;
  const got = await fetchChunks("x", { ...f, ...noSleep, onBytes: (n) => (total += n) });
  assert.deepEqual(got, [a, b]);
  assert.equal(total, 3);
});

test("a 404 fails at once", async () => {
  const f = fake(status(404));
  await assert.rejects(fetchChunks("x", { ...f, ...noSleep }), /x: HTTP 404/);
  assert.equal(f.calls.length, 1);
});

test("gives up after the last try, waiting longer each time", async () => {
  const f = fake(status(503), status(500), status(502), status(500));
  const waits = [];
  await assert.rejects(fetchChunks("x", { ...f, wait: 100, sleep: async (ms) => waits.push(ms) }), /HTTP 500/);
  assert.equal(f.calls.length, 4);
  assert.deepEqual(waits, [100, 200, 400]);
});

test("which statuses are retried", () => {
  assert.deepEqual([500, 502, 503, 408, 429, 404, 403].map(retryable), [true, true, true, true, true, false, false]);
});
