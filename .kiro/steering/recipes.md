---
inclusion: fileMatch
fileMatchPattern: ["kit/host/recipe.js", "kit/host/maker.js", "kit/host/runner.js", "kit/recipes/**", "server/kit-server.js", "web/mystery/kit/**"]
---
# Recipes: what a board should do, from one sentence

- A recipe is **data, never code**. A board never runs anything an agent typed. It runs only the kit's checked conditions and actions (`checkRecipe`).
- A recipe is runnable only once it passes its scenarios in the simulator (`prove`).
  - Every recipe needs at least one scenario where it must turn ON and one near-miss where it must stay off.
  - A wrong recipe has to fail a scenario. Don't weaken scenarios to make one pass.
- Running a recipe on real boards:
  - Needs `confirm:true`, from the owner's machine (MCP `recipe_run` → hub `/kit/api/run`, local only).
  - The public page can make recipes and try them in the browser, but never runs them on real boards.
- If a need is beyond today's senses (distance, clock, board health), answer `cannot` and name the cheapest part that would do it. Never stretch a sensor into pretending.
- Plain words in `summary`: a grandparent should understand what the boards will do.
- New conditions or actions go into `recipe.js` with a test in `test/recipe.test.js`, and into the grammar comment the agent reads.
