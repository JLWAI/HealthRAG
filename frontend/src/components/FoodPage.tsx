import { useState } from 'react'
import { Plus, Search, Utensils } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { FoodItem, FoodSearchSource, MealType, NewFoodEntry } from '@/api/client'
import { useDailyNutrition, useFoodSearch, useLogFood, useToday } from '@/hooks/useApi'

const MEALS: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack']

const SOURCES: { value: FoodSearchSource; label: string }[] = [
  { value: 'local', label: 'Saved foods' },
  { value: 'usda', label: 'USDA' },
  { value: 'off', label: 'Open Food Facts' },
]

const selectClass =
  'h-10 rounded-md border border-input bg-background px-3 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function errorDetail(error: unknown) {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  return typeof detail === 'string' ? detail : (error as Error).message
}

// External results carry per-100g macros, even when the API reports another serving size
function normalizeResult(item: FoodItem): FoodItem {
  const isExternal = item.source === 'usda_fdc' || item.source === 'open_food_facts'
  return isExternal ? { ...item, serving_size: '100g' } : item
}

// The backend stores a new food row on every log, so identical results repeat
function uniqueResults(items: FoodItem[]) {
  const byKey = new Map(
    items.map(normalizeResult).map((f) => [
      [f.food_name, f.serving_size, f.calories, f.protein_g, f.carbs_g, f.fat_g].join('|'),
      f,
    ])
  )
  return [...byKey.values()]
}

function DailyTotals({ date }: { date: string }) {
  const { data, isLoading, error } = useDailyNutrition(date)

  const totals = [
    { label: 'Calories', value: data?.total_calories, unit: '' },
    { label: 'Protein', value: data?.total_protein_g, unit: 'g' },
    { label: 'Carbs', value: data?.total_carbs_g, unit: 'g' },
    { label: 'Fat', value: data?.total_fat_g, unit: 'g' },
  ]

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Utensils className="h-4 w-4" />
          Daily Totals
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <p className="text-sm text-red-600">Could not load totals: {errorDetail(error)}</p>
        )}
        <div className="grid grid-cols-4 gap-2 text-center">
          {totals.map(({ label, value, unit }) => (
            <div key={label}>
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-xl font-bold">
                {value === undefined || error ? '--' : `${Math.round(value)}${unit}`}
              </p>
            </div>
          ))}
        </div>
        {isLoading && <p className="text-sm text-muted-foreground">Loading...</p>}
        {!error && data?.entry_count === 0 && (
          <p className="text-sm text-muted-foreground">No food logged for this day</p>
        )}
        {!error && data && data.entry_count > 0 && (
          <ul className="divide-y border-t">
            {data.entries.map((entry) => (
              <li key={entry.id} className="flex justify-between gap-2 py-2 text-sm">
                <div>
                  <p className="font-medium">{entry.food_name}</p>
                  <p className="text-xs text-muted-foreground capitalize">
                    {entry.meal_type || 'unspecified'} · {entry.serving_quantity} serving(s)
                  </p>
                </div>
                <div className="text-right">
                  <p>{Math.round(entry.calories)} cal</p>
                  <p className="text-xs text-muted-foreground">
                    P {Math.round(entry.protein_g)} · C {Math.round(entry.carbs_g)} · F{' '}
                    {Math.round(entry.fat_g)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

function FoodSearch({ onSelect }: { onSelect: (food: FoodItem) => void }) {
  const [text, setText] = useState('')
  const [source, setSource] = useState<FoodSearchSource>('local')
  const [search, setSearch] = useState<{ query: string; source: FoodSearchSource }>({
    query: '',
    source: 'local',
  })
  const { data, isFetching, error } = useFoodSearch(search.query, search.source)
  const results = data ? uniqueResults(data) : undefined

  // Search on submit so external APIs are not hit on every keystroke
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (text.trim().length >= 2) setSearch({ query: text.trim(), source })
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Search className="h-4 w-4" />
          Search Food
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
          <Input
            aria-label="Search query"
            placeholder="Food name (2+ characters)"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="flex-1 min-w-40"
          />
          <select
            aria-label="Search source"
            value={source}
            onChange={(e) => setSource(e.target.value as FoodSearchSource)}
            className={selectClass}
          >
            {SOURCES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <Button type="submit" disabled={text.trim().length < 2}>
            Search
          </Button>
        </form>
        {isFetching && <p className="text-sm text-muted-foreground">Searching...</p>}
        {error && <p className="text-sm text-red-600">Search failed: {errorDetail(error)}</p>}
        {results?.length === 0 && (
          <p className="text-sm text-muted-foreground">No results. Enter the food manually.</p>
        )}
        {results && results.length > 0 && (
          <ul className="divide-y max-h-72 overflow-y-auto">
            {results.map((food, i) => (
              <li key={`${food.external_id}-${i}`}>
                <button
                  type="button"
                  onClick={() => onSelect(food)}
                  className="w-full py-2 text-left text-sm hover:bg-accent"
                >
                  <p className="font-medium">{food.food_name}</p>
                  <p className="text-xs text-muted-foreground">
                    {food.serving_size} · {Math.round(food.calories)} cal · P{' '}
                    {Math.round(food.protein_g)} · C {Math.round(food.carbs_g)} · F{' '}
                    {Math.round(food.fat_g)}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

const NUMBER_FIELDS = [
  { name: 'calories', label: 'Calories' },
  { name: 'protein_g', label: 'Protein (g)' },
  { name: 'carbs_g', label: 'Carbs (g)' },
  { name: 'fat_g', label: 'Fat (g)' },
] as const

const EMPTY_FIELDS = {
  food_name: '',
  serving_size: '',
  serving_quantity: '1',
  calories: '',
  protein_g: '',
  carbs_g: '',
  fat_g: '',
}

// Remounted (via key) when a search result is picked, which resets the fields
function LogFoodForm({ date, food }: { date: string; food: FoodItem | null }) {
  const [fields, setFields] = useState(() =>
    food
      ? {
          food_name: food.food_name.slice(0, 200),
          serving_size: food.serving_size.slice(0, 100),
          serving_quantity: '1',
          calories: String(food.calories),
          protein_g: String(food.protein_g),
          carbs_g: String(food.carbs_g),
          fat_g: String(food.fat_g),
        }
      : EMPTY_FIELDS
  )
  const [meal, setMeal] = useState<MealType>('breakfast')
  const logFood = useLogFood()

  const set = (name: keyof typeof fields) => (e: React.ChangeEvent<HTMLInputElement>) => {
    logFood.reset()
    setFields((f) => ({ ...f, [name]: e.target.value }))
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!fields.food_name.trim()) return

    const source: NewFoodEntry['source'] =
      food?.source === 'usda_fdc' || food?.source === 'open_food_facts' ? food.source : 'manual'

    logFood.mutate(
      {
        date,
        meal_type: meal,
        food_name: fields.food_name.trim(),
        serving_size: fields.serving_size.trim() || '1 serving',
        serving_quantity: Number(fields.serving_quantity),
        calories: Number(fields.calories),
        protein_g: Number(fields.protein_g),
        carbs_g: Number(fields.carbs_g),
        fat_g: Number(fields.fat_g),
        source,
      },
      { onSuccess: () => setFields(EMPTY_FIELDS) }
    )
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Plus className="h-4 w-4" />
          Log Food
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="block text-sm">
            Name
            <Input required maxLength={200} value={fields.food_name} onChange={set('food_name')} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-sm">
              Serving size
              <Input
                maxLength={100}
                placeholder="1 serving"
                value={fields.serving_size}
                onChange={set('serving_size')}
              />
            </label>
            <label className="block text-sm">
              Servings
              <Input
                required
                type="number"
                min="0.01"
                step="any"
                value={fields.serving_quantity}
                onChange={set('serving_quantity')}
              />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">Nutrition per serving</p>
          <div className="grid grid-cols-2 gap-2">
            {NUMBER_FIELDS.map(({ name, label }) => (
              <label key={name} className="block text-sm">
                {label}
                <Input
                  required
                  type="number"
                  min="0"
                  step="any"
                  value={fields[name]}
                  onChange={set(name)}
                />
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <select
              aria-label="Meal"
              value={meal}
              onChange={(e) => setMeal(e.target.value as MealType)}
              className={selectClass}
            >
              {MEALS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <Button type="submit" className="flex-1" disabled={logFood.isPending}>
              Log Food
            </Button>
          </div>
        </form>
        {logFood.isSuccess && <p className="text-sm text-green-600 mt-2">Food logged!</p>}
        {logFood.error && (
          <p className="text-sm text-red-600 mt-2">
            Logging failed: {errorDetail(logFood.error)}. The entry may still have been saved, so
            check the daily totals before retrying.
          </p>
        )}
      </CardContent>
    </Card>
  )
}

export function FoodPage() {
  const today = useToday()
  const [date, setDate] = useState(today)
  const [selected, setSelected] = useState<{ food: FoodItem; pick: number } | null>(null)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Food</h1>
        <Input
          type="date"
          aria-label="Log date"
          value={date}
          onChange={(e) => setDate(e.target.value || today)}
          className="w-auto"
        />
      </div>
      <DailyTotals date={date} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        <FoodSearch
          onSelect={(food) => setSelected((s) => ({ food, pick: (s?.pick ?? 0) + 1 }))}
        />
        <LogFoodForm key={selected?.pick ?? 0} date={date} food={selected?.food ?? null} />
      </div>
    </div>
  )
}
