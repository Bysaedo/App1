import { ref, watch, type Ref, type WatchSource } from 'vue'

interface Options<T> {
  default: () => T
  watch?: WatchSource[]
}

/**
 * Stands in for Nuxt's useAsyncData, whose real module only resolves inside a
 * Nuxt build. It keeps the one behaviour the data layer leans on: the handler
 * runs once straight away, and again only when a watched source changes. As in
 * Nuxt, the old data stays in place while a new run is pending.
 */
export function useAsyncData<T>(_key: string, handler: () => Promise<T>, options: Options<T>) {
  const data = ref(options.default()) as Ref<T>
  const status = ref<'idle' | 'pending' | 'success' | 'error'>('idle')
  const error = ref<unknown>(null)
  let latest = 0

  async function refresh() {
    const run = ++latest
    status.value = 'pending'
    try {
      const result = await handler()
      if (run !== latest) return
      data.value = result
      error.value = null
      status.value = 'success'
    } catch (cause) {
      if (run !== latest) return
      error.value = cause
      status.value = 'error'
    }
  }

  if (options.watch) watch(options.watch, refresh)
  void refresh()

  return { data, status, error, refresh }
}
