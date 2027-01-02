const dns = require("dns/promises");
const net = require("net");

const TIMEOUT = 20000;
const MAX_REDIRECTS = 5;
const MAX_BYTES = 5 * 1024 * 1024;

// An error with a message that is safe to show in the app
class PageError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Addresses inside the server's own network. Without this check, anyone could
// use this server to read things that are not on the public internet.
const blocked = new net.BlockList();
[
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]
].forEach(([address, prefix]) => blocked.addSubnet(address, prefix, "ipv4"));
[
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]
].forEach(([address, prefix]) => blocked.addSubnet(address, prefix, "ipv6"));

function isPrivateAddress(address) {
  return blocked.check(address, net.isIPv6(address) ? "ipv6" : "ipv4");
}

async function checkUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new PageError(400, "That doesn't look like a link. Paste the full address, starting with https://");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PageError(400, "Only links that start with http:// or https:// work.");
  }

  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new PageError(400, "We couldn't find that website. Check the link for typos.");
  }

  if (addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new PageError(400, "That link isn't a public website.");
  }

  return url;
}

async function fetchPage(link) {
  return (await openPage(link)).text;
}

// Returns the text of a page, and the address it ended at after redirects
async function openPage(link, headers = {}) {
  const signal = AbortSignal.timeout(TIMEOUT);

  try {
    let url = await checkUrl(link);

    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const response = await fetch(url, {
        signal,
        redirect: "manual", // so that every new address is checked too
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; DinnerPlanner/1.0)",
          "Accept": "text/html,application/xhtml+xml",
          "Accept-Language": "en",
          ...headers
        }
      });

      const next = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && next) {
        await response.body?.cancel();
        url = await checkUrl(new URL(next, url).href);
        continue;
      }

      if (response.status === 401 || response.status === 403 || response.status === 429) {
        throw new PageError(502, "That website doesn't let apps read its recipes. Try another site.");
      }
      if (response.status === 404 || response.status === 410) {
        throw new PageError(404, "That page doesn't exist any more. Check the link.");
      }
      if (!response.ok) {
        throw new PageError(502, "That website isn't working right now. Try again later.");
      }

      return { text: await readText(response), url: url.href };
    }
  } catch (error) {
    if (error instanceof PageError) {
      throw error;
    }
    if (error.name === "TimeoutError") {
      throw new PageError(504, "That website took too long to answer. Try again later.");
    }
    console.error("Couldn't load page:", error);
    throw new PageError(502, "We couldn't open that website. Try again later.");
  }

  throw new PageError(502, "That link keeps redirecting. Try opening it and copying the final address.");
}

async function readText(response) {
  const parts = [];
  let size = 0;

  for await (const part of response.body) {
    size += part.length;
    if (size > MAX_BYTES) {
      throw new PageError(502, "That page is too big to read.");
    }
    parts.push(part);
  }

  return Buffer.concat(parts).toString("utf8");
}

module.exports = { fetchPage, openPage, isPrivateAddress, PageError };
