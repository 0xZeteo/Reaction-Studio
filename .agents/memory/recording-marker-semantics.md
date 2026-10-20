---
name: Recording marker semantics
description: Reaction Studio behavior for source-video start/end markers and manual recording stop.
---

In Reaction Studio, the start marker sets where source playback begins. The end marker is informational and must not pause the source video or stop the recording. Pausing and resuming the source for commentary must not interrupt the recording; the creator ends it with the Stop recording control.

**Why:** The user may pause repeatedly to speak, so wall-clock recording duration can exceed the selected source-video segment. The user explicitly clarified that the end marker must not stop playback or recording.

**How to apply:** Do not use the end marker to auto-pause, stop, or rewind playback while recording. A natural source-media end must not stop the recorder. Preserve manual Stop as the normal end of a recording.
