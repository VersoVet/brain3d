"""Data processing service module for Brain3D.

Provides data transformation and aggregation functions for merging machine states
and extracting brain area information.
"""

from .area_builder import extract_areas
from .merger import (
    detect_incoherences,
    determine_machine_type,
    merge_machines_with_coherence,
    parse_heart_skills,
)

__all__ = [
    "detect_incoherences",
    "determine_machine_type",
    "extract_areas",
    "merge_machines_with_coherence",
    "parse_heart_skills",
]
