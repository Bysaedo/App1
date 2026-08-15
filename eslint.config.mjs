// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import eslintConfigPrettier from 'eslint-config-prettier'

export default withNuxt(
  // Prettier owns formatting; this turns off ESLint stylistic rules that would fight it.
  eslintConfigPrettier
)
