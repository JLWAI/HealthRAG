import { apiClient } from '@/api/client'

export type ActivityLevel =
  | 'sedentary'
  | 'lightly_active'
  | 'moderately_active'
  | 'very_active'
  | 'extremely_active'

export interface MacroTargets {
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
}

export interface Targets {
  activity_level: ActivityLevel
  bmr: number | null
  tdee: number | null
  calculated: MacroTargets | null
  effective: MacroTargets | null
  is_custom: boolean
}

export interface ProfileInput {
  age: number
  sex: 'male' | 'female'
  height_inches: number
  current_weight_lbs: number
  goal_type: 'cut' | 'bulk' | 'recomp' | 'maintain'
  activity_level: ActivityLevel
}

export const targetsApi = {
  get: () => apiClient.get<Targets>('/api/profile/targets'),
  set: (data: MacroTargets) => apiClient.put<Targets>('/api/profile/targets', data),
  reset: () => apiClient.delete<Targets>('/api/profile/targets'),
  createProfile: (data: ProfileInput) => apiClient.post('/api/profile', data),
  updateProfile: (data: ProfileInput) => apiClient.put('/api/profile', data),
}
