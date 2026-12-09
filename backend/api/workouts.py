"""
Workout API Endpoints.

CRUD operations for workout tracking:
- POST /api/workouts/sessions - Create workout session
- POST /api/workouts/sets - Log individual set
- GET /api/workouts/sessions - Get workout sessions
- GET /api/workouts/sessions/{id} - Get specific session
- DELETE /api/workouts/sessions/{id} - Delete session
"""

import sys
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, status, Query
from typing import List, Optional
from datetime import date

# src/ holds exercise_database (same layout in the repo and in the container)
sys.path.insert(0, str(Path(__file__).parent.parent.parent / "src"))

from models.schemas import (
    WorkoutSessionCreate,
    WorkoutSessionResponse,
    WorkoutSetResponse,
    ExerciseInfo,
    LastExerciseSession,
    TokenData
)
from exercise_database import ALL_EXERCISES
from api.auth import get_current_user
from services.workout_service import get_workout_service, WorkoutService

router = APIRouter()


_TIER_ORDER = {"S+": 0, "S": 1, "A": 2, "B": 3, "C": 4}


def _exercise_info(ex) -> dict:
    return {
        "name": ex.display_name,
        "tier": ex.tier.value,
        "muscle_group": ex.primary_muscles[0].value if ex.primary_muscles else "",
        "equipment": ", ".join(ex.equipment_required),
    }


@router.get("/exercises", response_model=List[ExerciseInfo], tags=["Workouts"])
async def search_exercises(
    q: str = Query("", description="Case-insensitive name substring"),
    limit: int = Query(20, ge=1, le=50),
    current_user: TokenData = Depends(get_current_user),
):
    """Search the exercise catalog: name-prefix, then word-prefix, then substring matches; ties by tier."""
    needle = q.strip().lower()
    matches = []
    for ex in ALL_EXERCISES:
        name = ex.display_name.lower()
        if needle and needle not in name:
            continue
        # Name prefix first, then earlier word-prefix matches ("bench" -> "Barbell Bench Press"
        # before "... (Machine or Incline Bench)"), then plain substring matches
        rank = 99
        if needle:
            words = name.replace("(", " ").replace(")", " ").split()
            hits = [i for i, w in enumerate(words) if w.startswith(needle)]
            rank = 0 if name.startswith(needle) else (1 + hits[0] if hits else 99)
        matches.append((rank,
                        _TIER_ORDER.get(ex.tier.value, 9), name, ex))
    matches.sort(key=lambda m: m[:3])
    return [_exercise_info(m[3]) for m in matches[:limit]]


@router.get("/exercises/last", response_model=LastExerciseSession, tags=["Workouts"])
async def get_last_exercise_session(
    name: str = Query(..., min_length=1, description="Exact exercise name"),
    current_user: TokenData = Depends(get_current_user),
    workout_service: WorkoutService = Depends(get_workout_service),
):
    """Sets from the user's most recent session containing this exercise."""
    result = workout_service.get_last_exercise_session(current_user.user_id, name)
    if not result:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No history for this exercise")
    return result


def _per_exercise_numbers(sets) -> List[int]:
    counts: dict = {}
    nums = []
    for s in sets:
        key = s.exercise_name.lower()
        counts[key] = counts.get(key, 0) + 1
        nums.append(counts[key])
    return nums


@router.post("/sessions", response_model=WorkoutSessionResponse, status_code=status.HTTP_201_CREATED, tags=["Workouts"])
async def create_workout_session(
    request: WorkoutSessionCreate,
    current_user: TokenData = Depends(get_current_user),
    workout_service: WorkoutService = Depends(get_workout_service)
):
    """
    Create a new workout session with sets.

    Args:
        request: WorkoutSessionCreate with date, workout_name, sets

    Returns:
        WorkoutSessionResponse with workout_id and all sets

    Example:
        ```json
        {
          "date": "2025-01-05",
          "workout_name": "Upper A",
          "sets": [
            {
              "set_number": 1,
              "exercise_name": "Bench Press",
              "weight_lbs": 185,
              "reps_completed": 8,
              "rir": 2,
              "notes": "Felt strong"
            }
          ]
        }
        ```
    """
    try:
        # Create workout session
        workout_id = workout_service.create_workout_session(
            user_id=current_user.user_id,
            date=request.date,
            workout_name=request.workout_name or "Workout",
            sets=[s.dict() for s in request.sets],
            notes=request.notes
        )

        # Retrieve created workout
        workout = workout_service.get_workout_session(workout_id, current_user.user_id)

        if not workout:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Workout created but failed to retrieve"
            )

        # Convert to response format
        nums = _per_exercise_numbers(workout.sets)
        sets = [
            WorkoutSetResponse(
                id=i,
                session_id=workout_id,
                set_number=nums[i],
                exercise_name=s.exercise_name,
                weight_lbs=s.weight_lbs,
                reps_completed=s.reps,
                rir=s.rir,
                notes=s.notes,
                timestamp=date.today().isoformat()
            )
            for i, s in enumerate(workout.sets)
        ]

        return WorkoutSessionResponse(
            id=workout_id,
            user_id=current_user.user_id,
            date=workout.date,
            workout_name=workout.workout_name,
            notes=workout.notes,
            created_at=date.today().isoformat(),
            sets=sets
        )

    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create workout: {str(e)}"
        )


@router.get("/sessions", response_model=List[WorkoutSessionResponse], tags=["Workouts"])
async def get_workout_sessions(
    start_date: Optional[str] = Query(None, description="Start date (YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="End date (YYYY-MM-DD)"),
    limit: int = Query(10, ge=1, le=100, description="Max results"),
    current_user: TokenData = Depends(get_current_user),
    workout_service: WorkoutService = Depends(get_workout_service)
):
    """
    Get workout sessions for current user.

    Query Parameters:
        - start_date: Filter by start date (YYYY-MM-DD)
        - end_date: Filter by end date (YYYY-MM-DD)
        - limit: Max results to return (1-100)

    Returns:
        List of WorkoutSessionResponse objects
    """
    try:
        if start_date:
            # Date range query
            workouts = workout_service.get_workouts_by_date_range(
                user_id=current_user.user_id,
                start_date=start_date,
                end_date=end_date
            )
        else:
            # Recent workouts
            workouts = workout_service.get_recent_workouts(
                user_id=current_user.user_id,
                limit=limit
            )

        # Convert to response format
        responses = []
        for workout in workouts:
            nums = _per_exercise_numbers(workout.sets)
            sets = [
                WorkoutSetResponse(
                    id=i,
                    session_id=workout.workout_id or 0,
                    set_number=nums[i],
                    exercise_name=s.exercise_name,
                    weight_lbs=s.weight_lbs,
                    reps_completed=s.reps,
                    rir=s.rir,
                    notes=s.notes,
                    timestamp=workout.date
                )
                for i, s in enumerate(workout.sets)
            ]

            responses.append(WorkoutSessionResponse(
                id=workout.workout_id or 0,
                user_id=current_user.user_id,
                date=workout.date,
                workout_name=workout.workout_name,
                notes=workout.notes,
                created_at=workout.date,
                sets=sets
            ))

        return responses

    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to retrieve workouts: {str(e)}"
        )


@router.get("/sessions/{workout_id}", response_model=WorkoutSessionResponse, tags=["Workouts"])
async def get_workout_session(
    workout_id: int,
    current_user: TokenData = Depends(get_current_user),
    workout_service: WorkoutService = Depends(get_workout_service)
):
    """
    Get a specific workout session by ID.

    Args:
        workout_id: Workout database ID

    Returns:
        WorkoutSessionResponse with all sets

    Raises:
        HTTPException 404: If workout not found
    """
    workout = workout_service.get_workout_session(workout_id, current_user.user_id)

    if not workout:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Workout {workout_id} not found"
        )

    # Convert to response format
    nums = _per_exercise_numbers(workout.sets)
    sets = [
        WorkoutSetResponse(
            id=i,
            session_id=workout_id,
            set_number=nums[i],
            exercise_name=s.exercise_name,
            weight_lbs=s.weight_lbs,
            reps_completed=s.reps,
            rir=s.rir,
            notes=s.notes,
            timestamp=workout.date
        )
        for i, s in enumerate(workout.sets)
    ]

    return WorkoutSessionResponse(
        id=workout_id,
        user_id=current_user.user_id,
        date=workout.date,
        workout_name=workout.workout_name,
        notes=workout.notes,
        created_at=workout.date,
        sets=sets
    )


@router.delete("/sessions/{workout_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Workouts"])
async def delete_workout_session(
    workout_id: int,
    current_user: TokenData = Depends(get_current_user),
    workout_service: WorkoutService = Depends(get_workout_service)
):
    """
    Delete a workout session.

    Args:
        workout_id: Workout database ID

    Raises:
        HTTPException 404: If workout not found
    """
    deleted = workout_service.delete_workout_session(workout_id, current_user.user_id)

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Workout {workout_id} not found or already deleted"
        )

    return None
