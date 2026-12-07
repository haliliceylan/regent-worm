# Phone Shake-to-Roll Implementation Plan

**Goal:** Add physical phone shake-to-roll (`DeviceMotionEvent`) to Regenwormen (`index.html`) using the live cup animation, rattle SFX, haptics, entropy seeding, and online P2P shake sync.

**Architecture:** Self-contained motion controller inside `index.html` with a `📱 Shake: OFF/ON` toggle button next to `#handModeBtn`, a gravity-filtered accelerometer detector (`phoneShakeState`), and clean integration with `renderLiveCup`, `sfx.rattle()`, `net.sendShake`, and `dispatchAction({ type: 'roll', throwData })`.

**Tech Stack:** Vanilla HTML/CSS/JS, `DeviceMotionEvent`, Web Audio API, Vibration API.

**Spec:** `docs/superpowers/specs/2026-12-07-phone-shake-roll-design.md`

## Global Constraints
- Single-file web app (`index.html`), no build step or external dependencies.
- iOS 13+ requires HTTPS and direct user gesture (`click`) for `DeviceMotionEvent.requestPermission()`.
- Must only trigger when `isMyTurn()` and `phase === 'ready_to_roll' || (phase === 'decide' && remainingDice > 0)` and pointer `shakeState.active` is false.

## Tasks

### Task 1: Add UI Toggle & Hint
- Modify `index.html`:
  - Add `<button id="phoneShakeBtn" class="icon-btn hidden" title="Toggle physical phone shake-to-roll" style="padding:10px 12px;">📱 Shake: OFF</button>` next to `#handModeBtn` in `.dock-actions`.
  - Show `#phoneShakeBtn` when `typeof window.DeviceMotionEvent !== 'undefined'` and device is touch-capable (`'ontouchstart' in window || navigator.maxTouchPoints > 0`) or supports `DeviceMotionEvent.requestPermission`.
  - Update dice-zone hint in `renderGame()` so when `phoneShakeEnabled && canRollNow`, it clearly mentions shaking the phone to roll.

### Task 2: Implement Accelerometer Shake Engine & Permission Flow
- Modify `index.html`:
  - Add `PHONE_SHAKE_KEY = 'rw_phone_shake_v1'`, `phoneShakeEnabled`, and `phoneShakeState`.
  - High-pass filter fallback when `event.acceleration` lacks linear values (using `accelerationIncludingGravity`, `alpha = 0.8`).
  - Detect shake spikes (`mag >= 9.5 m/s²`), track reversals / accumulated energy (`energy >= 38 && peaks >= 3` or `energy >= 65`), animate `renderLiveCup`, play `sfx.rattle()`, trigger `navigator.vibrate(18)`, mix entropy into `hash`, and throttle `net.sendShake`.
  - When armed and motion settles for `350 ms`, trigger `navigator.vibrate([25, 20, 40])` and dispatch `{ type: 'roll', throwData: { seed, vx, vy, cupX, cupY, cupRot, hand: true } }`.
  - If shaking stops before arming (`650 ms` timeout), cancel cleanly and hide cup overlay.
  - Handle iOS `DeviceMotionEvent.requestPermission()` in `#phoneShakeBtn` click handler (and resume `audioCtx` if suspended); auto-restore ON on non-permission devices (Android) if saved in `localStorage`.
  - Cleanly reset `phoneShakeState` on menu navigation, turn change, toggle OFF, or when pointer `shakeState` starts.

### Task 3: Verify & Ship
- Extract and syntax-check the `<script type="module">` block from `index.html` using `node --check`.
- Run a focused Node verification script simulating `devicemotion` sequences (gentle handling -> no roll; vigorous shake + 350ms settle -> roll dispatched with valid `throwData`; not my turn -> ignored; aborted light bump -> cancels cleanly).
- Commit spec, plan, and `index.html`, then push to `origin/main`.
