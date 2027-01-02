"""Cooking streak as it should be shown right now.

The stored `cooking_streak` is only recalculated on check-in, so after missed
days it still holds the old number. A streak is alive only if the last
check-in was today or yesterday (yesterday: the user can still check in today
and keep it going); otherwise it has been broken and is shown as 0.
"""

from datetime import date, timedelta
from typing import Optional


def current_streak(stored: Optional[int], last_checkin: Optional[date]) -> int:
    if not stored or not last_checkin:
        return 0
    if last_checkin >= date.today() - timedelta(days=1):
        return stored
    return 0
