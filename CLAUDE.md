- Commit directly to main branch for now.
- Don't leave co-developed notes in commit message.
- fleet is the gateway and what plugs into it, and knows nothing of its
  harnesses or of tau: keep it so.
- Code follows Google's TypeScript style guide
  (https://google.github.io/styleguide/tsguide.html), checked by
  `pnpm lint` (eslint.config.js: gts with the guide's rules) and the
  build's isolatedDeclarations; `pnpm fix` formats and fixes what it can.
