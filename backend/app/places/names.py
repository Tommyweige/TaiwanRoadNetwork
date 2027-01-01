"""Shared place display-name normalization helpers (zero network dependencies)."""

from __future__ import annotations


def clean_display_name(raw: str) -> str:
    """Trim SEO pipe suffixes from place display names while keeping the branch name."""
    name = raw.strip()
    for sep in ("|", "｜"):
        if sep in name:
            head = name.split(sep, 1)[0].strip(" -–—·")
            if head:
                name = head
    return name
