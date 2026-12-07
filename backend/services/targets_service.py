"""
Nutrition targets: calculated from the profile, optionally overridden by the user.

``UserProfile.target_*`` always holds the effective targets.
"""

from typing import Optional

from sqlalchemy.orm import Session

from models.database import UserProfile
from models.macro_settings import MacroSettings, ensure_table
from services.calculations import (
    apply_phase_adjustment,
    calculate_bmr,
    calculate_macros,
    calculate_tdee,
)

TARGET_FIELDS = ("calories", "protein_g", "carbs_g", "fat_g")


def get_settings(db: Session, user_id: str) -> MacroSettings:
    """Return the user's settings, adding a default (uncommitted) row if absent."""
    ensure_table(db.get_bind())
    settings = db.get(MacroSettings, user_id)
    if settings is None:
        settings = MacroSettings(user_id=user_id, activity_level="sedentary")
        db.add(settings)
    return settings


def calculate_targets(profile: UserProfile, activity_level: str) -> Optional[dict]:
    """BMR, TDEE and macro targets, or None if the profile is incomplete."""
    if not all([profile.age, profile.sex, profile.height_inches, profile.current_weight_lbs]):
        return None

    phase = profile.goal_type or "maintain"
    bmr = calculate_bmr(
        profile.current_weight_lbs, profile.height_inches, profile.age, profile.sex
    )
    tdee = calculate_tdee(bmr, activity_level)
    calories = apply_phase_adjustment(tdee, phase)
    if calories <= 0:
        return None
    macros = calculate_macros(profile.current_weight_lbs, calories, phase, profile.sex)

    return {
        "bmr": bmr,
        "tdee": tdee,
        "targets": {
            "calories": int(calories),
            "protein_g": int(macros["protein_g"]),
            # Carbs are the remainder, which can go negative on very low intakes
            "carbs_g": max(int(macros["carbs_g"]), 0),
            "fat_g": int(macros["fat_g"]),
        },
    }


def custom_targets(settings: MacroSettings) -> Optional[dict]:
    if settings.custom_calories is None:
        return None
    return {field: getattr(settings, f"custom_{field}") for field in TARGET_FIELDS}


def set_custom_targets(settings: MacroSettings, targets: Optional[dict]) -> None:
    """Store manual targets, or clear them when ``targets`` is None."""
    for field in TARGET_FIELDS:
        setattr(settings, f"custom_{field}", targets[field] if targets else None)


def apply_targets(profile: UserProfile, settings: MacroSettings) -> dict:
    """Refresh the profile's stored metrics and return the targets summary."""
    calculated = calculate_targets(profile, settings.activity_level)
    custom = custom_targets(settings)
    effective = custom or (calculated["targets"] if calculated else None)

    profile.bmr = calculated["bmr"] if calculated else None
    profile.tdee = calculated["tdee"] if calculated else None
    for field in TARGET_FIELDS:
        setattr(profile, f"target_{field}", effective[field] if effective else None)

    return {
        "activity_level": settings.activity_level,
        "bmr": profile.bmr,
        "tdee": profile.tdee,
        "calculated": calculated["targets"] if calculated else None,
        "effective": effective,
        "is_custom": custom is not None,
    }
