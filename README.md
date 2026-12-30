# Foraging Strategies

An experimental Agar.io-inspired arena for exploring a gradient of inference architectures. Entities use identical local observation features and movement choices, but decide via fixed rules, learned lookups, online linear regression or a small neural network. An adaptive cohort switches between methods.

Stable mode is the uniform baseline. Seasons changes resource distribution and nutritional relationships every 40 simulated seconds. Stable charges tiered inference fees (0.10, 0.20, 0.42, 0.84 mass/s for rule, lookup, linear and neural respectively); Seasons charges each model 0.10 mass/s. Adaptive pays according to its current model. Simulated inference fees, actual learned weights, individual trajectories and live metric sparklines show how different intelligence levels behave. Plants only spawn in open space, outside all existing blobs; spawn attempts are bounded when the arena fills up. Respawning agents still introduce biomass. This is a toy hypothesis generator, not a controlled benchmark; there is no LLM inference or online multiplayer.

Open `index.html` in a modern browser. The source is intentionally readable and split into `index.html` (markup), `styles.css` (presentation), and `simulation.js` (inference models, physics, and controls). No build step, dependencies, or network required.
Speed can double without a preset maximum. The first frame overrun records a device-specific ceiling. You may manually double once more; that is the maximum requested speed until Reset, and displays measured actual speed. Slowing down remains available.
