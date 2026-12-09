import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { targetsApi, type MacroTargets, type ProfileInput } from '@/api/targets'
import { queryKeys } from '@/hooks/useApi'

const targetsKey = ['targets'] as const

export function useTargets() {
  return useQuery({
    queryKey: targetsKey,
    queryFn: async () => {
      try {
        const { data } = await targetsApi.get()
        return data
      } catch (error) {
        // 404 means no profile yet
        if ((error as { response?: { status?: number } })?.response?.status === 404) {
          return null
        }
        throw error
      }
    },
  })
}

function useRefreshTargets() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: targetsKey }),
      queryClient.invalidateQueries({ queryKey: queryKeys.profile }),
    ])
}

export function useSaveProfile(exists: boolean) {
  const refresh = useRefreshTargets()
  return useMutation({
    mutationFn: (data: ProfileInput) =>
      exists ? targetsApi.updateProfile(data) : targetsApi.createProfile(data),
    onSuccess: refresh,
  })
}

/** Pass targets to override, or null to go back to the calculated ones. */
export function useSetTargets() {
  const refresh = useRefreshTargets()
  return useMutation({
    mutationFn: (data: MacroTargets | null) =>
      data ? targetsApi.set(data) : targetsApi.reset(),
    onSuccess: refresh,
  })
}
