const cheerio = require("cheerio");
const { openPage, PageError } = require("./fetch-page");

// Instagram and TikTok posts have no recipe data, only a caption that a person typed.
// Each site offers the caption in a few places, and any of them can stop working,
// so all of them are tried. The app sorts the caption into ingredients and steps.

function socialSite(link) {
  let host;
  try {
    host = new URL(link).hostname;
  } catch {
    return null;
  }
  if (/(^|\.)(instagram\.com|instagr\.am)$/.test(host)) {
    return "Instagram";
  }
  return /(^|\.)tiktok\.com$/.test(host) ? "TikTok" : null;
}

async function fetchCaption(link) {
  const site = socialSite(link);
  const places = site === "Instagram" ? await instagramPlaces(link) : await tiktokPlaces(link);

  const answers = await Promise.allSettled(places.map(async ([address, read]) =>
    read((await openSocial(address)).text)
  ));

  // One place can have a shortened caption, so the longest wins
  const captions = answers
    .map(answer => answer.value)
    .filter(text => typeof text === "string" && text.trim())
    .sort((a, b) => b.length - a.length);

  if (!captions.length) {
    console.log(`No ${site} caption:`, answers.map(answer => answer.reason?.message || "nothing found").join(" | "));
    throw new PageError(502, `We couldn't read this ${site} post. The site may be blocking apps, or the post is private.`);
  }
  return captions[0].trim();
}

// These sites give their embed pages to apps, but only an empty page to unknown browsers
function openSocial(address) {
  return openPage(address, { "User-Agent": "DinnerPlanner/1.0", "Accept": "*/*" });
}


// Instagram

async function instagramPlaces(link) {
  const isShare = new URL(link).pathname.startsWith("/share/");
  const code = instagramCode(isShare ? (await openSocial(link)).url : link);
  if (!code) {
    throw new PageError(400, "Paste the link to one post or reel.");
  }

  const post = `https://www.instagram.com/p/${code}/`;
  return [
    [`https://www.instagram.com/api/v1/oembed/?url=${encodeURIComponent(post)}`, readTitle],
    [`${post}embed/captioned/`, readInstagramEmbed],
    [post, readInstagramDescription]
  ];
}

// Share links have another kind of code, and have to be opened to find the post.
// They can end at the sign-in page, which has the post's address in "next".
function instagramCode(link) {
  const { pathname, searchParams } = new URL(link);
  const path = searchParams.get("next") || pathname;
  const match = path.match(/\/(?:p|reels?|tv)\/([\w-]+)/);
  return match && !path.startsWith("/share/") ? match[1] : null;
}

function readInstagramEmbed(html) {
  const data = html.match(/"contextJSON":\s*("(?:[^"\\]|\\.)*")/);
  const text = data && findValue(JSON.parse(JSON.parse(data[1])), "edge_media_to_caption")?.edges?.[0]?.node?.text;
  if (text) {
    return text;
  }

  const $ = cheerio.load(html);
  const caption = $(".Caption").first();
  caption.find(".CaptionUsername, .CaptionComments").remove();
  caption.find("br").replaceWith("\n");
  return caption.text();
}

// Looks like: 12 likes, 3 comments - cook on May 1, 2026: "The caption"
function readInstagramDescription(html) {
  const description = cheerio.load(html)('meta[property="og:description"]').attr("content") || "";
  const match = description.match(/^[^\n]*? - [^\n]*?: ["“]([\s\S]*)["”]\.?\s*$/);
  return match && match[1];
}


// TikTok

async function tiktokPlaces(link) {
  const isVideo = url => /\/(?:video|photo)\/\d+/.test(new URL(url).pathname);
  const url = new URL(isVideo(link) ? link : (await openSocial(link)).url);
  if (!isVideo(url)) {
    throw new PageError(400, "Paste the link to one post or video.");
  }

  const post = url.origin + url.pathname;
  return [
    [`https://www.tiktok.com/oembed?url=${encodeURIComponent(post)}`, readTitle],
    [post, readTiktokPage]
  ];
}

function readTiktokPage(html) {
  const data = cheerio.load(html)("#__UNIVERSAL_DATA_FOR_REHYDRATION__").text();
  return data && findValue(JSON.parse(data), "itemStruct")?.desc;
}


function readTitle(text) {
  return JSON.parse(text).title;
}

// Finds a name anywhere inside the data, because the sites move things around
function findValue(data, name) {
  if (!data || typeof data !== "object") {
    return undefined;
  }
  if (data[name]) {
    return data[name];
  }
  for (const value of Object.values(data)) {
    const found = findValue(value, name);
    if (found) {
      return found;
    }
  }
  return undefined;
}

module.exports = { socialSite, fetchCaption };
