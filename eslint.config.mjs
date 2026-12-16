import antfu from '@antfu/eslint-config'
import eslintPluginBetterTailwindcss from 'eslint-plugin-better-tailwindcss'
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(antfu(
  {
    formatters: true,
    pnpm: false,
    ignores: [
      'app/components/ui/**',
      'app/data/**',
      'public/*.json',
      // Symlink to AGENTS.md; on Windows it checks out as a one-line text file.
      'CLAUDE.md',
      // Semgrep rule fixtures, checked by `semgrep --test`.
      '.semgrep/**',
    ],
    rules: {
      '@typescript-eslint/ban-ts-comment': 'off',
      // New in @antfu/eslint-config v10; its autofix reflows 182 files (~5k lines) and would conflict with every upstream sync.
      // Drop once upstream Sink adopts v10 and reformats.
      'antfu/reasonable-newline': 'off',
      'no-console': 'off',
      'node/prefer-global/process': 'off',
      'vue/no-v-html': 'off',
    },
  },
  {
    // AGENTS.md: server code must never import app code; move shared code to shared/**.
    files: ['server/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['@/*', '~/*', '~~/app/*', '@@/app/*', '**/app/*'],
          message: 'server/** must not import app/**; use #shared/... instead.',
        }],
      }],
    },
  },
  {
    plugins: {
      'better-tailwindcss': eslintPluginBetterTailwindcss,
    },
    settings: {
      'better-tailwindcss': {
        entryPoint: './app/assets/css/tailwind.css',
      },
    },
    rules: {
      ...eslintPluginBetterTailwindcss.configs['recommended-warn'].rules,
    },
  },
))
