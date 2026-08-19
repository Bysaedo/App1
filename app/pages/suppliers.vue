<script setup lang="ts">
import type { Supplier } from '~/composables/useSuppliers'
import type { Product } from '~/composables/useProducts'
import {
  EMPTY_SUPPLIER_FORM,
  describeOrderMethod,
  tallySupplierProducts,
  toSupplierPayload,
  type SupplierFormValues,
  type OrderMethod
} from '~/utils/suppliers'

/**
 * Suppliers — where CLAUDE.md's first tenet is visible rather than merely true.
 *
 * Every competitor in this space ties ordering to distributors it has a deal
 * with, which is why their supplier screens are pick-lists. This one is a text
 * field. A venue can add the man who drops off limes on a Thursday with the
 * same two keystrokes it uses to add Pepsi, and nothing anywhere asks whether
 * he is on a list. That is the product's advantage, so the screen says it out
 * loud instead of leaving it to be inferred from an absence.
 *
 * It is also where the ordering loop gets unblocked. A product with no supplier
 * can never appear in a suggested order — the RPC groups by vendor and there is
 * no group for it — so the orders screen sends her here, and the count of
 * stranded products sits above the list rather than waiting to be discovered.
 */
useHead({ title: 'Suppliers · KitchenOps' })

const route = useRoute()

const {
  suppliers,
  status,
  error,
  refresh,
  createSupplier,
  updateSupplier,
  reassignProducts,
  deleteSupplier
} = useSuppliers()

const {
  products,
  status: productsStatus,
  assignProductsToSupplier,
  refresh: refreshProducts
} = useProducts()

const tally = computed(() => tallySupplierProducts(products.value))
const unassignedProducts = computed(() => products.value.filter((p) => !p.supplier_id))

function productCount(supplierId: string): number {
  return tally.value.bySupplier.get(supplierId) ?? 0
}

function productsFor(supplierId: string): Product[] {
  return products.value.filter((product) => product.supplier_id === supplierId)
}

// --- adding and editing -----------------------------------------------------

const adding = ref(false)
const editingId = ref<string | null>(null)
const form = ref<SupplierFormValues>({ ...EMPTY_SUPPLIER_FORM })
const saving = ref(false)
const formError = ref<string | null>(null)

/** Names other than the one being edited, so editing a supplier is not a duplicate of itself. */
const otherNames = computed(() =>
  suppliers.value.filter((s) => s.id !== editingId.value).map((s) => s.name)
)

function startAdd() {
  editingId.value = null
  formError.value = null
  form.value = { ...EMPTY_SUPPLIER_FORM }
  adding.value = true
}

function startEdit(supplier: Supplier) {
  adding.value = false
  formError.value = null
  form.value = {
    name: supplier.name,
    contact: supplier.contact ?? '',
    order_method: (supplier.order_method as OrderMethod | null) ?? null,
    order_note: supplier.order_note ?? ''
  }
  editingId.value = supplier.id
}

function cancelForm() {
  adding.value = false
  editingId.value = null
  formError.value = null
}

async function save() {
  saving.value = true
  formError.value = null
  try {
    const payload = toSupplierPayload(form.value)
    if (editingId.value) await updateSupplier(editingId.value, payload)
    else await createSupplier(payload)
    cancelForm()
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : 'Could not save the supplier.'
  } finally {
    saving.value = false
  }
}

// --- assigning stranded products --------------------------------------------

/**
 * Opened by default when the orders screen sent her here, because arriving from
 * "these products have no supplier" and finding the panel shut would be one
 * click of nothing happening.
 */
const unassignedOpen = ref(route.query.unassigned !== undefined)
const assigning = ref(false)
const assignError = ref<string | null>(null)
/** Counted across the session so the panel can confirm work that has left the list. */
const assignedThisVisit = ref(0)

async function assign(productIds: string[], supplierId: string) {
  const supplier = suppliers.value.find((s) => s.id === supplierId)
  if (!supplier) return

  assigning.value = true
  assignError.value = null
  try {
    const moved = await assignProductsToSupplier(productIds, {
      id: supplier.id,
      name: supplier.name
    })
    assignedThisVisit.value += moved
  } catch (cause) {
    assignError.value = cause instanceof Error ? cause.message : 'Could not assign those products.'
  } finally {
    assigning.value = false
  }
}

// --- removing a supplier ----------------------------------------------------

/**
 * Deleting is a two-shape flow because the answer depends on whether anything
 * points at the supplier.
 *
 * With no products it is a plain confirmation. With products it cannot be a
 * confirmation at all: the foreign key is ON DELETE RESTRICT, so pressing
 * delete would simply fail — correctly, because products silently losing the
 * record of who supplies them is worse than an error. But refusing and stopping
 * there would leave a venue that switched depots unable to tidy up without
 * re-pointing thirty-one products by hand, so the same panel offers to move
 * them somewhere first.
 */
const removingId = ref<string | null>(null)
const reassignTo = ref<string | null>(null)
const removing = ref(false)
const removeError = ref<string | null>(null)

const removingCount = computed(() => (removingId.value ? productCount(removingId.value) : 0))

/** Somewhere for the products to go. Cannot include the supplier being removed. */
const reassignOptions = computed(() =>
  suppliers.value
    .filter((s) => s.id !== removingId.value)
    .map((s) => ({ value: s.id, label: s.name }))
)

function startRemove(supplier: Supplier) {
  cancelForm()
  removeError.value = null
  reassignTo.value = null
  removingId.value = supplier.id
}

function cancelRemove() {
  removingId.value = null
  reassignTo.value = null
  removeError.value = null
}

async function confirmRemove() {
  const id = removingId.value
  if (!id) return

  removing.value = true
  removeError.value = null
  try {
    // Products move first. If the delete then fails, they have simply changed
    // supplier and the old one is still listed — visible right here, and fixed
    // by pressing delete again. The reverse order could delete a supplier whose
    // products never moved, which the database forbids anyway.
    if (removingCount.value > 0) {
      if (!reassignTo.value) {
        removeError.value = 'Choose where these products should go first.'
        return
      }
      await reassignProducts(id, reassignTo.value)
      await refreshProducts()
    }
    await deleteSupplier(id)
    cancelRemove()
  } catch (cause) {
    removeError.value = cause instanceof Error ? cause.message : 'Could not remove the supplier.'
  } finally {
    removing.value = false
  }
}

// --- per-supplier product lists ---------------------------------------------

const expanded = ref<string[]>([])

function toggleProducts(supplierId: string) {
  expanded.value = expanded.value.includes(supplierId)
    ? expanded.value.filter((id) => id !== supplierId)
    : [...expanded.value, supplierId]
}

const loading = computed(() => status.value === 'pending' || productsStatus.value === 'pending')
</script>

<template>
  <div class="max-w-3xl">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold text-slate-900">Suppliers</h1>
        <!--
          Said out loud, because it is the reason to choose this over the
          alternatives and it is invisible otherwise: nothing on this screen
          asks who you have an account with.
        -->
        <p class="mt-1 max-w-prose text-sm text-slate-500">
          The vendors you order from — add anyone you like. No approved list, no catalogue, no
          partnered distributors.
        </p>
      </div>
      <UiButton v-if="!adding" icon="plus" @click="startAdd">Add supplier</UiButton>
    </div>

    <!-- Loading -->
    <div v-if="loading" class="mt-6 animate-pulse space-y-3">
      <div class="h-20 rounded-lg bg-slate-200"></div>
      <div class="h-20 rounded-lg bg-slate-200"></div>
    </div>

    <!-- Failed -->
    <div
      v-else-if="error"
      role="alert"
      class="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-4"
    >
      <div class="flex items-start gap-3">
        <AppIcon name="circle-alert" class="mt-0.5 size-5 shrink-0 text-danger-600" />
        <div>
          <p class="text-sm font-medium text-danger-700">Couldn't load your suppliers</p>
          <p class="mt-1 text-sm text-danger-700">
            This is usually a connection problem rather than anything wrong with your data.
          </p>
          <UiButton class="mt-3" size="sm" icon="refresh-cw" @click="refresh()">Try again</UiButton>
        </div>
      </div>
    </div>

    <template v-else>
      <!-- Adding -->
      <UiCard v-if="adding" class="mt-6" title="Add a supplier">
        <SupplierForm
          v-model="form"
          :existing-names="otherNames"
          :saving="saving"
          submit-label="Add supplier"
          @submit="save"
          @cancel="cancelForm"
        />
        <p v-if="formError" role="alert" class="mt-3 text-sm text-danger-700">{{ formError }}</p>
      </UiCard>

      <!--
        The stranded products, above the list because they are the thing on this
        screen that is actually blocking something. A product with no supplier
        cannot be ordered however low it runs.
      -->
      <UiCard v-if="tally.unassigned > 0" class="mt-6" title="Products with no supplier">
        <template #actions>
          <UiButton size="sm" variant="outline" @click="unassignedOpen = !unassignedOpen">
            {{ unassignedOpen ? 'Hide' : 'Assign suppliers' }}
          </UiButton>
        </template>

        <p class="text-sm text-slate-600">
          <span class="font-medium text-slate-900">{{ tally.unassigned }}</span>
          {{ tally.unassigned === 1 ? 'product has' : 'products have' }} no supplier yet, so
          {{ tally.unassigned === 1 ? 'it' : 'they' }} can never turn up in a suggested order —
          orders are grouped by who you buy from, and
          {{ tally.unassigned === 1 ? 'it has' : 'they have' }} nobody.
        </p>

        <UnassignedProducts
          v-if="unassignedOpen"
          class="mt-4"
          :products="unassignedProducts"
          :suppliers="suppliers"
          :assigning="assigning"
          :error="assignError"
          @assign="assign"
        />
      </UiCard>

      <p v-else-if="products.length" class="mt-6 text-sm text-success-700">
        Every product has a supplier, so nothing is stuck out of the ordering.
      </p>

      <!-- No suppliers at all -->
      <UiEmptyState
        v-if="!suppliers.length && !adding"
        class="mt-6"
        icon="users"
        title="No suppliers yet"
        description="Add whoever you buy from — a distributor, the cash and carry, the man with the limes. There is no list to pick from and nothing to sign up to."
        action-label="Add your first supplier"
        action-icon="plus"
        @action="startAdd"
      />

      <!-- The suppliers themselves -->
      <div v-else class="mt-6 space-y-4">
        <UiCard v-for="supplier in suppliers" :key="supplier.id">
          <!-- Editing replaces the card body, so the row stays where it was. -->
          <template v-if="editingId === supplier.id">
            <h2 class="mb-4 text-base font-semibold text-slate-900">Edit {{ supplier.name }}</h2>
            <SupplierForm
              v-model="form"
              :existing-names="otherNames"
              :saving="saving"
              submit-label="Save changes"
              @submit="save"
              @cancel="cancelForm"
            />
            <p v-if="formError" role="alert" class="mt-3 text-sm text-danger-700">
              {{ formError }}
            </p>
          </template>

          <template v-else>
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <h2 class="text-base font-semibold text-slate-900">{{ supplier.name }}</h2>

                <dl class="mt-2 space-y-1 text-sm">
                  <div class="flex gap-2">
                    <dt class="text-slate-500">Contact</dt>
                    <dd class="text-slate-900">{{ supplier.contact || 'Not recorded' }}</dd>
                  </div>
                  <div class="flex gap-2">
                    <dt class="text-slate-500">Ordering</dt>
                    <dd class="text-slate-900">
                      {{
                        describeOrderMethod(supplier.order_method, supplier.order_note) ??
                        'Not recorded'
                      }}
                    </dd>
                  </div>
                </dl>
              </div>

              <div class="flex shrink-0 gap-2">
                <UiButton size="sm" variant="outline" icon="pencil" @click="startEdit(supplier)">
                  Edit
                </UiButton>
                <UiButton size="sm" variant="ghost" icon="trash-2" @click="startRemove(supplier)">
                  Remove
                </UiButton>
              </div>
            </div>

            <!--
              A supplier with nothing assigned is a normal state, not a broken
              one — somebody just added, or one kept on the books for next
              season. It says so plainly instead of showing an empty list.
            -->
            <div class="mt-3 border-t border-slate-200 pt-3">
              <p v-if="productCount(supplier.id) === 0" class="text-sm text-slate-500">
                No products assigned yet. That's fine — assign some whenever you like.
              </p>
              <template v-else>
                <button
                  type="button"
                  class="rounded text-sm font-medium text-harbor-600 hover:underline focus-visible:ring-2 focus-visible:ring-harbor-500 focus-visible:outline-none"
                  :aria-expanded="expanded.includes(supplier.id)"
                  @click="toggleProducts(supplier.id)"
                >
                  {{ productCount(supplier.id) }}
                  {{ productCount(supplier.id) === 1 ? 'product' : 'products' }}
                  <span aria-hidden="true">{{ expanded.includes(supplier.id) ? '▾' : '▸' }}</span>
                </button>

                <ul v-if="expanded.includes(supplier.id)" class="mt-2 space-y-1">
                  <li v-for="product in productsFor(supplier.id)" :key="product.id">
                    <NuxtLink
                      :to="`/inventory/${product.id}`"
                      class="text-sm text-harbor-600 hover:underline"
                    >
                      {{ product.name }}
                    </NuxtLink>
                    <span v-if="product.category" class="text-sm text-slate-500">
                      · {{ product.category.name }}
                    </span>
                  </li>
                </ul>
              </template>
            </div>

            <!-- Removing -->
            <div
              v-if="removingId === supplier.id"
              class="mt-4 rounded-md border border-warning-200 bg-warning-50 p-4"
            >
              <template v-if="removingCount === 0">
                <p class="text-sm text-warning-700">
                  Remove {{ supplier.name }}? Nothing is assigned to them, so nothing else changes.
                </p>
                <div class="mt-3 flex flex-wrap gap-2">
                  <UiButton
                    size="sm"
                    variant="destructive"
                    :loading="removing"
                    @click="confirmRemove"
                  >
                    Yes, remove
                  </UiButton>
                  <UiButton size="sm" variant="ghost" @click="cancelRemove">Keep them</UiButton>
                </div>
              </template>

              <template v-else-if="!reassignOptions.length">
                <p class="text-sm text-warning-700">
                  {{ supplier.name }} still supplies {{ removingCount }}
                  {{ removingCount === 1 ? 'product' : 'products' }}, and there is nobody else to
                  move them to. Add another supplier first, then remove this one.
                </p>
                <div class="mt-3">
                  <UiButton size="sm" variant="ghost" @click="cancelRemove">Close</UiButton>
                </div>
              </template>

              <template v-else>
                <p class="text-sm text-warning-700">
                  {{ supplier.name }} still supplies {{ removingCount }}
                  {{ removingCount === 1 ? 'product' : 'products' }}. Those products keep their
                  history either way — they just need somewhere to be bought from.
                </p>
                <div class="mt-3 sm:max-w-xs">
                  <UiSelect
                    v-model="reassignTo"
                    label="Move their products to"
                    :options="reassignOptions"
                    placeholder="Choose a supplier"
                  />
                </div>
                <div class="mt-3 flex flex-wrap gap-2">
                  <UiButton
                    size="sm"
                    variant="destructive"
                    :loading="removing"
                    :disabled="!reassignTo"
                    @click="confirmRemove"
                  >
                    Move {{ removingCount }} and remove
                  </UiButton>
                  <UiButton size="sm" variant="ghost" @click="cancelRemove">Keep them</UiButton>
                </div>
              </template>

              <p v-if="removeError" role="alert" class="mt-3 text-sm text-danger-700">
                {{ removeError }}
              </p>
            </div>
          </template>
        </UiCard>
      </div>
    </template>
  </div>
</template>
