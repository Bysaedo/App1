import type { Database } from '~~/types/database.types'

type CategoryRow = Database['public']['Tables']['categories']['Row']
type CategoryInsert = Database['public']['Tables']['categories']['Insert']
type CategoryUpdate = Database['public']['Tables']['categories']['Update']

export type Category = Pick<CategoryRow, 'id' | 'name' | 'sort_order' | 'parent_id'>

export type CategoryInput = Omit<CategoryInsert, 'id' | 'organization_id' | 'created_at'>
export type CategoryPatch = Omit<CategoryUpdate, 'id' | 'organization_id' | 'created_at'>

/** A category with its children attached, for rendering the Drinks / Food / Dry storage tree. */
export interface CategoryTreeNode extends Category {
  children: Category[]
}

export const useCategories = () => {
  const supabase = useSupabaseClient<Database>()
  const { organizationId } = useOrganization()

  const {
    data: categories,
    status,
    error,
    refresh
  } = useEntityList<Category>('categories', async () => {
    const { data, error: queryError } = await supabase
      .from('categories')
      .select('id, name, sort_order, parent_id')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })

    if (queryError) throw queryError
    return data ?? []
  })

  /**
   * The flat list arranged into one level of nesting.
   *
   * Only one level, because that is what the data model describes — top-level
   * areas with sub-groups under them. Recursing arbitrarily deep would be
   * building for a shape nobody has asked for, and the database's self-FK does
   * not prevent one either way.
   *
   * A child whose parent is missing (or filtered out) is promoted to the top
   * rather than dropped, so no category can become invisible.
   */
  const categoryTree = computed<CategoryTreeNode[]>(() => {
    const all = categories.value
    const byId = new Map(all.map((c) => [c.id, c]))

    const roots = all.filter((c) => !c.parent_id || !byId.has(c.parent_id))
    return roots.map((root) => ({
      ...root,
      children: all.filter((c) => c.parent_id === root.id)
    }))
  })

  function requireOrganization(): string {
    const id = organizationId.value
    if (!id) {
      throw new DataAccessError('No organization is resolved yet, so nothing can be saved.')
    }
    return id
  }

  async function createCategory(input: CategoryInput): Promise<Category> {
    const created = await runMutation(
      () =>
        supabase
          .from('categories')
          .insert({ ...input, organization_id: requireOrganization() })
          .select('id, name, sort_order, parent_id')
          .single(),
      'Could not create the category.'
    )
    await refresh()
    return created
  }

  async function updateCategory(id: string, patch: CategoryPatch): Promise<Category> {
    const updated = await runMutation(
      () =>
        supabase
          .from('categories')
          .update(patch)
          .eq('id', id)
          .select('id, name, sort_order, parent_id')
          .single(),
      'Could not update the category.'
    )
    await refresh()
    return updated
  }

  /** Fails at the database if products or sub-categories still reference it (ON DELETE RESTRICT). */
  async function deleteCategory(id: string): Promise<void> {
    await runMutation(
      () => supabase.from('categories').delete().eq('id', id),
      'Could not delete the category.'
    )
    await refresh()
  }

  return {
    categories,
    categoryTree,
    status,
    error,
    refresh,
    createCategory,
    updateCategory,
    deleteCategory
  }
}
