"""
User Profile API Endpoints.

CRUD operations for user profile management:
- GET /api/profile - Get current user's profile
- POST /api/profile - Create new profile
- PUT /api/profile - Update profile
- DELETE /api/profile - Delete profile
- GET /api/profile/targets - Calculated and effective nutrition targets
- PUT /api/profile/targets - Set manual targets
- DELETE /api/profile/targets - Revert to calculated targets
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from models.database import get_db, UserProfile
from models.schemas import (
    UserProfileCreate,
    UserProfileUpdate,
    UserProfileResponse,
    TokenData,
    MacroTargets,
    TargetsResponse
)
from api.auth import get_current_user
from models.macro_settings import MacroSettings, ensure_table
from services.targets_service import (
    apply_targets,
    get_settings,
    set_custom_targets
)

router = APIRouter()


@router.get("", response_model=UserProfileResponse, tags=["Profile"])
async def get_profile(
    current_user: TokenData = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get current user's profile.

    Returns:
        UserProfileResponse with all profile data

    Raises:
        HTTPException 404: If profile doesn't exist
    """
    profile = db.query(UserProfile).filter(UserProfile.id == current_user.user_id).first()

    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found. Please create a profile first."
        )

    return profile


@router.post("", response_model=UserProfileResponse, tags=["Profile"], status_code=status.HTTP_201_CREATED)
async def create_profile(
    request: UserProfileCreate,
    current_user: TokenData = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Create a new user profile.

    Args:
        request: UserProfileCreate with profile data

    Returns:
        UserProfileResponse with created profile

    Raises:
        HTTPException 400: If profile already exists
    """
    # Check if profile already exists
    existing_profile = db.query(UserProfile).filter(UserProfile.id == current_user.user_id).first()
    if existing_profile:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Profile already exists. Use PUT to update."
        )

    # Create new profile
    settings = get_settings(db, current_user.user_id)
    profile = UserProfile(
        id=current_user.user_id,
        email=current_user.email,
        **request.dict(exclude={"email", "activity_level"})
    )
    if request.activity_level:
        settings.activity_level = request.activity_level

    apply_targets(profile, settings)

    db.add(profile)
    db.commit()
    db.refresh(profile)

    return profile


@router.put("", response_model=UserProfileResponse, tags=["Profile"])
async def update_profile(
    request: UserProfileUpdate,
    current_user: TokenData = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Update user profile.

    Args:
        request: UserProfileUpdate with fields to update (all optional)

    Returns:
        UserProfileResponse with updated profile

    Raises:
        HTTPException 404: If profile doesn't exist
    """
    profile = db.query(UserProfile).filter(UserProfile.id == current_user.user_id).first()

    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found. Please create a profile first."
        )

    # Update profile fields (only those sent)
    update_data = request.dict(exclude_unset=True)
    activity_level = update_data.pop("activity_level", None)
    for field, value in update_data.items():
        setattr(profile, field, value)

    # Recalculate; manual targets, if set, are preserved
    settings = get_settings(db, current_user.user_id)
    if activity_level:
        settings.activity_level = activity_level
    apply_targets(profile, settings)

    db.commit()
    db.refresh(profile)

    return profile


@router.delete("", status_code=status.HTTP_204_NO_CONTENT, tags=["Profile"])
async def delete_profile(
    current_user: TokenData = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Delete user profile.

    Note: This only deletes the profile, not the Supabase Auth account.

    Raises:
        HTTPException 404: If profile doesn't exist
    """
    profile = db.query(UserProfile).filter(UserProfile.id == current_user.user_id).first()

    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found."
        )

    ensure_table(db.get_bind())
    db.query(MacroSettings).filter(MacroSettings.user_id == current_user.user_id).delete()
    db.delete(profile)
    db.commit()

    return None


def _find_profile(db: Session, user_id: str) -> UserProfile:
    profile = db.query(UserProfile).filter(UserProfile.id == user_id).first()
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found. Please create a profile first."
        )
    return profile


def _save_custom_targets(db: Session, user_id: str, targets: dict = None) -> dict:
    """Store (or clear) manual targets and return the targets summary."""
    profile = _find_profile(db, user_id)
    settings = get_settings(db, user_id)
    set_custom_targets(settings, targets)
    summary = apply_targets(profile, settings)
    db.commit()
    return summary


@router.get("/targets", response_model=TargetsResponse, tags=["Profile"])
async def get_targets(
    current_user: TokenData = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Get calculated and effective nutrition targets."""
    profile = _find_profile(db, current_user.user_id)
    summary = apply_targets(profile, get_settings(db, current_user.user_id))
    db.rollback()  # Reads don't modify anything
    return summary


@router.put("/targets", response_model=TargetsResponse, tags=["Profile"])
async def set_targets(
    request: MacroTargets,
    current_user: TokenData = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Manually override nutrition targets."""
    return _save_custom_targets(db, current_user.user_id, request.dict())


@router.delete("/targets", response_model=TargetsResponse, tags=["Profile"])
async def reset_targets(
    current_user: TokenData = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Remove manual targets and go back to calculated ones."""
    return _save_custom_targets(db, current_user.user_id)
