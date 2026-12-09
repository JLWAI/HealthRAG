import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { FoodSearchSource, NewFoodEntry, NewWorkoutSession } from '@/api/client'

// Query keys for cache management
export const queryKeys = {
  profile: ['profile'] as const,
  weights: (days?: number) => ['weights', days] as const,
  weightTrend: (days?: number) => ['weightTrend', days] as const,
  dailyNutrition: (date?: string) => ['dailyNutrition', date] as const,
  foodSearch: (query: string, source: FoodSearchSource) => ['foodSearch', source, query] as const,
  workouts: ['workouts'] as const,
}

// Profile hooks
export function useProfile() {
  return useQuery({
    queryKey: queryKeys.profile,
    queryFn: async () => {
      try {
        const { data } = await api.getProfile()
        return data
      } catch (error) {
        // Return null for 404 (profile not found) - not an error state
        if ((error as { response?: { status?: number } })?.response?.status === 404) {
          return null
        }
        throw error
      }
    },
  })
}

// Weight tracking hooks
export function useWeights(days?: number) {
  return useQuery({
    queryKey: queryKeys.weights(days),
    queryFn: async () => {
      const { data } = await api.getWeights(days)
      return data
    },
  })
}

export function useWeightTrend(days?: number) {
  return useQuery({
    queryKey: queryKeys.weightTrend(days),
    queryFn: async () => {
      const { data } = await api.getWeightTrend(days)
      // API returns { entries: [...], ewma_alpha, latest_trend, ... }
      // Transform to array format expected by frontend
      const entries = (data as unknown as { entries?: Array<{ date: string; weight_lbs: number; trend_weight_lbs: number }> })?.entries || []
      return entries.map(entry => ({
        date: entry.date,
        weight_lbs: entry.weight_lbs,
        trend_weight: entry.trend_weight_lbs,
        seven_day_avg: undefined as number | undefined, // not provided by the API
      }))
    },
  })
}

export function useLogWeight() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (data: { weight_lbs: number; date?: string; notes?: string }) => {
      const response = await api.logWeight(data)
      return response.data
    },
    onSuccess: () => {
      // Invalidate weight queries to refetch
      queryClient.invalidateQueries({ queryKey: ['weights'] })
      queryClient.invalidateQueries({ queryKey: ['weightTrend'] })
    },
  })
}

// Nutrition hooks
export function useDailyNutrition(date?: string) {
  return useQuery({
    queryKey: queryKeys.dailyNutrition(date),
    queryFn: async () => {
      const { data } = await api.getDailyNutrition(date)
      return data
    },
  })
}

export function useFoodSearch(query: string, source: FoodSearchSource) {
  return useQuery({
    queryKey: queryKeys.foodSearch(query, source),
    queryFn: async () => {
      const { data } = await api.searchFood(query, source)
      return data
    },
    enabled: query.length >= 2,
    staleTime: 1000 * 60 * 5, // Cache for 5 minutes
  })
}

export function useLogFood() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (data: NewFoodEntry) => {
      const response = await api.logFood(data)
      return response.data
    },
    // onSettled: a failed response does not guarantee the entry was not saved
    onSettled: () => {
      // Invalidate nutrition queries to refetch
      queryClient.invalidateQueries({ queryKey: ['dailyNutrition'] })
      queryClient.invalidateQueries({ queryKey: ['foodSearch'] })
    },
  })
}

// Workout hooks
export function useWorkoutSessions(limit = 10) {
  return useQuery({
    queryKey: [...queryKeys.workouts, 'sessions', limit],
    queryFn: async () => (await api.getWorkoutSessions(limit)).data,
  })
}

export function useExerciseSearch(q: string) {
  return useQuery({
    queryKey: ['exerciseSearch', q],
    queryFn: async () => (await api.searchExercises(q, 10)).data,
    staleTime: 1000 * 60 * 30,
    placeholderData: (prev) => prev,
  })
}

export function useLastExercise(name: string) {
  return useQuery({
    queryKey: ['lastExercise', name],
    queryFn: () => api.getLastExercise(name),
    enabled: name.length > 0,
    retry: false,
  })
}

export function useLogWorkout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (data: NewWorkoutSession) => (await api.logWorkout(data)).data,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workouts })
      queryClient.invalidateQueries({ queryKey: ['lastExercise'] })
    },
  })
}

export function useDeleteWorkout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.deleteWorkoutSession(id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workouts })
      queryClient.invalidateQueries({ queryKey: ['lastExercise'] })
    },
  })
}

// Utility hook for today's date
export function useToday() {
  // Local calendar date; toISOString() would give the UTC date
  return new Date().toLocaleDateString('en-CA')
}
