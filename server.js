const express = require("express");
const cors = require("cors");
const { fetchPage, PageError } = require("./fetch-page");
const { findRecipeInHtml } = require("./recipe");
const { socialSite, fetchCaption } = require("./social");

const app = express();

app.use(cors());

app.get("/api/recipe", async (req, res) => {
  try {
    if (typeof req.query.url !== "string" || !req.query.url) {
      throw new PageError(400, "Paste a recipe link first.");
    }

    if (socialSite(req.query.url)) {
      res.json({ caption: await fetchCaption(req.query.url) });
      return;
    }

    const recipe = findRecipeInHtml(await fetchPage(req.query.url));

    if (!recipe) {
      throw new PageError(404, "Sorry, we couldn't find a recipe at this link.");
    }

    res.json(recipe);
  } catch (error) {
    if (!(error instanceof PageError)) {
      console.error("Recipe request failed:", error);
    }
    res.status(error.status || 500).json({
      error: error instanceof PageError
        ? error.message
        : "Something went wrong fetching that recipe. Please try again."
    });
  }
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`Server running on port ${port}`);
  });
}

module.exports = app;
