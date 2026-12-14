- Commit to the dev branch by default; merge it into main only when told
  to explicitly.
- Don't leave co-developed notes in commit message.
- fleet is the gateway and what plugs into it, and knows nothing of its
  harnesses: keep it so. Of agents, it knows arun's API, through its
  package, and nothing more; of models, pi-ai's API and wire, through its
  package, and nothing more.
- Code follows Google's TypeScript style guide
  (https://google.github.io/styleguide/tsguide.html), checked by
  `pnpm lint` (eslint.config.js: gts with the guide's rules) and the
  build's isolatedDeclarations; `pnpm fix` formats and fixes what it can.
