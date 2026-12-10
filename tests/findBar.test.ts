import test from "node:test";
import assert from "node:assert/strict";
import { resultLabel, smartCase } from "../src/term/findBar.ts";

test("smart case: lowercase or caseless queries ignore case", () => {
  assert.equal(smartCase("error").caseSensitive, false);
  assert.equal(smartCase("에러 42").caseSensitive, false);
  assert.equal(smartCase("src/main.ts:12").caseSensitive, false);
});

test("smart case: any capital letter makes it case-sensitive", () => {
  assert.equal(smartCase("Error").caseSensitive, true);
  assert.equal(smartCase("ÉTÉ").caseSensitive, true);
  assert.equal(smartCase("ΣΦ").caseSensitive, true);
});

test("result label", () => {
  assert.equal(resultLabel("", 0, 3), "");
  assert.equal(resultLabel("x", -1, 0), "No results");
  assert.equal(resultLabel("x", 0, 3), "1/3");
  assert.equal(resultLabel("x", 2, 3), "3/3");
  assert.equal(resultLabel("x", -1, 1000), "1000+ matches");
});
