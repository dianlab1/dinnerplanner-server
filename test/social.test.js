const test = require("node:test");
const assert = require("node:assert");
const dns = require("dns/promises");
const { socialSite, fetchCaption } = require("../social");
const app = require("../server");

const caption = "Garlic pasta 🍝\n\nIngredients:\n200g pasta\n\"good\" butter";
const notFound = () => new Response("", { status: 404 });

// Answers like the real sites do. Anything that isn't listed is a 404.
function useSites(t, pages) {
  t.mock.method(dns, "lookup", async () => [{ address: "93.184.216.34" }]);
  return t.mock.method(global, "fetch", async url => (pages[String(url)] || notFound)());
}

const INSTAGRAM = "https://www.instagram.com";
const oembed = "https://www.instagram.com/api/v1/oembed/?url=" + encodeURIComponent(`${INSTAGRAM}/p/AbC_1-x/`);
const json = data => () => new Response(JSON.stringify(data));
const html = text => () => new Response(text);
const redirect = location => () => new Response("", { status: 302, headers: { location } });

test("knows Instagram and TikTok links from others", () => {
  assert.equal(socialSite("https://www.instagram.com/reel/abc/"), "Instagram");
  assert.equal(socialSite("https://vm.tiktok.com/abc/"), "TikTok");
  assert.equal(socialSite("https://notinstagram.com/p/abc"), null);
  assert.equal(socialSite("https://food.test/?u=instagram.com"), null);
  assert.equal(socialSite("soup"), null);
});

test("reads an Instagram caption from the embed information", async t => {
  useSites(t, { [oembed]: json({ title: caption }) });
  for (const link of ["/p/AbC_1-x/", "/reel/AbC_1-x/?igsh=abc", "/reels/AbC_1-x", "/cook/reel/AbC_1-x/"]) {
    assert.equal(await fetchCaption(INSTAGRAM + link), caption, link);
  }
});

test("reads an Instagram caption from the data in the embedded post", async t => {
  const context = JSON.stringify({
    gql_data: { shortcode_media: { edge_media_to_caption: { edges: [{ node: { text: caption } }] } } }
  });
  useSites(t, {
    [`${INSTAGRAM}/p/AbC_1-x/embed/captioned/`]: html(`<script>s.handle({"contextJSON":${JSON.stringify(context)}})</script>`)
  });
  assert.equal(await fetchCaption(`${INSTAGRAM}/p/AbC_1-x/`), caption);
});

test("reads an Instagram caption from the text of the embedded post", async t => {
  useSites(t, {
    [`${INSTAGRAM}/p/AbC_1-x/embed/captioned/`]: html(
      `<div class="Caption"><a class="CaptionUsername">cook</a><br><br>Soup<br>1 onion &amp; <a>#soup</a><div class="CaptionComments">View all 9 comments</div></div>`
    )
  });
  assert.equal(await fetchCaption(`${INSTAGRAM}/p/AbC_1-x/`), "Soup\n1 onion & #soup");
});

test("reads an Instagram caption from the post's description", async t => {
  useSites(t, {
    [`${INSTAGRAM}/p/AbC_1-x/`]: html(
      `<meta property="og:description" content="1,234 likes, 5 comments - cook on May 1, 2026: &quot;Soup:&#10;1 onion&quot;. ">`
    )
  });
  assert.equal(await fetchCaption(`${INSTAGRAM}/p/AbC_1-x/`), "Soup:\n1 onion");
});

test("follows an Instagram share link, also when it ends at the sign-in page", async t => {
  useSites(t, {
    [oembed]: json({ title: caption }),
    [`${INSTAGRAM}/share/reel/zzz`]: redirect("/reel/AbC_1-x/"),
    [`${INSTAGRAM}/reel/AbC_1-x/`]: html(""),
    [`${INSTAGRAM}/share/p/yyy`]: redirect("/accounts/login/?next=%2Fp%2FAbC_1-x%2F"),
    [`${INSTAGRAM}/accounts/login/?next=%2Fp%2FAbC_1-x%2F`]: html("")
  });
  assert.equal(await fetchCaption(`${INSTAGRAM}/share/reel/zzz`), caption);
  assert.equal(await fetchCaption(`${INSTAGRAM}/share/p/yyy`), caption);
});

test("doesn't take Instagram's sign-in page for a caption", async t => {
  useSites(t, {
    [`${INSTAGRAM}/p/AbC_1-x/`]: html(`<meta property="og:description" content="Create an account or log in to Instagram - Share what you're into">`),
    [`${INSTAGRAM}/p/AbC_1-x/embed/captioned/`]: html("<div id=app></div>")
  });
  await assert.rejects(fetchCaption(`${INSTAGRAM}/p/AbC_1-x/`), { status: 502, message: /couldn't read this Instagram post/ });
});

const VIDEO = "https://www.tiktok.com/@cook/video/123";
const tiktokPage = desc => html(
  `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: { "webapp.video-detail": { itemInfo: { itemStruct: { desc } } } }
  })}</script>`
);

test("reads a TikTok caption and keeps the longest version", async t => {
  useSites(t, {
    [VIDEO]: tiktokPage(caption),
    [`https://www.tiktok.com/oembed?url=${encodeURIComponent(VIDEO)}`]: json({ title: "Garlic pasta" })
  });
  assert.equal(await fetchCaption(VIDEO + "?is_from_webapp=1"), caption);
});

test("reads a short TikTok link when only the embed information works", async t => {
  useSites(t, {
    "https://vm.tiktok.com/ZM1/": redirect(VIDEO + "?_r=1"),
    [VIDEO + "?_r=1"]: html("<p>Please wait</p>"),
    [VIDEO]: html("<p>Please wait</p>"),
    [`https://www.tiktok.com/oembed?url=${encodeURIComponent(VIDEO)}`]: json({ title: caption })
  });
  assert.equal(await fetchCaption("https://vm.tiktok.com/ZM1/"), caption);
});

test("the recipe address answers with the caption", async t => {
  const realFetch = global.fetch;
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise(done => server.once("listening", done));
  useSites(t, { [oembed]: json({ title: caption }) });

  const ask = async link => {
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/api/recipe?url=${encodeURIComponent(link)}`);
    return { status: response.status, body: await response.json() };
  };
  assert.deepEqual(await ask(`${INSTAGRAM}/p/AbC_1-x/`), { status: 200, body: { caption } });
  assert.equal((await ask(`${INSTAGRAM}/p/other/`)).status, 502);
  assert.match((await ask(`${INSTAGRAM}/cook/`)).body.error, /link to one post/);
});
