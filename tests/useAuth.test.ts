import { expect, it, vi } from 'vitest'

const signOut = vi.fn(async () => ({ error: null }))
vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: true, supabase: { auth: { signOut } } }))
vi.mock('@/composables/useApp', () => ({ clearAppCache: () => undefined }))
vi.mock('@/utils/pushNotifications', () => ({ unregisterPushSubscription: async () => undefined }))

it('signing out leaves the other phones on the same shared account signed in', async () => {
  const { useAuth } = await import('../src/composables/useAuth')
  await useAuth().signOut()
  expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
})
