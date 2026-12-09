import { test } from "node:test";
import assert from "node:assert/strict";
import { sign, verify, stripSecret } from "../src/signing.js";

test("golden vector: demo secret (whsec_c2VjcmV0)", () => {
  const body = Buffer.from('{"id":"u_42"}', "utf8");
  assert.equal(sign("whsec_c2VjcmV0", "msg_evt_1", 1700000000, body), "v1,RPhuXDDoCa6hCEuNfAt4etskUq9a4PxmFDRuCxyz8R8=");
});

test("golden vector: single-byte base64 secret", () => {
  assert.equal(sign("whsec_YQ==", "msg_1", 1700000000, Buffer.from("hello")), "v1,GzPHeqx/dEeUVbwm7SzmlW1pG0UOANfRz2BgIE764uE=");
});

test("golden vector: non-base64 secret falls back to utf8", () => {
  assert.equal(sign("not-base64!", "msg_2", 1700000000, Buffer.from("hello")), "v1,/Ag08oMqBJmQNqzwhH4WwAaNdaxr1hwPtBV1ApuaXds=");
});

test("verify accepts fresh signature, rejects tampered body and stale timestamp", () => {
  const secret = "whsec_c2VjcmV0";
  const body = Buffer.from('{"id":"u_42"}');
  const now = 1700000000;
  const sig = sign(secret, "msg_evt_1", now, body);
  assert.equal(verify(secret, "msg_evt_1", now, body, sig, 300, now), true);
  assert.equal(verify(secret, "msg_evt_1", now, Buffer.from('{"id":"evil"}'), sig, 300, now), false);
  assert.equal(verify(secret, "msg_evt_1", now, body, sig, 300, now + 301), false);
  // multiple signatures (key rotation): second one matches
  assert.equal(verify(secret, "msg_evt_1", now, body, `v1,bogus ${sig}`, 300, now), true);
});

test("stripSecret strips prefix and decodes base64", () => {
  assert.deepEqual(stripSecret("whsec_c2VjcmV0"), Buffer.from("secret"));
  assert.deepEqual(stripSecret("hello!"), Buffer.from("hello!"));
});
