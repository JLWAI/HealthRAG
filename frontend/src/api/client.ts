import axios from 'axios'

// API base URL - uses proxy in development, direct URL in production
const API_BASE_URL = import.meta.env.VITE_API_URL || ''

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
})

// Request interceptor to add auth token
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Auth token storage key and unauthorized notification (AuthContext subscribes)
export const TOKEN_KEY = 'healthrag_token'

type UnauthorizedHandler = (previousToken: string | null) => void
let unauthorizedHandler: UnauthorizedHandler | null = null

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  unauthorizedHandler = handler
}

// Pull a readable message out of an axios/FastAPI error
export function getErrorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail
    if (err.response?.status === 503) {
      return 'Sign-in is not available: the server has authentication turned off or unconfigured.'
    }
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg)
    if (!err.response) return 'Cannot reach the server. Check your connection and try again.'
  }
  return err instanceof Error ? err.message : fallback
}

// Response interceptor: on 401 clear the token and tell the auth context (no hard redirect)
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const url: string = error.config?.url ?? ''
    const isCredentialCall = url.includes('/api/auth/login') || url.includes('/api/auth/signup')
    if (error.response?.status === 401 && !isCredentialCall) {
      const previous = localStorage.getItem(TOKEN_KEY)
      localStorage.removeItem(TOKEN_KEY)
      if (previous) unauthorizedHandler?.(previous)
    }
    return Promise.reject(error)
  }
)

// Auth Types
export interface LoginRequest {
  email: string
  password: string
}

export interface SignupRequest extends LoginRequest {
  name: string
}

export interface Token {
  access_token: string
  token_type: string
  expires_in: number
}

export interface TokenData {
  user_id: string
  email: string
}

// API Types (matching FastAPI schemas)
export interface UserProfile {
  id: string
  name: string | null
  age: number | null
  sex: 'male' | 'female' | null
  height_inches: number | null
  current_weight_lbs: number | null
  target_weight_lbs: number | null
  goal_type: 'cut' | 'bulk' | 'recomp' | 'maintain' | null
  tdee: number | null
  target_calories: number | null
  target_protein_g: number | null
  target_carbs_g: number | null
  target_fat_g: number | null
}

export interface WeightEntry {
  id?: number
  date: string
  weight_lbs: number
  notes?: string
}

export interface WeightTrend {
  date: string
  weight_lbs: number
  trend_weight: number
  seven_day_avg?: number
}

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack'
export type FoodSearchSource = 'local' | 'usda' | 'off'

export interface FoodItem {
  food_name: string
  serving_size: string
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  source: string
  external_id: string | null
}

export interface NewFoodEntry {
  date: string
  meal_type: MealType
  food_name: string
  serving_size: string
  serving_quantity: number
  // Macros are per serving; the backend multiplies by serving_quantity
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  source: 'usda_fdc' | 'open_food_facts' | 'manual'
}

export interface FoodEntry {
  id: number
  date: string
  meal_type: MealType | null
  food_name: string
  serving_quantity: number
  // Macros are totals for the entry
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
}

export interface DailyNutrition {
  date: string
  total_calories: number
  total_protein_g: number
  total_carbs_g: number
  total_fat_g: number
  entry_count: number
  entries: FoodEntry[]
}

export interface NewWorkoutSet {
  set_number: number
  exercise_name: string
  weight_lbs: number
  reps_completed: number
  rir?: number
  notes?: string
}

export interface NewWorkoutSession {
  date: string
  workout_name?: string
  notes?: string
  sets: NewWorkoutSet[]
}

export interface WorkoutSet {
  id: number
  session_id: number
  set_number: number
  exercise_name: string
  weight_lbs: number
  reps_completed: number
  rir: number | null
  notes: string | null
  timestamp: string
}

export interface WorkoutSession {
  id: number
  user_id: string
  date: string
  workout_name: string | null
  notes: string | null
  created_at: string
  sets: WorkoutSet[]
}

export interface ExerciseInfo {
  name: string
  tier: string
  muscle_group: string
  equipment: string
}

export interface LastExercise {
  exercise_name: string
  date: string
  sets: { set_number: number; weight_lbs: number; reps_completed: number; rir: number | null }[]
}

const FOOD_SEARCH_PATHS: Record<FoodSearchSource, string> = {
  local: '/api/nutrition/search',
  usda: '/api/nutrition/search/usda',
  off: '/api/nutrition/search/off',
}

// API Functions
export const api = {
  // Health check
  health: () => apiClient.get('/health'),

  // Auth
  login: (data: LoginRequest) => apiClient.post<Token>('/api/auth/login', data),
  signup: (data: SignupRequest) => apiClient.post<Token>('/api/auth/signup', data),
  logout: () => apiClient.post('/api/auth/logout'),
  getMe: () => apiClient.get<TokenData>('/api/auth/me'),

  // Profile
  getProfile: () => apiClient.get<UserProfile>('/api/profile'),
  updateProfile: (data: Partial<UserProfile>) => apiClient.put('/api/profile', data),

  // Weight tracking
  getWeights: (days?: number) =>
    apiClient.get<WeightEntry[]>(`/api/weight/entries${days ? `?days=${days}` : ''}`),
  logWeight: (data: { weight_lbs: number; date?: string; notes?: string }) =>
    apiClient.post<WeightEntry>('/api/weight/entries', data),
  getWeightTrend: (days?: number) =>
    apiClient.get<WeightTrend[]>(`/api/weight/trend${days ? `?days=${days}` : ''}`),

  // Nutrition
  searchFood: (query: string, source: FoodSearchSource) =>
    apiClient.get<FoodItem[]>(FOOD_SEARCH_PATHS[source], { params: { q: query } }),
  logFood: (data: NewFoodEntry) =>
    apiClient.post<FoodEntry>('/api/nutrition/foods', data),
  getDailyNutrition: (date?: string) =>
    apiClient.get<DailyNutrition>('/api/nutrition/daily-totals', { params: { log_date: date } }),

  // Workouts
  getWorkoutSessions: (limit = 10) =>
    apiClient.get<WorkoutSession[]>('/api/workouts/sessions', { params: { limit } }),
  logWorkout: (data: NewWorkoutSession) =>
    apiClient.post<WorkoutSession>('/api/workouts/sessions', data),
  deleteWorkoutSession: (id: number) => apiClient.delete(`/api/workouts/sessions/${id}`),
  searchExercises: (q: string, limit = 20) =>
    apiClient.get<ExerciseInfo[]>('/api/workouts/exercises', { params: { q, limit } }),
  // 404 means no history yet (normal): resolve to null instead of throwing
  getLastExercise: async (name: string): Promise<LastExercise | null> => {
    try {
      const { data } = await apiClient.get<LastExercise>('/api/workouts/exercises/last', {
        params: { name },
      })
      return data
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) return null
      throw err
    }
  },
}
