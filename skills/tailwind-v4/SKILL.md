---
name: tailwind-v4
description: Rules for writing, reviewing, and fixing Tailwind CSS v4.x (current 4.3)
  utility classes in TSX, JSX, HTML, and CSS. Use this whenever you edit
  className or class attributes, touch a CSS file with @import "tailwindcss",
  @theme, @utility, or @variant, fix Tailwind IntelliSense canonical class
  hints (suggestCanonicalClasses), or migrate v3 to v4—even if the user never
  says "Tailwind". Prevents v3 habits such as bg-gradient-to-*, bg-white/[0.06],
  shadow-sm for the old look, outline-none, ring, and tailwind.config.js.
---

# Tailwind CSS v4.x

Sources:

- Tailwind CSS official upgrade guide
- Tailwind CSS v4.2 and v4.3 release posts
- Tailwind CSS IntelliSense documentation

If anything here conflicts with the documentation for the installed version,
the official documentation takes precedence:

https://tailwindcss.com/docs

## 0. Before Writing Any Class

1. Read `package.json` for the installed `tailwindcss` version and check
   the CSS entry file.
   - **v4:** The entry file has `@import "tailwindcss";`.
     No `tailwind.config.js` is required.
   - **v3:** Uses `@tailwind base/components/utilities` and
     `tailwind.config.js`. This skill does not apply. Tell the user and stop.
2. Search the entry CSS for `@theme`. Use existing tokens (`--color-*`,
   `--font-*`, `--breakpoint-*`) before inventing values.
3. Never write a class you are unsure exists. Check the official
   documentation for that utility.

## 1. Canonical Forms

These forms prevent Tailwind IntelliSense canonical class hints.
Write them correctly the first time.

| Don't write                                                 | Write                                                 |
| ----------------------------------------------------------- | ----------------------------------------------------- |
| `bg-gradient-to-b`, `bg-gradient-to-br`, `bg-gradient-to-r` | `bg-linear-to-b`, `bg-linear-to-br`, `bg-linear-to-r` |
| `bg-white/[0.06]`                                           | `bg-white/6`                                          |
| `from-white/[0.08]`                                         | `from-white/8`                                        |
| `hover:bg-white/[0.1]`                                      | `hover:bg-white/10`                                   |
| `bg-[--brand]`                                              | `bg-(--brand)`                                        |
| `!flex`                                                     | `flex!`                                               |
| `hover:!bg-red-500`                                         | `hover:bg-red-500!`                                   |
| `grid-cols-[max-content,auto]`                              | `grid-cols-[max-content_auto]`                        |
| `first:*:pt-0` (v3 stacking order)                          | `*:first:pt-0`                                        |

### Opacity Modifiers

Use a plain integer percentage whenever possible.

`/[0.06]` is 6%, so write `/6`.

Conversion: multiply the decimal value by 100.

| Arbitrary opacity | Canonical modifier |
| ----------------- | ------------------ |
| `/[0.03]`         | `/3`               |
| `/[0.04]`         | `/4`               |
| `/[0.05]`         | `/5`               |
| `/[0.06]`         | `/6`               |
| `/[0.08]`         | `/8`               |
| `/[0.1]`          | `/10`              |

This applies to every color utility:

- `bg-*`
- `text-*`
- `border-*`
- `ring-*`
- `from-*`
- `via-*`
- `to-*`
- Shadow colors

Use arbitrary values (`[...]`) only when an integer cannot express the
value. Follow the editor's canonical class hint when available.

### Gradients

Use the v4 gradient syntax:

- Direction: `bg-linear-to-<dir>`
- Angle: `bg-linear-45`
- Color interpolation: `bg-linear-to-r/oklch`
- Radial gradient: `bg-radial`
- Conic gradient: `bg-conic`

### Spacing

Spacing is computed from `--spacing`, which defaults to `0.25rem`.

Numeric utilities support values such as `w-17` and `mt-23`.

Do not write `p-[12px]` when `p-3` produces the same value with the
project's spacing configuration.

### Arbitrary CSS Variables

Use parentheses instead of brackets for CSS variable shorthand.

```html
<div class="bg-(--brand)"></div>
```

### Important Modifier

Place `!` at the end of the utility.

```html
<div class="flex! hover:bg-red-500!"></div>
```

### Stacked Variants

Variants stack from left to right in v4.

```html
<div class="*:first:pt-0"></div>
```

## 2. Renamed or Removed Utilities (v3 → v4)

### Renamed Utilities

| v3                 | v4 equivalent      |
| ------------------ | ------------------ |
| `shadow-sm`        | `shadow-xs`        |
| `shadow`           | `shadow-sm`        |
| `drop-shadow-sm`   | `drop-shadow-xs`   |
| `drop-shadow`      | `drop-shadow-sm`   |
| `blur-sm`          | `blur-xs`          |
| `blur`             | `blur-sm`          |
| `backdrop-blur-sm` | `backdrop-blur-xs` |
| `backdrop-blur`    | `backdrop-blur-sm` |
| `rounded-sm`       | `rounded-xs`       |
| `rounded`          | `rounded-sm`       |
| `outline-none`     | `outline-hidden`   |
| `ring`             | `ring-3`           |
| `start-*`          | `inset-s-*`        |
| `end-*`            | `inset-e-*`        |

Notes:

- In v4, `outline-none` sets `outline-style: none`.
- Bare `ring` now produces a 1px ring instead of a 3px ring.
- `start-*` and `end-*` are deprecated as of v4.2.

### Removed Utilities

| Removed                 | Replacement                                |
| ----------------------- | ------------------------------------------ |
| `bg-opacity-*`          | Color opacity modifier, e.g. `bg-black/50` |
| `text-opacity-*`        | Color opacity modifier                     |
| `border-opacity-*`      | Color opacity modifier                     |
| `divide-opacity-*`      | Color opacity modifier                     |
| `ring-opacity-*`        | Color opacity modifier                     |
| `placeholder-opacity-*` | Color opacity modifier                     |
| `flex-shrink-*`         | `shrink-*`                                 |
| `flex-grow-*`           | `grow-*`                                   |
| `overflow-ellipsis`     | `text-ellipsis`                            |
| `decoration-slice`      | `box-decoration-slice`                     |
| `decoration-clone`      | `box-decoration-clone`                     |

### Caution When Editing Existing Code

In a v4 project, `shadow-sm` already means the new scale.

Do not mass-rename these utilities.

First determine whether the existing code was written with v3 or v4
semantics. Check Git history or whether the project previously ran
the Tailwind upgrade tool.

## 3. Behavior Changes That Silently Break Layouts

### Borders and Dividers

The default border and divider color is now `currentColor`, rather
than `gray-200`.

Always specify a color.

```html
<div class="border border-gray-200"></div>
```

### Rings

The default ring is now 1px and uses `currentColor`, rather than
the previous 3px blue ring.

Specify the width and color explicitly.

```html
<button class="focus-visible:ring-3 focus-visible:ring-blue-500">Continue</button>
```

### Space and Divide Utilities

The selectors used by `space-x-*`, `space-y-*`, `divide-x-*`, and
`divide-y-*` have changed.

For non-trivial layouts, prefer `flex` or `grid` with `gap-*`.

### Hover Behavior

The `hover:` variant only applies on devices that support hover.

Never make hover the only way to access functionality.

### Transforms

The following utilities use individual CSS transform properties:

- `rotate-*`
- `scale-*`
- `translate-*`

`transform-none` no longer resets these individual properties.

Use the corresponding reset utility, such as `scale-none`.

Transition lists must explicitly reference the individual properties.

```html
<div class="transition-[opacity,scale]"></div>
```

Do not use `transition-[opacity,transform]` when transitioning an
individual `scale` property.

### Gradient Variants

Gradient variants preserve other gradient stops.

To remove a middle stop in a particular state, use `via-none`.

### Transitions and Outlines

`transition` and `transition-colors` now also transition
`outline-color`.

Set the outline color unconditionally when using outline transitions.

### Other Default Behavior Changes

- The `hidden` attribute takes precedence over `block` and `flex`.
- Buttons use `cursor: default`. Add `cursor-pointer` where appropriate.
- `<dialog>` margins are reset.
- Placeholder text uses the current text color at 50% opacity.

## 4. CSS-First Configuration

### CSS Entry File

Use:

```css
@import 'tailwindcss';
```

Never use the v3 entry directives in a v4 project:

```css
@tailwind base;
@tailwind components;
@tailwind utilities;
```

### Theme Configuration

Define design tokens using `@theme`.

```css
@theme {
  --color-brand-500: oklch(0.62 0.19 260);
  --font-display: 'Satoshi', sans-serif;
  --breakpoint-3xl: 120rem;
}
```

Add a theme token instead of repeating an arbitrary value such as
`bg-[#0f172a]` across multiple files.

Always check for an existing token before adding a new one.

### Custom Utilities

Use `@utility` to define custom Tailwind utilities.

```css
@utility content-auto {
  content-visibility: auto;
}
```

Do not use `@layer utilities` to register custom utilities with
v3-style Tailwind behavior.

### Custom Variants

Define custom variants with `@custom-variant`.

In CSS, use `@variant` to apply variants.

Tailwind v4.3 supports stacked and compound variants:

```css
.example {
  @variant hover:focus {
    color: red;
  }

  @variant hover, focus {
    opacity: 1;
  }
}
```

### Other Directives

| Directive                 | Purpose                                                           |
| ------------------------- | ----------------------------------------------------------------- |
| `@plugin`                 | Load legacy plugins                                               |
| `@source "<glob>"`        | Register additional source files                                  |
| `@source inline(...)`     | Safelist utilities                                                |
| `@reference "<css file>"` | Reference theme definitions and utilities without duplicating CSS |
| `@config "<path>"`        | Load a legacy JavaScript configuration explicitly                 |

Use `@reference` when working with `@apply` inside Vue, Svelte,
or Astro style blocks and CSS modules.

### Legacy JavaScript Configuration

`tailwind.config.js` is not automatically detected in v4.

Load it explicitly only when required:

```css
@config "../tailwind.config.js";
```

The following legacy configuration options are unsupported:

- `corePlugins`
- `safelist`
- `separator`

Replace:

```css
color: theme(colors.red.500);
```

With:

```css
color: var(--color-red-500);
```

`resolveConfig` is no longer available. Read CSS variables instead.

### Container Customization

Customize the container utility using `@utility`.

```css
@utility container {
  margin-inline: auto;
  padding-inline: 2rem;
}
```

### Prefix Syntax

Prefixes behave like variants and appear at the beginning of the class.

```html
<div class="tw:flex tw:hover:bg-red-500"></div>
```

### CSS Preprocessors

Do not use Sass, Less, or Stylus in Tailwind-processed stylesheets.

### Tooling Packages

Use the integration appropriate for the project:

| Environment                        | Package                |
| ---------------------------------- | ---------------------- |
| Vite (preferred for Vite projects) | `@tailwindcss/vite`    |
| PostCSS                            | `@tailwindcss/postcss` |
| CLI                                | `@tailwindcss/cli`     |
| Webpack                            | `@tailwindcss/webpack` |

Remove `autoprefixer` and `postcss-import` when they are no longer
required by the project's build pipeline.

### Browser Requirements

Tailwind CSS v4 targets:

- Safari 16.4+
- Chrome 111+
- Firefox 128+

## 5. New Features in v4.2 and v4.3

These features may not be represented in older training data.

Always confirm that the installed Tailwind version supports a feature
before using it.

### Color Palettes

Additional palettes:

- `mauve`
- `olive`
- `mist`
- `taupe`

### Logical Utilities

Use logical properties when appropriate for direction-aware layouts.

Examples include:

- `pbs-*`, `pbe-*`
- `mbs-*`, `mbe-*`
- `scroll-mbs-*`, `scroll-pbs-*`
- `border-bs`, `border-be-2`
- `inline-*`, `block-*`
- `min-inline-*`, `max-inline-*`
- `min-block-*`, `max-block-*`
- `inset-s-*`, `inset-e-*`
- `inset-bs-*`, `inset-be-*`

### Font Features

The following utility is available:

```html
<span class='font-features-["tnum"]'>123</span>
```

However, prefer `tabular-nums` when it provides the same behavior.

### Scrollbars (v4.3)

Use native scrollbar utilities:

| Utility                   | Purpose                     |
| ------------------------- | --------------------------- |
| `scrollbar-auto`          | Default scrollbar width     |
| `scrollbar-thin`          | Thin scrollbar              |
| `scrollbar-none`          | Hide scrollbar              |
| `scrollbar-thumb-<color>` | Thumb color                 |
| `scrollbar-track-<color>` | Track color                 |
| `scrollbar-gutter-auto`   | Automatic gutter            |
| `scrollbar-gutter-stable` | Stable gutter               |
| `scrollbar-gutter-both`   | Stable gutter on both edges |

Opacity modifiers are supported on scrollbar colors.

### Size Container Queries

Use `@container-size` for height-aware container queries.

Named containers use `@container-size/<name>`.

These support container-relative units such as:

- `cqb`
- `cqh`

The standard `@container` utility establishes an inline-size
container only.

### Zoom and Tab Size

Available utilities include:

- `zoom-125`
- `zoom-[1.1]`
- `zoom-(--var)`
- `tab-2`

### Custom Functional Utilities

Custom functional utilities can use `--default(...)` inside
`--value()` and `--modifier()`.

## 6. Never Do

### Never Construct Class Names Dynamically

Tailwind detects complete class strings in source files.

Do not dynamically interpolate partial utility names.

Incorrect:

```tsx
<div className={`bg-${color}-500 p-${size}`} />
```

Correct:

```tsx
const colorClasses = {
  blue: 'bg-blue-500',
  red: 'bg-red-500',
  green: 'bg-green-500',
};

const sizeClasses = {
  small: 'p-2',
  medium: 'p-4',
  large: 'p-6',
};

<div className={`${colorClasses[color]} ${sizeClasses[size]}`} />;
```

### Never Suppress Canonical Class Hints

Do not disable Tailwind IntelliSense hints by setting
`tailwindCSS.lint.suggestCanonicalClasses` to `ignore`.

Fix the utility instead of suppressing the diagnostic.

### Never Blindly Rename Existing Utilities

Do not perform mass find-and-replace operations using the migration
table in Section 2 without determining which Tailwind version the
existing code was written for.

Preserve the intended visual behavior.

## 7. Verify Before Finishing

After making changes:

1. Check editor diagnostics for every modified file.
   - Target: zero Tailwind canonical class hints.
   - Resolve invalid or unsupported utility classes.
2. Run the project's build or typecheck.
   - Use the project's existing package manager and scripts.
   - Address errors introduced by your changes.
3. For UI changes, run the development server and inspect the result.
   - Confirm the intended visual behavior.
   - A utility existing does not prove that it looks correct.

If any verification step cannot be performed, explicitly report
which checks were skipped and why.
