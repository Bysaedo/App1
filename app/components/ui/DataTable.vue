<script lang="ts">
export interface DataTableColumn {
  key: string
  label: string
  /**
   * Right-aligns and applies tabular figures. Quantities line up digit-to-digit
   * so a column can be scanned for magnitude, which is the whole reason
   * CLAUDE.md calls for right-aligned numbers.
   */
  numeric?: boolean
  /** Explicit override when a non-numeric column still belongs on the right. */
  align?: 'left' | 'right'
  /** Tailwind width utility, e.g. 'w-32'. */
  width?: string
}
</script>

<script setup lang="ts" generic="T extends object">
/**
 * Desktop-first data table that collapses to stacked cards below `md`.
 *
 * ONE set of markup handles both layouts rather than rendering a table and a
 * card list side by side. That keeps the real <th>/<td> semantics intact at
 * every width, so assistive tech always gets a proper table, and there is no
 * duplicated content to fall out of sync.
 *
 * The mobile row labels are plain spans marked aria-hidden: they are a visual
 * stand-in for the header row, which is hidden on small screens. Without
 * aria-hidden a screen reader would announce the column name twice — once from
 * the real header association and once from the visible label.
 */
withDefaults(
  defineProps<{
    columns: DataTableColumn[]
    rows: T[]
    /** Property used for :key. */
    rowKey?: string
    /** Screen-reader description of the table's purpose. */
    caption?: string
    /**
     * Extra classes per row, e.g. to flag stock state. Status colour must always
     * accompany a label in the row itself — a tint alone is not a signal.
     */
    rowClass?: (row: T) => string | undefined
  }>(),
  { rowKey: 'id' }
)

defineSlots<{
  /** Per-column override, named `cell-<key>`, e.g. #cell-status. */
  [key: `cell-${string}`]: (props: { row: T; value: unknown }) => unknown
  /** Shown instead of the table when there are no rows. */
  empty?: () => unknown
}>()

function alignOf(column: DataTableColumn) {
  const right = column.align === 'right' || (column.numeric && column.align !== 'left')
  return right ? 'md:text-right' : 'md:text-left'
}

/**
 * Reads a column off a row.
 *
 * The cast lives here rather than inline in the template on purpose: a
 * `Record<string, unknown>` cast inside an attribute contains a `>`, which the
 * template parser reads as the end of the tag. It typechecks and it renders,
 * and then Prettier cannot parse the file at all.
 */
function cellValue(row: T, key: string): unknown {
  return (row as Record<string, unknown>)[key]
}
</script>

<template>
  <div v-if="!rows.length">
    <slot name="empty">
      <p
        class="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500"
      >
        Nothing to show yet.
      </p>
    </slot>
  </div>

  <!-- overflow-x-auto so a wide table scrolls inside its own box rather than
       forcing the whole page sideways. -->
  <div v-else class="md:overflow-x-auto md:rounded-lg md:border md:border-slate-200 md:bg-white">
    <table class="w-full text-sm">
      <caption v-if="caption" class="sr-only">
        {{
          caption
        }}
      </caption>

      <thead class="hidden md:table-header-group">
        <tr class="border-b border-slate-200 bg-slate-100">
          <th
            v-for="column in columns"
            :key="column.key"
            scope="col"
            class="px-4 py-3 font-medium text-slate-600"
            :class="[alignOf(column), column.width]"
          >
            {{ column.label }}
          </th>
        </tr>
      </thead>

      <tbody class="block md:table-row-group md:divide-y md:divide-slate-200">
        <tr
          v-for="row in rows"
          :key="String(cellValue(row, rowKey))"
          class="mb-3 block rounded-lg border border-slate-200 bg-white px-4 py-2 last:mb-0 md:mb-0 md:table-row md:rounded-none md:border-0 md:px-0 md:py-0 md:transition-colors md:hover:bg-slate-100"
          :class="rowClass?.(row)"
        >
          <td
            v-for="column in columns"
            :key="column.key"
            class="flex items-baseline justify-between gap-4 py-1.5 md:table-cell md:px-4 md:py-3 md:text-slate-600"
            :class="alignOf(column)"
          >
            <span class="font-medium text-slate-500 md:hidden" aria-hidden="true">
              {{ column.label }}
            </span>
            <span
              class="min-w-0 text-right text-slate-900 md:text-inherit"
              :class="[column.numeric && 'tabular-figures', alignOf(column)]"
            >
              <slot :name="`cell-${column.key}`" :row="row" :value="cellValue(row, column.key)">
                {{ cellValue(row, column.key) }}
              </slot>
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
