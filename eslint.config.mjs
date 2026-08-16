// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import eslintConfigPrettier from 'eslint-config-prettier'

export default withNuxt(
  // Prettier owns formatting; this turns off ESLint stylistic rules that would fight it.
  eslintConfigPrettier,
  {
    rules: {
      /**
       * Off because props here are declared with `defineProps<T>()`, where an
       * optional property already states that `undefined` is the default and
       * the type system enforces handling it. The rule was written for runtime
       * prop objects, which have no such guarantee; applied to typed props it
       * only asks for `helper: undefined` boilerplate on every optional prop.
       */
      'vue/require-default-prop': 'off'
    }
  }
)
