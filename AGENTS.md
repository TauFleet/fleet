- Commit to the dev branch by default; merge it into main only when told
  to explicitly.
- Don't leave co-developed notes in commit message.
- fleet is the gateway and what plugs into it, and knows nothing of its
  harnesses: keep it so. Of agents, it knows tau's API, through its
  package, and nothing more; of models, pi-ai's API and wire, through its
  package, and nothing more.
- Code follows Google's TypeScript style guide
  (https://google.github.io/styleguide/tsguide.html), checked by
  `pnpm lint` (eslint.config.js: gts with the guide's rules) and the
  build's isolatedDeclarations; `pnpm fix` formats and fixes what it can.
- Code is written to be read, a step at a time. `pnpm lint` fails past its
  limits: a function of 60 lines, blocks, callbacks or calls nested 3 deep, 3
  logical operators in an expression, a cognitive complexity of 15; and on
  nested ternaries, conditions or templates inside a template, conditional
  spreads and `(await x).y`. What it cannot check:
  - A function does one thing, at one level of detail, in about 40 lines.
    Split out what computes, by a name that says more than its body; keep
    side effects that happen in order together, in order.
  - A scope has about 7 variables in use at once, each declared beside its
    first use, in the narrowest scope. Past that, split it, or group them.
  - Name a step of a long chain, and a condition of several parts, by what
    it means; leave a short one inline rather than name it poorly.
  - A function inside another takes what it needs as parameters; one holding
    many that share its variables is a class or a module.
  - Say what is meant, not a trick that does it: `filter`, not a `flatMap`
    of `?? []`.
- eslint-suppressions.json counts what broke the limits before they were set:
  never add to it. Fix what you touch, then `pnpm lint --prune-suppressions`.
