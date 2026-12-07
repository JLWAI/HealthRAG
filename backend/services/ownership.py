"""
Maps an authenticated API user to the owner key used by the SQLite loggers.
"""

from typing import Optional

# Identity used when authentication is bypassed for local development
LOCAL_DEV_USER_ID = "dev-user-local-testing"


def storage_owner(user_id: str) -> Optional[str]:
    """
    Return the logger owner key for an API user.

    The local dev user is the same person as the Streamlit user, so it maps to
    None (NULL in SQLite). Everyone else only sees rows carrying their own id.
    """
    if not user_id:
        raise ValueError("user_id is required")
    return None if user_id == LOCAL_DEV_USER_ID else user_id
