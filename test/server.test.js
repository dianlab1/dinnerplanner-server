const test = require("node:test");
const assert = require("node:assert");
const dns = require("dns/promises");
const { findRecipeInHtml } = require("../recipe");
const { isPrivateAddress } = require("../fetch-page");
const app = require("../server");

const page = (...blocks) =>
  blocks.map(b => `<script type="application/ld+json">${typeof b === "string" ? b : JSON.stringify(b)}</script>`).join("");
const soup = { "@type": "Recipe", name: "Soup" };

test("finds a recipe however the site wraps it", () => {
  const wrapped = {
    plain: page(soup),
    list: page([{ "@type": "WebSite" }, soup]),
    graph: page({ "@graph": [{ "@type": "WebPage" }, soup] }),
    mainEntity: page({ "@type": "WebPage", mainEntity: soup }),
    afterBrokenBlock: page("{oops", soup),
    beforeOtherGraph: page(soup, { "@graph": [{ "@type": "WebPage" }] })
  };
  for (const [name, html] of Object.entries(wrapped)) {
    assert.equal(findRecipeInHtml(html)?.name, "Soup", name);
  }
  assert.equal(findRecipeInHtml(page({ ...soup, "@type": ["Recipe", "NewsArticle"] })).name, "Soup");
  assert.equal(findRecipeInHtml(page({ "@type": "WebSite" })), null);
  assert.equal(findRecipeInHtml("<p>Hello</p>"), null);
});

test("knows private addresses from public ones", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.0.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "2606:4700::1111"]) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test("answers requests", async t => {
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise(done => server.once("listening", done));

  const realFetch = global.fetch;
  const ask = async url => {
    const query = url === undefined ? "" : "?url=" + encodeURIComponent(url);
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/api/recipe${query}`);
    return { status: response.status, body: await response.json() };
  };

  const pages = {
    "https://food.test/soup": () => new Response(page(soup)),
    "https://food.test/none": () => new Response("<p>No recipe</p>"),
    "https://food.test/blocked": () => new Response("", { status: 403 }),
    "https://food.test/moved": () => new Response("", { status: 301, headers: { location: "/soup" } }),
    "https://food.test/sneaky": () => new Response("", { status: 302, headers: { location: "http://127.0.0.1/" } }),
    "https://food.test/loop": () => new Response("", { status: 302, headers: { location: "/loop" } })
  };
  t.mock.method(dns, "lookup", async host => [{ address: host === "food.test" ? "93.184.216.34" : host }]);
  t.mock.method(global, "fetch", async url => pages[String(url)]());

  assert.deepEqual(await ask("https://food.test/soup"), { status: 200, body: soup });
  assert.equal((await ask("https://food.test/moved")).body.name, "Soup");
  assert.equal((await ask("https://food.test/none")).status, 404);
  assert.match((await ask("https://food.test/blocked")).body.error, /doesn't let apps/);
  assert.match((await ask("https://food.test/sneaky")).body.error, /public website/);
  assert.match((await ask("https://food.test/loop")).body.error, /redirecting/);
  for (const bad of [undefined, "", "soup", "file:///etc/passwd", "http://127.0.0.1:3000/", "http://[::1]/"]) {
    assert.equal((await ask(bad)).status, 400, String(bad));
  }
});
