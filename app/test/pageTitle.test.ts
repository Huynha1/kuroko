import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutSiteName } from "../src/lib/pageTitle.ts";

test("withoutSiteName: the site's name at the end goes", () => {
  assert.equal(withoutSiteName("[ABC-123] Enable tracing in staging - Jira"), "[ABC-123] Enable tracing in staging");
  assert.equal(withoutSiteName("Q3 plan - Google Docs"), "Q3 plan");
  assert.equal(withoutSiteName("feat: add search · Pull Request #12 · owner/repo"), "feat: add search · Pull Request #12");
  assert.equal(withoutSiteName("Inbox | Example Mail"), "Inbox");
});

test("withoutSiteName: titles without one are left alone", () => {
  assert.equal(withoutSiteName("Example Domain"), "Example Domain");
  assert.equal(withoutSiteName("ABC-123"), "ABC-123");
  assert.equal(withoutSiteName("Go - a long description of something that is not a site name at all"), "Go - a long description of something that is not a site name at all");
  assert.equal(withoutSiteName("Hi - Jira"), "Hi - Jira");
});
