import { before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SiteFooter } from "../src/components/layout/site-footer";

const require = createRequire(import.meta.url);
require.extensions[".css"] = () => {};
let privacy: typeof import("../src/app/privacy/page").default;
let terms: typeof import("../src/app/terms/page").default;
before(async () => {
  privacy = (await import("../src/app/privacy/page")).default;
  terms = (await import("../src/app/terms/page")).default;
});

test("both legal pages render public content and a generic operator contact without a session", () => {
  for (const [Page, title] of [[privacy, "Privacy Policy"], [terms, "Terms of Service"]] as const) {
    const html = renderToStaticMarkup(createElement(Page));
    assert.match(html, new RegExp(`<h1>${title}</h1>`));
    assert.match(html, /id="main-content"/);
    assert.match(html, /the operator of this instance/);
    assert.match(html, /href="\/privacy"/);
    assert.match(html, /href="\/terms"/);
    assert.doesNotMatch(html, /Sign in to read|<form|Lorem ipsum|TODO|example\.com/);
  }
});

test("privacy describes individually shared profiles and nickname-only regular standings", () => {
  const html = renderToStaticMarkup(createElement(privacy));
  for (const fact of ["Your real name is visible to you and authorized administrators", "individual student profile", "The regular leaderboard displays nicknames", "Administrators can also see real names", "Authorized administrators can see your verified school Google email", "Other students cannot see your email", "Google OAuth", "Supabase", "Vercel", "WebP", "authentication cookies", "local storage", "session storage", "self-service account-deletion", "fixed retention or deletion period"])
    assert.ok(html.includes(fact), fact);
  assert.doesNotMatch(html, /GDPR certified|COPPA compliant|guaranteed deletion|30 days|sell your data/);
});

test("the shared public footer exposes both legal documents on the homepage", () => {
  const html = renderToStaticMarkup(createElement(SiteFooter));
  assert.match(html, /aria-label="Legal information"/);
  assert.match(html, /href="\/privacy"/);
  assert.match(html, /href="\/terms"/);
});
