---
name: vite-react-typescript
description: Rules for writing and fixing Vite 8, React 19 and TypeScript 6/7 code in apps that
  have vite.config.ts, tsconfig.json and .tsx files. Use whenever you edit .tsx or .ts
  files, vite.config.ts, tsconfig files or package.json dependencies, write React
  components or hooks, handle env variables (import.meta.env, VITE_ prefix), fix
  TypeScript or Vite build errors, or upgrade Vite, React or TypeScript - even if the
  user never names these tools. Prevents outdated habits such as forwardRef,
  ReactDOM.render, Context.Provider, process.env in client code, build.rollupOptions,
  the esbuild option, baseUrl, moduleResolution node, and a missing types array in
  tsconfig. Reads the installed versions first and applies only the rules that match
  them.
---

# Vite + React + TypeScript

Verified in Dec 2026 against: Vite migration guide (docs show v8.4.0), Vite env guide, TypeScript 6.0 and 7.0 announcements, React 19 and 19.2 posts and upgrade guide, @vitejs/plugin-react README.

Not covered: Next.js, SSR frameworks, React Native. Tailwind classes: use the `tailwind-v4` skill.

## 0. Detect versions first (mandatory)

1. Find the package that owns `vite.config.*` (in a monorepo, e.g. `apps/frontend`). Read its `package.json`: `vite`, `@vitejs/plugin-react`, `react`, `react-dom`, `@types/react`, `typescript`, and `engines.node`.

2. Read `vite.config.ts` and every `tsconfig*.json` it uses.

3. Apply only the sections that match the installed majors. If the code and the installed version disagree (e.g. React 18 installed but React 19 patterns requested), say so before writing code.

4. Never upgrade a dependency as a side effect of another task.

## 1. Vite 8 (Rolldown + Oxc)

- Node 20.19+ or 22.12+ is required.

- Vite 8 bundles with Rolldown and transforms with Oxc, not Rollup and esbuild. In a Vite 8 project write:
  - `build.rolldownOptions`, not `build.rollupOptions` (deprecated). Same for `worker.rolldownOptions` and `optimizeDeps.rolldownOptions`.
  - the `oxc` option, not `esbuild` (deprecated, auto-converted for now).
  - `build.rolldownOptions.output.codeSplitting`, not `manualChunks` (object form removed, function form deprecated).
  - `transformWithOxc`, not `transformWithEsbuild`. esbuild is now an optional dependency: install it as a devDependency only if a plugin truly needs it.

- Default build target moved to Chrome/Edge 111, Firefox 114, Safari 16.4. Lower `build.target` only for a stated browser requirement.

- CSS is minified with Lightning CSS by default.

- Default imports from CommonJS modules are now handled consistently. If a CJS package breaks, `legacy.inconsistentCjsInterop: true` restores the old behavior temporarily; do not ship it silently.

- Path aliases: Vite 8 can read tsconfig `paths` itself via `resolve.tsconfigPaths: true`, so no alias plugin is needed. On Vite 7 or older, keep the existing alias setup.

- `@vitejs/plugin-react` v6 uses Oxc for React Refresh and no longer includes Babel. The old `react({ babel: { plugins: [...] } })` pattern does not work on v6. For React Compiler, read the installed plugin's README (`node_modules/@vitejs/plugin-react/README.md`) and copy that form. It documents a `compiler` option and a Babel route through `@rolldown/plugin-babel` with `reactCompilerPreset()`. Do not write either from memory.

- Entry is `index.html` at the project root, loading `<script type="module" src="...">`. Do not move it into `public/`.

- Scripts are `vite` (dev), `vite build`, `vite preview`.

- Vite only transpiles TypeScript. It does not type-check. Type-check with `tsc` separately (usually a `typecheck` script or `tsc -b` before `vite build`).

### Env variables

- Read them with `import.meta.env`. Never `process.env` in client code.

- Only variables prefixed `VITE_` reach client code. Anything with that prefix is bundled into the public JavaScript, so never put API secrets, DB passwords or private keys in `VITE_*`. Secrets belong on a backend.

- Values are always strings. Convert explicitly (`=== "true"`, `Number(...)`).

- Built-ins: `import.meta.env.MODE`, `BASE_URL`, `PROD`, `DEV`, `SSR`.

- File order: `.env`, `.env.local`, `.env.[mode]`, `.env.[mode].local`. Keep `*.local` in `.gitignore`. Restart the dev server after editing `.env` files.

- Types: add custom variables in `src/vite-env.d.ts` by augmenting `ImportMetaEnv`. That file must contain no `import` statements or the augmentation silently stops working.

- Modes and `NODE_ENV` are different things: `vite build --mode staging` loads `.env.staging` but `NODE_ENV` stays `production`.

## 2. React 19 (19.2 is the latest I verified)

`react`, `react-dom` and `@types/react` majors must match.

- **ref is a normal prop** on function components. Write `function Input({ ref, ...props })`. Do not add `forwardRef` in new code (still works, deprecated). Type with `React.ComponentProps<"input">`.

- Ref callbacks can return a cleanup function. Arrow refs must not return a value by accident: write `ref={(el) => { node = el; }}` with braces, not `ref={(el) => (node = el)}`.

- Render `<ThemeContext value={...}>` directly. `<ThemeContext.Provider>` is the old form.

- Removed (never write): `ReactDOM.render`, `ReactDOM.hydrate` (use `createRoot`, `hydrateRoot`), `unmountComponentAtNode` (use `root.unmount()`), `findDOMNode`, string refs, legacy context (`contextTypes`, `getChildContext`), `React.createFactory`, `react-dom/test-utils` (import `act` from `react`), UMD builds. `propTypes` are silently ignored. Function components use default parameters, not `defaultProps`.

- JSX needs the modern transform. Do not add `import React from "react"` just for JSX.

- Forms and actions: `<form action={fn}>`, `formAction` on buttons and inputs, `useFormStatus`. Prefer these over hand-rolled submit state when the form is simple.

- StrictMode now double-invokes ref callbacks on mount and reuses `useMemo` and `useCallback` results from the first render on the second render.

- 19.2 adds `<Activity mode="visible" | "hidden">` and `useEffectEvent` (non-reactive logic inside effects). Use `useEffectEvent` instead of suppressing the exhaustive-deps lint rule. Never put an Effect Event in a dependency array.

- Effects are for syncing with external systems. Do not use an effect to derive state from props or state, or to respond to a click. Compute during render or handle it in the event handler.

- React Compiler 1.0 is stable. If the project has it enabled, do not add `useMemo`, `useCallback` or `React.memo` by default, and keep components pure.

- `eslint-plugin-react-hooks` ships React Compiler-powered rules with flat config. Do not silence them. Fix the code.

## 3. TypeScript

### TypeScript 6.0 defaults and removals (check `typescript` version)

- New defaults: `strict: true`, `module: esnext`, `target` = latest ES (es2025), `noUncheckedSideEffectImports: true`, `libReplacement: false`.

- **`types` now defaults to `[]`.** Global types are no longer auto-included from `node_modules/@types`. A Vite app needs `"types": ["vite/client"]` (or a `/// <reference types="vite/client" />` line). The `tsconfig` that covers `vite.config.ts` needs `"types": ["node"]`. Test setups add their own (e.g. `vitest/globals`). Symptom of a missing entry: many "Cannot find name" / "Cannot find module" errors. `"types": ["*"]` restores the old behavior but is slower; avoid.

- `lib: ["dom"]` already includes the iterable DOM types. `dom.iterable` is now redundant.

- Deprecated or removed (do not write): `baseUrl` (put the prefix into each `paths` entry), `moduleResolution: node` / `node10` and `classic` (use `bundler` for a Vite app), `target: es5`, `downlevelIteration`, `esModuleInterop: false`, `allowSyntheticDefaultImports: false`, `alwaysStrict: false`, `outFile`, `module: amd|umd|systemjs|none`, the `module Foo {}` namespace keyword (use `namespace`), `asserts` on imports (use `with`).

- `ignoreDeprecations: "6.0"` is a temporary stopgap only. TypeScript 7 does not support those options.

- A Vite app uses `noEmit`, so the new `rootDir` default usually does not matter.

- `moduleResolution: bundler` now also works with `module: commonjs`. Subpath imports starting with `#/` are supported under `nodenext` and `bundler`.

### TypeScript 7.0 (native, Go-based; stable since Jul 2026)

- About 10x faster. `tsc` is the new native binary.

- It ships **no programmatic API** until 7.1. Tools that import `typescript` (typescript-eslint and similar) may need the compatibility package: alias `typescript` to `npm:@typescript/typescript6` and add `@typescript/native` as `npm:typescript@^7`, so `tsc6` and `tsc` both exist. Check each tool's peer dependency before upgrading, and never upgrade TypeScript as a side effect.

- Options deprecated in 6.0 are gone in 7.0.

### Types with React 19 (`@types/react` 19)

- `useRef` needs an argument: `useRef<HTMLDivElement>(null)`.

- The global `JSX` namespace is gone: use `React.JSX.Element` or `import type { JSX } from "react"`. Module augmentation of JSX must be wrapped in `declare module "react"`.

- `ReactElement` props default to `unknown`, not `any`.

- Removed types include `ReactChild` (use `React.ReactElement | number | string`) and `VFC` (use `FC`).

- Codemod for the common cases: `npx types-react-codemod@latest preset-19 ./src`.

### Writing style

- Prefer `import type { X }` for types. No `any`. Do not silence an error with `as` or `@ts-ignore`; fix the type, or use `@ts-expect-error` with a reason.

- Never weaken `strict` or other tsconfig flags to make an error go away.

- Typical Vite template flags such as `isolatedModules` and `verbatimModuleSyntax` were not re-verified here. Keep whatever the project's tsconfig already sets.

## 4. Never do

- Never read secrets from `import.meta.env.VITE_*` or put them there.

- Never use `process.env` in browser code.

- Never mix old and new Vite option names in one config (`rollupOptions` next to `rolldownOptions`).

- Never copy a Vite, React Compiler or tsconfig snippet from memory or from an old tutorial without checking it against the installed version.

- Never run a codemod or major-version upgrade without a clean git state and a stated reason.

## 5. Verify before you finish

1. Run the project's type-check (`npx tsc --noEmit` or the `typecheck` script) and the build (`npm run build`).

2. Run the linter. Fix the code instead of disabling rules.

3. For UI changes, start the dev server and look at the result. A passing build does not prove it renders correctly.
