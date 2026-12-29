const cheerio = require("cheerio");

// Finds the recipe that a page describes for search engines (JSON-LD).
// Returns null when the page has none.
function findRecipeInHtml(html) {
  const $ = cheerio.load(html);

  for (const el of $('script[type="application/ld+json"]').toArray()) {
    try {
      const recipe = findRecipe(JSON.parse($(el).text()));
      if (recipe) {
        return recipe;
      }
    } catch (e) {
      console.log("Couldn't parse one:", e.message);
    }
  }

  return null;
}

// The recipe can be the whole thing, in a list, in "@graph", or inside the page's own entry
function findRecipe(data) {
  if (Array.isArray(data)) {
    for (const item of data) {
      const recipe = findRecipe(item);
      if (recipe) {
        return recipe;
      }
    }
    return null;
  }

  if (!data || typeof data !== "object") {
    return null;
  }

  if ([].concat(data["@type"]).includes("Recipe")) {
    return data;
  }

  return findRecipe(data["@graph"]) || findRecipe(data.mainEntity);
}

module.exports = { findRecipeInHtml };
