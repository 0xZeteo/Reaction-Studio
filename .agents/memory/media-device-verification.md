---
name: Media-device verification
description: Distinguishes simulated browser media checks from physical camera and microphone verification.
---

Chromium fake-media devices are useful for checking permission handling, stream lifecycle, camera switching paths, and recording, but they do not prove behavior with physical camera or microphone hardware.

**Why:** The Replit task environment may run with synthetic media devices and no host camera or audio nodes, so real-device behavior may be unavailable to the agent.

**How to apply:** Use fake media to verify browser-side lifecycle behavior when appropriate, but state the hardware limitation and require a physical-device check before claiming that actual hardware behavior has been confirmed.
