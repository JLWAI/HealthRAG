import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { UserProfile } from '@/api/client'
import type { ActivityLevel, MacroTargets, ProfileInput, Targets } from '@/api/targets'
import { useProfile } from '@/hooks/useApi'
import { useSaveProfile, useSetTargets, useTargets } from '@/hooks/useTargets'

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm'

const activityLabels: Record<ActivityLevel, string> = {
  sedentary: 'Sedentary (little exercise)',
  lightly_active: 'Lightly active (1-3 days/week)',
  moderately_active: 'Moderately active (3-5 days/week)',
  very_active: 'Very active (6-7 days/week)',
  extremely_active: 'Extremely active (physical job + training)',
}

const targetFields: { key: keyof MacroTargets; label: string; min: number; max: number }[] = [
  { key: 'calories', label: 'Calories', min: 800, max: 10000 },
  { key: 'protein_g', label: 'Protein (g)', min: 0, max: 1000 },
  { key: 'carbs_g', label: 'Carbs (g)', min: 0, max: 2000 },
  { key: 'fat_g', label: 'Fat (g)', min: 0, max: 500 },
]

function ErrorText({ show }: { show: boolean }) {
  if (!show) return null
  return <p role="alert" className="text-sm text-red-600">Could not save. Check the values and try again.</p>
}

function ProfileForm({
  profile,
  activityLevel,
  onDone,
}: {
  profile: UserProfile | null
  activityLevel: ActivityLevel
  onDone: () => void
}) {
  const save = useSaveProfile(profile !== null)
  const height = profile?.height_inches
  const [form, setForm] = useState({
    age: String(profile?.age ?? ''),
    sex: profile?.sex ?? 'male',
    feet: height ? String(Math.floor(height / 12)) : '',
    inches: height ? String(Math.round((height % 12) * 10) / 10) : '',
    weight: String(profile?.current_weight_lbs ?? ''),
    goal: profile?.goal_type ?? 'maintain',
    activity: activityLevel,
  })

  const field = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm({ ...form, [name]: e.target.value }),
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const data: ProfileInput = {
      age: Number(form.age),
      sex: form.sex as ProfileInput['sex'],
      height_inches: Number(form.feet) * 12 + Number(form.inches),
      current_weight_lbs: Number(form.weight),
      goal_type: form.goal as ProfileInput['goal_type'],
      activity_level: form.activity as ActivityLevel,
    }
    save.mutate(data, { onSuccess: onDone })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <label className="text-sm">
          Age
          <Input type="number" min={13} max={120} required {...field('age')} />
        </label>
        <label className="text-sm">
          Sex
          <select className={selectClass} {...field('sex')}>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select>
        </label>
        <label className="text-sm">
          Weight (lbs)
          <Input type="number" step="0.1" min={50} max={1000} required {...field('weight')} />
        </label>
        <label className="text-sm">
          Height (ft)
          <Input type="number" min={3} max={8} required {...field('feet')} />
        </label>
        <label className="text-sm">
          Height (in)
          <Input type="number" step="0.1" min={0} max={11.9} required {...field('inches')} />
        </label>
        <label className="text-sm">
          Goal
          <select className={selectClass} {...field('goal')}>
            <option value="cut">Cut</option>
            <option value="maintain">Maintain</option>
            <option value="recomp">Recomp</option>
            <option value="bulk">Bulk</option>
          </select>
        </label>
      </div>
      <label className="block text-sm">
        Activity level
        <select className={selectClass} {...field('activity')}>
          {Object.entries(activityLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      <ErrorText show={save.isError} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>Save profile</Button>
        {profile && <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>}
      </div>
    </form>
  )
}

function AdjustForm({ initial, onDone }: { initial: MacroTargets | null; onDone: () => void }) {
  const setTargets = useSetTargets()
  const [form, setForm] = useState<Record<keyof MacroTargets, string>>({
    calories: String(initial?.calories ?? ''),
    protein_g: String(initial?.protein_g ?? ''),
    carbs_g: String(initial?.carbs_g ?? ''),
    fat_g: String(initial?.fat_g ?? ''),
  })
  const values: MacroTargets = {
    calories: Number(form.calories),
    protein_g: Number(form.protein_g),
    carbs_g: Number(form.carbs_g),
    fat_g: Number(form.fat_g),
  }
  const macroCalories = values.protein_g * 4 + values.carbs_g * 4 + values.fat_g * 9

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setTargets.mutate(values, { onSuccess: onDone })
      }}
      className="space-y-3"
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {targetFields.map(({ key, label, min, max }) => (
          <label key={key} className="text-sm">
            {label}
            <Input
              type="number"
              min={min}
              max={max}
              step={1}
              required
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Your macros add up to {macroCalories} cal.</p>
      <ErrorText show={setTargets.isError} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={setTargets.isPending}>Save targets</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  )
}

function Summary({ targets }: { targets: Targets }) {
  const { effective, calculated, tdee, bmr, is_custom } = targets
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {tdee
          ? `Estimated TDEE ${Math.round(tdee)} cal (BMR ${Math.round(bmr ?? 0)})`
          : 'Complete your profile to calculate TDEE.'}
      </p>
      {effective && (
        <dl className="grid grid-cols-4 gap-2 text-center">
          {targetFields.map(({ key, label }) => (
            <div key={key}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-lg font-bold">{effective[key]}</dd>
            </div>
          ))}
        </dl>
      )}
      {is_custom && (
        <p className="text-xs text-muted-foreground">
          Manual targets.
          {calculated &&
            ` Calculated: ${calculated.calories} cal, ${calculated.protein_g}P / ${calculated.carbs_g}C / ${calculated.fat_g}F.`}
        </p>
      )}
    </div>
  )
}

export function NutritionTargets() {
  const profile = useProfile()
  const targets = useTargets()
  const reset = useSetTargets()
  const [editing, setEditing] = useState<'profile' | 'targets' | null>(null)
  const done = () => setEditing(null)

  let content
  if (profile.isLoading || targets.isLoading) {
    content = <p className="text-sm text-muted-foreground">Loading...</p>
  } else if (profile.isError || targets.isError) {
    content = <p role="alert" className="text-sm text-red-600">Could not load your targets.</p>
  } else if (!profile.data || editing === 'profile') {
    content = (
      <ProfileForm
        profile={profile.data ?? null}
        activityLevel={targets.data?.activity_level ?? 'sedentary'}
        onDone={done}
      />
    )
  } else if (editing === 'targets') {
    content = <AdjustForm initial={targets.data?.effective ?? null} onDone={done} />
  } else if (targets.data) {
    content = (
      <div className="space-y-3">
        <Summary targets={targets.data} />
        <ErrorText show={reset.isError} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setEditing('targets')}>Adjust targets</Button>
          <Button size="sm" variant="outline" onClick={() => setEditing('profile')}>Edit profile</Button>
          {targets.data.is_custom && (
            <Button size="sm" variant="ghost" disabled={reset.isPending} onClick={() => reset.mutate(null)}>
              Use calculated
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Daily Targets</CardTitle>
      </CardHeader>
      <CardContent>{content}</CardContent>
    </Card>
  )
}
