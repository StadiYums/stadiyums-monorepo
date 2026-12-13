import assert from "node:assert/strict";
import test from "node:test";
import { canTransition, normalizeItems, seatKey } from "./policy.ts";

test("fulfillment is role- and runner-bound", () => {
  assert.ok(canTransition("vendor","received","preparing",false));
  assert.ok(canTransition("vendor","preparing","ready",false));
  assert.ok(canTransition("runner","ready","out_for_delivery",false));
  assert.equal(canTransition("runner","out_for_delivery","delivered",false), false);
  assert.ok(canTransition("runner","out_for_delivery","delivered",true));
  assert.equal(canTransition("vendor","ready","delivered",true), false);
  assert.equal(canTransition("stadium","delivered","cancelled",false), false);
});
test("invalid or noncanonical seats cannot reach lookup", () => {
  assert.equal(seatKey(" 101-a-4 "), "101-A-4");
  assert.equal(seatKey("A-4"), null);
  assert.equal(seatKey("101-a-4-5"), null);
});
test("canonicalizes orders for idempotency and enforces basket bounds", () => {
  assert.deepEqual(normalizeItems([{id:"b",qty:2},{id:"a",qty:1}]), [{id:"a",qty:1},{id:"b",qty:2}]);
  assert.equal(normalizeItems([{id:"x",qty:1},{id:"x",qty:2}]),null);
  assert.equal(normalizeItems([{id:"a",qty:5},{id:"b",qty:5},{id:"c",qty:3}]),null);
});
