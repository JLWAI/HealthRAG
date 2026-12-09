"""
Per-user nutrition settings: activity level and manual macro targets.

Kept in its own table so existing ``user_profiles`` tables need no migration.
"""

from sqlalchemy import Column, Integer, String, inspect
from sqlalchemy.exc import SQLAlchemyError

from models.database import Base


class MacroSettings(Base):
    __tablename__ = "macro_settings"

    user_id = Column(String, primary_key=True)
    activity_level = Column(String, nullable=False, default="sedentary")

    # Manual targets: all NULL means "use calculated targets"
    custom_calories = Column(Integer, nullable=True)
    custom_protein_g = Column(Integer, nullable=True)
    custom_carbs_g = Column(Integer, nullable=True)
    custom_fat_g = Column(Integer, nullable=True)


def ensure_table(bind) -> None:
    """Create the table if missing (the API does not run init_db on startup)."""
    try:
        MacroSettings.__table__.create(bind=bind, checkfirst=True)
    except SQLAlchemyError:
        # Another worker may have created it between the check and the create
        if not inspect(bind).has_table(MacroSettings.__tablename__):
            raise
