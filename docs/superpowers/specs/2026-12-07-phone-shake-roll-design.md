# Phone Shake-to-Roll Design

## Intent & Why
Allow players on mobile devices to roll dice in Regenwormen (`index.html`) by physically shaking their phone, giving a tactile real-cup dice rolling experience rather than only tapping a button or dragging the on-screen cup handle.

## Goals
- Detect physical phone shaking via the browser `DeviceMotionEvent` accelerometer API.
- Reuse the existing live cup overlay (`renderLiveCup`), rattle sound (`sfx.rattle()`), throw entropy/seed (`throwData`), and online P2P live shake broadcast (`net.sendShake`).
- Provide subtle haptic feedback (`navigator.vibrate`) during shaking and on roll release when supported.
- Handle iOS 13+ `DeviceMotionEvent.requestPermission()` cleanly via a user-initiated toggle button, and gracefully explain HTTPS/permission requirements if unavailable.
- Coexist cleanly with the existing pointer-based `Hand Roll` and `Roll` button without conflicts.

## Non-Goals & Anti-Goals
- **Non-goal:** Using phone shake for non-roll actions (picking dice faces, claiming/stealing tiles).
- **Anti-goal:** Accidental rolls from normal phone handling (picking up or shifting the phone) or triggering when it is not the player's turn / not in a rollable phase.
- **Anti-goal:** Cluttering desktop browsers that lack motion sensors.

## Constraints
- Single-file web app (`index.html`), no build step or external dependencies.
- iOS Safari requires HTTPS and a direct user gesture (`click`) to call `DeviceMotionEvent.requestPermission()`.
- Must respect turn state (`isMyTurn()` and `phase === 'ready_to_roll' || (phase === 'decide' && remainingDice > 0)`), and must not interfere if a pointer hand-shake is currently active.

## Approaches Considered
1. **Live Cup — Shake-to-Rattle, Stop-to-Toss (Selected):** As the user shakes the phone, the on-screen cup animates in real time, plays rattle SFX + short haptics, mixes accelerometer data into the roll seed, and broadcasts live shake frames online. Once enough shake energy/reversals accumulate and the phone settles for ~350 ms, the dice pour out and roll.
   - *Trade-off:* ~350 ms settle pause after stopping, in exchange for authentic cup feel and strong protection against accidental single-bump triggers.
2. **Instant Shake Trigger (Rejected):** Immediately dispatch roll upon crossing an acceleration threshold.
   - *Trade-off:* Zero delay, but higher accidental trigger risk and no tactile cup-rattling experience.

**Why Approach 1:** Best matches the tabletop dice-cup feel already built into the game and directly leverages existing cup animation, audio, and multiplayer shake sync.

## Decisions Made
- **Control UI:** Add a `📱 Shake: OFF / ON` toggle button (`#phoneShakeBtn`) next to `#handModeBtn` in `.dock-actions`, visible on devices supporting `DeviceMotionEvent` (and hidden on non-touch desktop environments without motion support, or when unsupported). Persist preference in `localStorage` where auto-enabling is allowed (Android); on iOS where permission is required per session, start OFF until tapped.
- **Motion Detection (Builder's call on exact tuning):** Use `acceleration` (linear, gravity-removed) when available, falling back to high-pass filtered `accelerationIncludingGravity`. Track shake intensity, direction reversals, and energy; arm after sustained shaking (e.g., multiple peaks/reversals), cancel cleanly if shaking stops before arming (timeout), and toss automatically after ~350 ms of stillness once armed.
- **Hint & Feedback:** When phone shake is ON and it's the player's rollable turn, show a subtle hint in the dice stage (e.g., alongside or inside the cup hint) indicating they can shake their phone to roll.

## Left to the Builder
- Exact acceleration thresholds, high-pass filter alpha, arming criteria, settle timeout, and rate-limiting intervals for rattle SFX / haptics / `net.sendShake`.
- Clean teardown when a turn ends, player navigates to menu, or phone shake is toggled OFF mid-shake.
