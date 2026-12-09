import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, Copy, Dumbbell, Plus, Trash2, X } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/api/client'
import type { LastExercise, NewWorkoutSet, WorkoutSession } from '@/api/client'
import {
  useDeleteWorkout,
  useExerciseSearch,
  useLastExercise,
  useLogWorkout,
  useToday,
  useWorkoutSessions,
} from '@/hooks/useApi'

// ---------- Draft model (strings so inputs can be empty) ----------

interface DraftSet {
  weight: string
  reps: string
  rir: string
}

interface DraftExercise {
  id: string
  name: string
  sets: DraftSet[]
}

interface Draft {
  name: string
  date: string
  exercises: DraftExercise[]
}

const DRAFT_KEY = 'healthrag_workout_draft'
const BLANK_SET: DraftSet = { weight: '', reps: '', rir: '' }

const newId = () => Math.random().toString(36).slice(2, 10)

function loadDraft(today: string): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw) {
      const d = JSON.parse(raw) as Draft
      if (d && Array.isArray(d.exercises)) {
        return { name: d.name ?? '', date: d.date || today, exercises: d.exercises }
      }
    }
  } catch {
    // ignore corrupt or unavailable storage
  }
  return { name: '', date: today, exercises: [] }
}

function saveDraft(draft: Draft) {
  try {
    if (draft.exercises.length === 0 && !draft.name) localStorage.removeItem(DRAFT_KEY)
    else localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // storage full or blocked: draft just won't persist
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    // ignore
  }
}

const isBlank = (s: DraftSet) => s.weight === '' && s.reps === '' && s.rir === ''

function fmtSet(s: { weight_lbs: number; reps_completed: number; rir: number | null }) {
  return `${s.weight_lbs}×${s.reps_completed}${s.rir != null ? ` @RIR${s.rir}` : ''}`
}

// Parse "YYYY-MM-DD" (or ISO) as a local calendar date
function fmtDate(date: string) {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

function fmtShortDate(date: string) {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// Convert a saved session into draft exercises (grouped by exercise, in order)
function sessionToExercises(session: WorkoutSession): DraftExercise[] {
  const byName = new Map<string, DraftExercise>()
  const sorted = [...session.sets].sort((a, b) => a.set_number - b.set_number)
  for (const s of sorted) {
    let ex = byName.get(s.exercise_name)
    if (!ex) {
      ex = { id: newId(), name: s.exercise_name, sets: [] }
      byName.set(s.exercise_name, ex)
    }
    ex.sets.push({
      weight: String(s.weight_lbs),
      reps: String(s.reps_completed),
      rir: s.rir != null ? String(s.rir) : '',
    })
  }
  return [...byName.values()]
}

function summarize(session: WorkoutSession) {
  const groups = new Map<string, WorkoutSession['sets']>()
  for (const s of session.sets) {
    groups.set(s.exercise_name, [...(groups.get(s.exercise_name) ?? []), s])
  }
  return [...groups.entries()].map(([name, sets]) => {
    const top = sets.reduce((a, b) =>
      b.weight_lbs > a.weight_lbs || (b.weight_lbs === a.weight_lbs && b.reps_completed > a.reps_completed)
        ? b
        : a
    )
    return { name, count: sets.length, top, sets }
  })
}

// ---------- Exercise picker ----------

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

function ExercisePicker({ onAdd }: { onAdd: (name: string) => void }) {
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 250)
  const { data, error } = useExerciseSearch(q)
  const typed = text.trim()
  const exact = data?.some((e) => e.name.toLowerCase() === typed.toLowerCase())

  const add = (name: string) => {
    onAdd(name.slice(0, 100))
    setText('')
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Plus className="h-4 w-4" />
          Add exercise
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (typed) add(typed)
          }}
        >
          <Input
            aria-label="Search exercises"
            placeholder="Search or type an exercise"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={100}
            autoComplete="off"
            enterKeyHint="done"
            className="h-12 text-base"
          />
        </form>
        {typed && !exact && (
          <button
            type="button"
            onClick={() => add(typed)}
            className="w-full min-h-11 rounded-md border border-dashed px-3 text-left text-sm font-medium hover:bg-accent"
          >
            Use '{typed}'
          </button>
        )}
        {error && <p className="text-sm text-red-600">Search failed: {getErrorMessage(error)}</p>}
        {data && data.length > 0 && (
          <ul className="divide-y max-h-64 overflow-y-auto">
            {data.map((ex) => (
              <li key={ex.name}>
                <button
                  type="button"
                  onClick={() => add(ex.name)}
                  className="flex w-full min-h-11 items-center justify-between gap-2 py-2 text-left text-sm hover:bg-accent"
                >
                  <span className="min-w-0">
                    <span className="block font-medium truncate">{ex.name}</span>
                    <span className="block text-xs text-muted-foreground capitalize truncate">
                      {ex.muscle_group}
                    </span>
                  </span>
                  <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-xs font-semibold">
                    {ex.tier}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

// ---------- Exercise card ----------

const setInputClass = 'h-12 px-1 text-center text-base'

function ExerciseCard({
  exercise,
  onChange,
  onRemove,
}: {
  exercise: DraftExercise
  onChange: (sets: DraftSet[]) => void
  onRemove: () => void
}) {
  const { data: last } = useLastExercise(exercise.name)
  const sets = exercise.sets

  // First load of history: replace a untouched blank set with last time's sets
  useEffect(() => {
    if (last && last.sets.length > 0 && sets.length === 1 && isBlank(sets[0])) {
      onChange(
        [...last.sets]
          .sort((a, b) => a.set_number - b.set_number)
          .map((s) => ({
            weight: String(s.weight_lbs),
            reps: String(s.reps_completed),
            rir: s.rir != null ? String(s.rir) : '',
          }))
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last])

  const update = (i: number, patch: Partial<DraftSet>) =>
    onChange(sets.map((s, idx) => (idx === i ? { ...s, ...patch } : s)))

  const addSet = () => onChange([...sets, sets.length ? { ...sets[sets.length - 1] } : { ...BLANK_SET }])
  const removeSet = (i: number) => onChange(sets.filter((_, idx) => idx !== i))

  const lastLine = (l: LastExercise) => `Last time (${fmtShortDate(l.date)}): ${l.sets.map(fmtSet).join(', ')}`

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-base">{exercise.name}</CardTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove ${exercise.name}`}
            onClick={onRemove}
            className="-mt-2 -mr-2 h-11 w-11"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
        {last && last.sets.length > 0 && (
          <p className="text-xs text-muted-foreground">{lastLine(last)}</p>
        )}
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="grid grid-cols-[1.5rem_1fr_1fr_1fr_2.75rem] gap-2 text-xs text-muted-foreground text-center">
          <span>#</span>
          <span>lbs</span>
          <span>reps</span>
          <span>RIR</span>
          <span />
        </div>
        {sets.map((s, i) => (
          <div key={i} className="grid grid-cols-[1.5rem_1fr_1fr_1fr_2.75rem] gap-2 items-center">
            <span className="text-sm text-center text-muted-foreground">{i + 1}</span>
            <Input
              aria-label={`${exercise.name} set ${i + 1} weight in pounds`}
              inputMode="decimal"
              placeholder="0"
              value={s.weight}
              onChange={(e) => update(i, { weight: e.target.value })}
              onFocus={(e) => e.target.select()}
              className={setInputClass}
            />
            <Input
              aria-label={`${exercise.name} set ${i + 1} reps`}
              inputMode="numeric"
              placeholder="0"
              value={s.reps}
              onChange={(e) => update(i, { reps: e.target.value })}
              onFocus={(e) => e.target.select()}
              className={setInputClass}
            />
            <Input
              aria-label={`${exercise.name} set ${i + 1} reps in reserve`}
              inputMode="numeric"
              placeholder="-"
              value={s.rir}
              onChange={(e) => update(i, { rir: e.target.value })}
              onFocus={(e) => e.target.select()}
              className={setInputClass}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove set ${i + 1} of ${exercise.name}`}
              onClick={() => removeSet(i)}
              className="h-11 w-11"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="secondary" onClick={addSet} className="w-full h-12">
          <Plus className="h-4 w-4" />
          {sets.length ? 'Add set (copy previous)' : 'Add set'}
        </Button>
      </CardContent>
    </Card>
  )
}

// ---------- Current workout ----------

function validate(draft: Draft): { sets: NewWorkoutSet[]; errors: string[] } {
  const errors: string[] = []
  const sets: NewWorkoutSet[] = []
  for (const ex of draft.exercises) {
    let n = 0
    ex.sets.forEach((s, i) => {
      if (s.reps.trim() === '') return // skip sets without reps
      const label = `${ex.name} set ${i + 1}`
      const weight = s.weight.trim() === '' ? 0 : Number(s.weight)
      const reps = Number(s.reps)
      const rir = s.rir.trim() === '' ? undefined : Number(s.rir)
      if (!Number.isFinite(weight) || weight < 0) errors.push(`${label}: weight must be 0 or more`)
      else if (!Number.isInteger(reps) || reps < 0 || reps > 100)
        errors.push(`${label}: reps must be a whole number from 0 to 100`)
      else if (rir !== undefined && (!Number.isInteger(rir) || rir < 0 || rir > 10))
        errors.push(`${label}: RIR must be a whole number from 0 to 10`)
      else {
        n += 1
        sets.push({
          set_number: n,
          exercise_name: ex.name,
          weight_lbs: weight,
          reps_completed: reps,
          ...(rir !== undefined ? { rir } : {}),
        })
      }
    })
  }
  if (errors.length === 0 && sets.length === 0) errors.push('Enter reps for at least one set')
  return { sets, errors }
}

function CurrentWorkout({
  draft,
  setDraft,
}: {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
}) {
  const today = useToday()
  const logWorkout = useLogWorkout()
  const [errors, setErrors] = useState<string[]>([])
  const [saved, setSaved] = useState(false)

  const setExerciseSets = (id: string, sets: DraftSet[]) => {
    setSaved(false)
    setDraft((d) => ({ ...d, exercises: d.exercises.map((e) => (e.id === id ? { ...e, sets } : e)) }))
  }

  const finish = () => {
    const { sets, errors } = validate(draft)
    setErrors(errors)
    if (errors.length) return
    logWorkout.mutate(
      {
        date: draft.date || today,
        ...(draft.name.trim() ? { workout_name: draft.name.trim() } : {}),
        sets,
      },
      {
        onSuccess: () => {
          clearDraft()
          setDraft({ name: '', date: today, exercises: [] })
          setSaved(true)
        },
      }
    )
  }

  const discard = () => {
    if (!window.confirm('Discard this workout? Everything entered will be lost.')) return
    clearDraft()
    setSaved(false)
    setErrors([])
    setDraft({ name: '', date: today, exercises: [] })
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="grid grid-cols-[1fr_auto] gap-2 p-4">
          <Input
            aria-label="Workout name"
            placeholder="Workout name (e.g. Push day)"
            maxLength={100}
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            className="h-12 text-base"
          />
          <Input
            type="date"
            aria-label="Workout date"
            value={draft.date}
            onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value || today }))}
            className="h-12 w-auto"
          />
        </CardContent>
      </Card>

      {saved && draft.exercises.length === 0 && (
        <p className="text-sm text-green-600" role="status">
          Workout saved!
        </p>
      )}

      {draft.exercises.map((ex) => (
        <ExerciseCard
          key={ex.id}
          exercise={ex}
          onChange={(sets) => setExerciseSets(ex.id, sets)}
          onRemove={() =>
            setDraft((d) => ({ ...d, exercises: d.exercises.filter((e) => e.id !== ex.id) }))
          }
        />
      ))}

      <ExercisePicker
        onAdd={(name) => {
          setSaved(false)
          setDraft((d) => ({
            ...d,
            exercises: [...d.exercises, { id: newId(), name, sets: [{ ...BLANK_SET }] }],
          }))
        }}
      />

      {draft.exercises.length > 0 && (
        <div className="space-y-2">
          {errors.length > 0 && (
            <ul className="text-sm text-red-600 list-disc pl-5" role="alert">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          {logWorkout.error && (
            <p className="text-sm text-red-600" role="alert">
              Saving failed: {getErrorMessage(logWorkout.error)}. Your workout is still here; try
              again.
            </p>
          )}
          <Button
            type="button"
            size="lg"
            className="w-full h-14 text-base"
            disabled={logWorkout.isPending}
            onClick={finish}
          >
            {logWorkout.isPending ? 'Saving...' : 'Finish workout'}
          </Button>
          <Button type="button" variant="ghost" className="w-full h-11" onClick={discard}>
            Discard workout
          </Button>
        </div>
      )}
    </div>
  )
}

// ---------- History ----------

function HistoryCard({
  session,
  onRepeat,
}: {
  session: WorkoutSession
  onRepeat: (s: WorkoutSession) => void
}) {
  const [open, setOpen] = useState(false)
  const del = useDeleteWorkout()
  const groups = summarize(session)

  return (
    <Card>
      <CardContent className="p-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex w-full min-h-14 items-center justify-between gap-2 p-4 text-left"
        >
          <span className="min-w-0">
            <span className="block font-medium truncate">
              {fmtDate(session.date)}
              {session.workout_name ? ` · ${session.workout_name}` : ''}
            </span>
            <span className="block text-xs text-muted-foreground">
              {groups.length} exercise{groups.length === 1 ? '' : 's'} · {session.sets.length} sets
            </span>
          </span>
          {open ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
        </button>
        {open && (
          <div className="space-y-3 border-t p-4">
            <ul className="space-y-2 text-sm">
              {groups.map((g) => (
                <li key={g.name}>
                  <p className="font-medium">
                    {g.name}{' '}
                    <span className="font-normal text-muted-foreground">
                      {g.count} set{g.count === 1 ? '' : 's'} · top {g.top.weight_lbs}×{g.top.reps_completed}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">{g.sets.map(fmtSet).join(', ')}</p>
                </li>
              ))}
            </ul>
            {del.error && (
              <p className="text-sm text-red-600">Delete failed: {getErrorMessage(del.error)}</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="secondary" className="h-11" onClick={() => onRepeat(session)}>
                <Copy className="h-4 w-4" />
                Repeat
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 text-red-600"
                disabled={del.isPending}
                onClick={() => {
                  if (window.confirm('Delete this workout? This cannot be undone.')) del.mutate(session.id)
                }}
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function History({ onRepeat }: { onRepeat: (s: WorkoutSession) => void }) {
  const { data, isLoading, error } = useWorkoutSessions(10)
  return (
    <div className="space-y-3">
      {isLoading && <p className="text-sm text-muted-foreground">Loading...</p>}
      {error && (
        <p className="text-sm text-red-600">Could not load history: {getErrorMessage(error)}</p>
      )}
      {data?.length === 0 && (
        <p className="text-sm text-muted-foreground">No workouts logged yet.</p>
      )}
      {data?.map((s) => (
        <HistoryCard key={s.id} session={s} onRepeat={onRepeat} />
      ))}
    </div>
  )
}

// ---------- Page ----------

export function WorkoutPage() {
  const today = useToday()
  const [tab, setTab] = useState<'workout' | 'history'>('workout')
  const [draft, setDraft] = useState<Draft>(() => loadDraft(today))

  useEffect(() => {
    saveDraft(draft)
  }, [draft])

  const repeat = (session: WorkoutSession) => {
    if (
      draft.exercises.length > 0 &&
      !window.confirm('Replace your current in-progress workout with this one?')
    )
      return
    setDraft({
      name: session.workout_name ?? '',
      date: today,
      exercises: sessionToExercises(session),
    })
    setTab('workout')
  }

  const tabClass = (t: string) =>
    `flex-1 h-11 rounded-md text-sm font-medium ${
      tab === t ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
    }`

  return (
    <div className="space-y-4 pb-24 md:pb-6 max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold flex items-center gap-2">
        <Dumbbell className="h-6 w-6" />
        Workout
      </h1>
      <div className="flex gap-2" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'workout'} className={tabClass('workout')} onClick={() => setTab('workout')}>
          Workout
        </button>
        <button type="button" role="tab" aria-selected={tab === 'history'} className={tabClass('history')} onClick={() => setTab('history')}>
          History
        </button>
      </div>
      {tab === 'workout' ? (
        <CurrentWorkout draft={draft} setDraft={setDraft} />
      ) : (
        <History onRepeat={repeat} />
      )}
    </div>
  )
}
