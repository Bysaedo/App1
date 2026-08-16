<script setup lang="ts">
/**
 * Layer 2 verification surface.
 *
 * This reads real rows through the authenticated client, which exercises the
 * whole chain in one place: session cookie → Supabase client → RLS policy →
 * rows scoped to this user's organization. If a supplier row inserted for your
 * organization shows up here and one inserted for another organization does
 * not, every layer underneath is working.
 *
 * Supplier management (create/edit/delete) is a later feature slice.
 */
useHead({ title: 'Suppliers · KitchenOps' })

const { suppliers, status, error, refresh } = useSuppliers()

const orderMethodLabels: Record<string, string> = {
  phone: 'Phone',
  email: 'Email',
  rep: 'Rep'
}
</script>

<template>
  <div class="max-w-3xl">
    <h1 class="text-2xl font-semibold text-slate-900">Suppliers</h1>
    <p class="mt-1 text-sm text-slate-500">Everyone you order from.</p>

    <!-- Loading -->
    <div v-if="status === 'pending'" class="mt-6 animate-pulse space-y-2">
      <div class="h-14 rounded-lg bg-slate-200"></div>
      <div class="h-14 rounded-lg bg-slate-200"></div>
    </div>

    <!-- Query failed -->
    <div
      v-else-if="error"
      class="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-4"
      role="alert"
    >
      <div class="flex items-start gap-3">
        <AppIcon name="circle-alert" class="mt-0.5 size-5 shrink-0 text-danger-600" />
        <div>
          <p class="text-sm font-medium text-danger-700">Couldn't load suppliers</p>
          <button
            type="button"
            class="mt-3 inline-flex items-center gap-2 rounded-md bg-harbor-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-harbor-600 focus:ring-2 focus:ring-harbor-500/40 focus:ring-offset-2 focus:outline-none"
            @click="refresh()"
          >
            <AppIcon name="refresh-cw" class="size-4" />
            Try again
          </button>
        </div>
      </div>
    </div>

    <!-- Empty: the query worked, there is simply nothing here yet. -->
    <div
      v-else-if="!suppliers.length"
      class="mt-6 rounded-lg border border-slate-200 bg-white p-6 text-center"
    >
      <p class="text-sm font-medium text-slate-900">No suppliers yet</p>
      <p class="mt-1 text-sm text-slate-500">
        Suppliers you add will be listed here, grouped into orders later.
      </p>
    </div>

    <!-- Rows. Desktop-first table; stacks to cards on small screens. -->
    <div v-else class="mt-6 overflow-hidden rounded-lg border border-slate-200 bg-white">
      <table class="w-full text-left text-sm">
        <thead class="hidden border-b border-slate-200 bg-slate-100 sm:table-header-group">
          <tr>
            <th scope="col" class="px-4 py-3 font-medium text-slate-600">Name</th>
            <th scope="col" class="px-4 py-3 font-medium text-slate-600">Contact</th>
            <th scope="col" class="px-4 py-3 font-medium text-slate-600">Order method</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-200">
          <tr
            v-for="supplier in suppliers"
            :key="supplier.id"
            class="block sm:table-row"
            data-testid="supplier-row"
          >
            <td class="block px-4 pt-4 font-medium text-slate-900 sm:table-cell sm:py-3">
              {{ supplier.name }}
            </td>
            <td class="block px-4 text-slate-600 sm:table-cell sm:py-3">
              {{ supplier.contact || '—' }}
            </td>
            <td class="block px-4 pt-1 pb-4 text-slate-600 sm:table-cell sm:py-3">
              {{ supplier.order_method ? orderMethodLabels[supplier.order_method] : '—' }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
