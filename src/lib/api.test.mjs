import assert from "node:assert/strict";
import { test } from "node:test";

// A new query string makes Node load the file again with the current env.
async function backendUrl(nodeEnv, apiUrl) {
  process.env.NODE_ENV = nodeEnv;
  process.env.NEXT_PUBLIC_API_URL = apiUrl;
  return (await import(`./api.ts?${nodeEnv}-${apiUrl}`)).BACKEND_URL;
}

test("development never falls back to the live backend", async () => {
  assert.equal(await backendUrl("development", ""), "http://localhost:5000");
  assert.match(await backendUrl("production", ""), /onrender\.com$/);
  assert.equal(await backendUrl("development", "https://example.com/api/"), "https://example.com");
});
