# -*- coding: utf-8 -*-
"""Sub-plugin iframe theme hook (clean Blue & White mode: pass HTML through untouched)."""
from __future__ import annotations


def inject_scifi_theme(html: str) -> str:
    """Keep sub-plugin HTML in its native crisp Blue & White light theme."""
    return html
