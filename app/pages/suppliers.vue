<script setup lang="ts">
import type { DataTableColumn } from '~/components/ui/DataTable.vue'
import type { SupplierListItem } from '~/composables/useSuppliers'

/**
 * Layer 2 verification surface, now assembled from the Layer 3 vocabulary.
 *
 * It still reads real rows through the authenticated client, exercising the
 * whole chain in one place: session cookie → Supabase client → RLS policy →
 * rows scoped to this user's organization. What changed is that the table,
 * empty state and retry button are now shared components rather than markup
 * hand-rolled on this page.
 *
 * Supplier management (create/edit/delete) is a later feature slice.
 */
useHead({ title: 'Suppliers · KitchenOps' })

const { suppliers, status, error, refresh } = useSuppliers()

const ORDER_METHOD_LABELS: Record<string, string> = {
  phone: 'Phone',
  email: 'Email',
  rep: 'Rep'
}

const COLUMNS: DataTableColumn[] = [
  { key: 'name', label: 'Name' },
  { key: 'contact', label: 'Contact' },
  { key: 'order_method', label: 'Order method' }
]
</script>

<template>
  <div class="max-w-3xl">
    <h1 class="text-2xl font-semibold text-slate-900">Suppliers</h1>
    <p class="mt-1 text-sm text-slate-500">Everyone you order from.</p>

    <div v-if="status === 'pending'" class="mt-6 animate-pulse space-y-2">
      <div class="h-14 rounded-lg bg-slate-200"></div>
      <div class="h-14 rounded-lg bg-slate-200"></div>
    </div>

    <div
      v-else-if="error"
      class="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-4"
      role="alert"
    >
      <div class="flex items-start gap-3">
        <AppIcon name="circle-alert" class="mt-0.5 size-5 shrink-0 text-danger-600" />
        <div>
          <p class="text-sm font-medium text-danger-700">Couldn't load suppliers</p>
          <UiButton class="mt-3" size="sm" icon="refresh-cw" @click="refresh()">Try again</UiButton>
        </div>
      </div>
    </div>

    <div v-else class="mt-6">
      <UiDataTable
        :columns="COLUMNS"
        :rows="suppliers"
        caption="Suppliers for your organization"
        data-testid="supplier-table"
      >
        <template #cell-name="{ row }">
          <span class="font-medium text-slate-900">{{ (row as SupplierListItem).name }}</span>
        </template>
        <template #cell-contact="{ row }">
          {{ (row as SupplierListItem).contact || '—' }}
        </template>
        <template #cell-order_method="{ row }">
          {{
            (row as SupplierListItem).order_method
              ? ORDER_METHOD_LABELS[(row as SupplierListItem).order_method!]
              : '—'
          }}
        </template>

        <template #empty>
          <UiEmptyState
            icon="users"
            title="No suppliers yet"
            description="Suppliers you add will be listed here, and grouped into orders later."
          />
        </template>
      </UiDataTable>
    </div>
  </div>
</template>
