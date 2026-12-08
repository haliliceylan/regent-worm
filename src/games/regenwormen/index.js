import './styles.css';
import { escapeHtml } from '../../core/utils.js';
import {
  ALL_EMOTES,
  BOT_TAUNTS,
  QUICK_EMOTES,
  applyBust,
  chooseBotAction,
  createInitialState,
  doClaimGrill,
  doPickFace,
  doRoll,
  doSteal,
  getClaimOptions,
  getRankings,
  getTurnScore,
  hasWorm,
  pickRandom,
  randomFace,
  wormCountForTile,
  wormSvg
} from './engine.js';

const PHONE_SHAKE_KEY = 'rw_phone_shake_v1';

const RULES_HTML = `
  <ul>
    <li><strong>Goal:</strong> Collect the most <strong>worms</strong> on tiles before the grill runs out.</li>
    <li><strong>Rolling:</strong> On your turn, roll all remaining dice (start with 8). Pick <strong>one symbol</strong> (1–5 or Worm) that you haven't kept yet this turn, and keep <strong>all</strong> dice showing it.</li>
    <li><strong>Scoring:</strong> Numbers 1–5 count face value. Each <strong>Worm = 5 points</strong>.</li>
    <li><strong>Claiming a Tile:</strong> You must have kept <strong>at least 1 Worm</strong>. You may stop and either:
      <br>• <strong>Take</strong> the grill tile matching your score (or the highest available lower grill tile), OR
      <br>• <strong>Steal</strong> another player's <strong>top tile</strong> if your score matches it <em>exactly</em>.
    </li>
    <li><strong>Going Bust:</strong> If every rolled die shows a symbol you already kept, or you run out of dice without a valid claim, you bust! You return your top tile to the grill and flip the highest grill tile face-down (unless your returned tile is the highest).</li>
    <li><strong>Game Over:</strong> Ends when no face-up tiles remain on the grill. Most worms wins (tiebreaker: highest-numbered tile).</li>
  </ul>
`;

export default {
  id: 'regenwormen',
  name: 'Regenwormen',
  subtitle: 'Pickomino Tabletop Dice Game',
  icon: '🪱',
  description: 'Roll 8 dice, lock in your worms, grab tiles 21–36, and steal from your friends.',
  minPlayers: 2,
  maxPlayers: 7,
  supportsBots: true,
  supportsLocal: true,
  rulesHtml: RULES_HTML,

  mount({ container, ctx }) {
    const { mode, isHost, selfId, players, restoredState, net, sfx, showToast, onReturnToRoom } = ctx;

    // Local runtime state
    let gameState = restoredState || (isHost ? createInitialState(players, mode) : null);
    let botTimer = null;
    let bustPauseTimer = null;
    let cupPourTimer = null;
    let diceCycleTimers = [];
    let botEmoteTimers = [];
    let quickReplyTimer = null;
    let handRollEnabled = true;
    let phoneShakeEnabled = false;
    let selectedEmoteTargetId = null;
    let openPopoverTargetId = null;
    let lastEmoteSentAt = 0;

    const phoneShakeState = {
      active: false, armed: false, energy: 0, peaks: 0, lastPeakAt: 0, lastTime: 0,
      lastMotionAt: 0, cooldownUntil: 0, gravInit: false, gx: 0, gy: 0, gz: 0,
      prevAx: 0, prevAy: 0, vx: 0, vy: 0, cupX: 0, cupY: 0, cupRot: 0,
      hash: 2166136261, lastRattleAt: 0, lastVibrateAt: 0, lastNetShakeAt: 0, settleTimer: null
    };

    const shakeState = {
      active: false, pointerId: null, lastX: 0, lastY: 0, lastTime: 0,
      vx: 0, vy: 0, cupX: 0, cupY: 0, cupRot: 0, prevDx: 0, prevDy: 0,
      totalDist: 0, reversals: 0, outsideCancel: false, hash: 2166136261,
      lastRattleAt: 0, lastNetShakeAt: 0
    };

    // Mount DOM
    container.innerHTML = `
      <div class="game-regenwormen table-scene">
        <div class="table-frame">
          <div class="table-felt">
            <div id="rwEmoteLayer" class="emote-layer"></div>
            <div id="rwPlayerEmotePopover" class="player-emote-popover hidden"></div>
            <div id="rwQuickReplyPill" class="quick-reply-pill hidden"></div>

            <div id="rwOpponentsRail" class="opponents-rail"></div>

            <div class="table-center">
              <div class="grill-center-wrap">
                <div class="grill-header">
                  <span class="felt-label">Center Grill — Tiles 21 to 36</span>
                  <span class="felt-label" id="rwGrillRemainingLabel">16 left</span>
                </div>
                <div id="rwGrillGrid" class="grill-grid"></div>
              </div>

              <div id="rwDiceTableZone" class="dice-table-zone">
                <div id="rwCupOverlay" class="cup-overlay hidden"></div>
                <div id="rwStatusMsg" class="dice-zone-status">Roll the 8 dice onto the table!</div>
                <div id="rwRolledDiceRow" class="rolled-dice-stage"></div>
              </div>
            </div>

            <div id="rwBottomSeatDock" class="bottom-seat-dock">
              <div id="rwMySeatSummary" class="my-seat-summary"></div>

              <div class="kept-tray">
                <div class="kept-tray-top">
                  <span class="felt-label" id="rwTurnPlayerLabel">Your Turn</span>
                  <span class="hud-chip">Score: <strong id="rwTurnScoreVal">0</strong></span>
                  <span class="hud-chip warn" id="rwWormStatusChip">Need Worm</span>
                  <span class="hud-chip">Dice left: <strong id="rwDiceLeftVal">8</strong></span>
                </div>
                <div id="rwLockedDiceRow" class="kept-dice-row"></div>
              </div>

              <div class="dock-actions">
                <button id="rwHandModeBtn" class="icon-btn" title="Toggle mouse/touch shake-to-roll mode" style="padding:10px 12px;">✋ Hand Roll: ON</button>
                <button id="rwPhoneShakeBtn" class="icon-btn hidden" title="Toggle physical phone shake-to-roll" style="padding:10px 12px;">📱 Shake: OFF</button>
                <button id="rwRollBtn" class="btn btn-primary">🎲 Roll 8 Dice</button>
                <button id="rwClaimBtn" class="btn btn-success hidden">Take Tile</button>
                <button id="rwStealBtn" class="btn btn-danger hidden">Steal Tile</button>
              </div>
            </div>
          </div>
        </div>

        <div class="bottom-utility-row">
          <div id="rwEmoteBar" class="emote-bar">
            <div id="rwEmoteButtons" class="emote-buttons"></div>
            <div id="rwEmoteTargets" class="emote-targets"></div>
          </div>
          <div id="rwLogBar" class="log-bar"></div>
        </div>

        <div id="rwGameOverModal" class="modal-backdrop hidden">
          <div class="modal-card">
            <h2 id="rwWinnerTitle">🏆 Game Over!</h2>
            <div id="rwPodiumList" style="display:flex; flex-direction:column; gap:8px;"></div>
            <div class="field-row" style="margin-top:6px;">
              <button id="rwPlayAgainBtn" class="btn btn-primary" style="flex:1;">Play Again</button>
              <button id="rwBackToRoomBtn" class="btn btn-secondary" style="flex:1;">${mode === 'online' ? 'Back to Room' : 'Back to Lobby'}</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const $ = (id) => container.querySelector(`#${id}`);
    const diceTableZoneEl = $('rwDiceTableZone');

    function isMyTurn() {
      if (!gameState || gameState.status !== 'playing') return false;
      const active = gameState.players[gameState.currentPlayerIdx];
      if (!active || active.isBot) return false;
      if (mode === 'online') return active.id === selfId;
      return true;
    }

    function getBottomSeatIndex() {
      if (!gameState) return 0;
      if (mode === 'online') {
        const idx = gameState.players.findIndex((p) => p.id === selfId);
        return idx !== -1 ? idx : 0;
      }
      if (mode === 'solo') {
        const idx = gameState.players.findIndex((p) => !p.isBot);
        return idx !== -1 ? idx : 0;
      }
      return gameState.currentPlayerIdx;
    }

    function dispatchAction(action) {
      if (!gameState || gameState.status !== 'playing') return;
      if (mode === 'online' && !isHost) {
        if (!isMyTurn()) return;
        net.sendAction(action);
        return;
      }
      executeAuthoritativeAction(action);
    }

    function executeAuthoritativeAction(action) {
      if (!gameState || gameState.status !== 'playing') return;
      clearTimeout(botTimer);

      let result = false;
      let animateRoll = false;
      const actorIdx = gameState.currentPlayerIdx;
      const actor = gameState.players[actorIdx];
      let claimedTile = null;
      let victim = null;

      if (action.type === 'roll') {
        result = doRoll(gameState, action.throwData || null);
        animateRoll = !!result;
        if (result === 'rolled') sfx.roll();
        else if (result === 'bust_roll') {
          sfx.bust();
          net.broadcastState(gameState);
          renderGame(true);
          clearTimeout(bustPauseTimer);
          bustPauseTimer = setTimeout(() => {
            if (!gameState || gameState.turn.phase !== 'bust_pause') return;
            const buster = gameState.players[gameState.currentPlayerIdx];
            applyBust(gameState, 'no new faces rolled');
            net.broadcastState(gameState);
            renderGame(false);
            triggerBotReaction('bust', buster, null);
            scheduleBotIfNeeded();
          }, 1550);
          return;
        }
      } else if (action.type === 'pick') {
        result = doPickFace(gameState, action.face);
        if (result === 'picked') sfx.select();
        else if (result === 'busted') sfx.bust();
      } else if (action.type === 'claim') {
        claimedTile = getClaimOptions(gameState).grillTile;
        result = doClaimGrill(gameState);
        if (result === 'claimed') sfx.take();
      } else if (action.type === 'steal') {
        victim = gameState.players[action.targetPlayerIdx] || null;
        result = doSteal(gameState, action.targetPlayerIdx);
        if (result === 'stolen') sfx.steal();
      }

      if (!result) return;
      if (gameState.status === 'gameover') sfx.win();

      net.broadcastState(gameState);
      renderGame(animateRoll);

      if (result === 'stolen') triggerBotReaction('steal', actor, victim);
      else if (result === 'busted') triggerBotReaction('bust', actor, null);
      else if (result === 'claimed' && claimedTile !== null && wormCountForTile(claimedTile) >= 3) {
        triggerBotReaction('bigClaim', actor, null);
      }

      scheduleBotIfNeeded();
    }

    function scheduleBotIfNeeded() {
      clearTimeout(botTimer);
      if (!gameState || gameState.status !== 'playing') return;
      if (mode === 'online' && !isHost) return;
      const active = gameState.players[gameState.currentPlayerIdx];
      if (!active || !active.isBot) return;
      if (gameState.turn.phase === 'bust_pause') return;

      botTimer = setTimeout(() => {
        if (!gameState || gameState.status !== 'playing') return;
        const move = chooseBotAction(gameState);
        if (move) executeAuthoritativeAction(move);
      }, 950);
    }

    // --- Emotes ---
    function clearBotEmoteTimers() {
      botEmoteTimers.forEach((t) => clearTimeout(t));
      botEmoteTimers = [];
    }

    function closePlayerEmotePopover() {
      openPopoverTargetId = null;
      const pop = $('rwPlayerEmotePopover');
      if (pop) {
        pop.classList.add('hidden');
        pop.innerHTML = '';
      }
    }

    function hideQuickReplyPill() {
      clearTimeout(quickReplyTimer);
      const pill = $('rwQuickReplyPill');
      if (pill) {
        pill.classList.add('hidden');
        pill.innerHTML = '';
      }
    }

    function showQuickReplyPill(senderId, incomingEmoji) {
      if (!gameState) return;
      const sender = gameState.players.find((p) => p.id === senderId);
      if (!sender) return;
      const pill = $('rwQuickReplyPill');
      if (!pill) return;

      const replyEmojis = ['🍅', '😈', '😡', '😂', '🤡'];
      pill.innerHTML = `
        <span class="quick-reply-label">↩️ ${escapeHtml(sender.name)} (${escapeHtml(incomingEmoji)})</span>
        ${replyEmojis.map((em) => `<button class="emote-btn" data-quick-em="${em}">${em}</button>`).join('')}
        <button class="target-pill active" data-quick-open="1">😀+</button>
        <button class="popover-close" data-quick-close="1">✕</button>
      `;
      pill.classList.remove('hidden');

      const resetHide = () => {
        clearTimeout(quickReplyTimer);
        quickReplyTimer = setTimeout(() => hideQuickReplyPill(), 7000);
      };
      resetHide();

      pill.querySelectorAll('[data-quick-em]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          sendMyEmote(btn.dataset.quickEm, senderId);
          resetHide();
        });
      });
      pill.querySelector('[data-quick-open]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        hideQuickReplyPill();
        openPlayerEmotePopover(senderId);
      });
      pill.querySelector('[data-quick-close]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        hideQuickReplyPill();
      });
    }

    function openPlayerEmotePopover(targetId) {
      if (!gameState) return;
      const pop = $('rwPlayerEmotePopover');
      const felt = container.querySelector('.table-felt');
      if (!pop || !felt) return;

      if (openPopoverTargetId === targetId && !pop.classList.contains('hidden')) {
        closePlayerEmotePopover();
        return;
      }

      const isAll = targetId === 'ALL' || !targetId;
      const targetPlayer = isAll ? null : gameState.players.find((p) => p.id === targetId);
      if (!isAll && !targetPlayer) return;

      openPopoverTargetId = isAll ? 'ALL' : targetPlayer.id;
      selectedEmoteTargetId = isAll ? null : targetPlayer.id;
      renderEmoteBar();
      container.querySelectorAll('.seat-card[data-player-id]').forEach((c) => {
        c.classList.toggle('emote-targeted', c.dataset.playerId === selectedEmoteTargetId);
      });

      const title = isAll ? '📢 Emoji to Everyone' : `🎯 ${targetPlayer.name}`;
      pop.innerHTML = `
        <div class="popover-head">
          <span>${escapeHtml(title)}</span>
          <button class="popover-close" id="rwCloseEmotePopBtn">✕</button>
        </div>
        <div class="popover-grid">
          ${ALL_EMOTES.map((em) => `<button class="emote-btn" data-pop-em="${em}">${em}</button>`).join('')}
        </div>
        <div class="popover-custom-row">
          <input id="rwCustomEmojiInput" type="text" maxlength="8" placeholder="Any emoji…" />
          <button id="rwSendCustomEmojiBtn" class="btn btn-primary" style="padding:5px 10px; font-size:0.78rem;">Send</button>
        </div>
      `;
      pop.classList.remove('hidden');

      const feltRect = felt.getBoundingClientRect();
      let anchorX = feltRect.width / 2;
      let anchorY = feltRect.height - 260;
      if (!isAll) {
        const card = container.querySelector(`.seat-card[data-player-id="${CSS.escape(targetPlayer.id)}"]`);
        if (card) {
          const r = card.getBoundingClientRect();
          anchorX = r.left - feltRect.left + r.width / 2;
          anchorY = r.bottom - feltRect.top + 8;
        }
      }
      pop.style.left = `${Math.round(Math.max(158, Math.min(feltRect.width - 158, anchorX)))}px`;
      pop.style.top = `${Math.round(Math.max(12, Math.min(feltRect.height - 230, anchorY)))}px`;
      pop.style.transform = 'translateX(-50%)';

      pop.querySelector('#rwCloseEmotePopBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        closePlayerEmotePopover();
      });
      pop.querySelectorAll('[data-pop-em]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          sendMyEmote(btn.dataset.popEm, isAll ? null : targetPlayer.id);
        });
      });

      const customInput = pop.querySelector('#rwCustomEmojiInput');
      const sendCustom = () => {
        const val = (customInput?.value || '').trim();
        if (val) sendMyEmote(val, isAll ? null : targetPlayer.id);
      };
      pop.querySelector('#rwSendCustomEmojiBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        sendCustom();
      });
      customInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          sendCustom();
        }
      });
    }

    function getSeatAnchor(playerId) {
      const felt = container.querySelector('.table-felt');
      if (!felt) return null;
      const feltRect = felt.getBoundingClientRect();
      const seatCard = container.querySelector(`.seat-card[data-player-id="${CSS.escape(playerId)}"]`);
      if (seatCard) {
        const r = seatCard.getBoundingClientRect();
        return {
          x: r.left - feltRect.left + r.width / 2,
          y: r.top - feltRect.top + r.height / 2,
          bubbleY: Math.min(feltRect.height - 20, r.bottom - feltRect.top + 34)
        };
      }
      const bottomDock = $('rwBottomSeatDock');
      if (bottomDock && bottomDock.dataset.playerId === playerId) {
        const summary = $('rwMySeatSummary') || bottomDock;
        const r = summary.getBoundingClientRect();
        return {
          x: r.left - feltRect.left + r.width / 2,
          y: r.top - feltRect.top + r.height / 2,
          bubbleY: Math.max(46, r.top - feltRect.top - 8)
        };
      }
      return { x: feltRect.width / 2, y: feltRect.height / 2, bubbleY: feltRect.height / 2 };
    }

    function spawnEmoteBubble(anchor, emoji, text = '', isTaunt = false) {
      const layer = $('rwEmoteLayer');
      if (!layer || !anchor) return;
      const feltRect = layer.getBoundingClientRect();
      const clampedX = Math.max(76, Math.min(feltRect.width - 76, anchor.x));
      const bubble = document.createElement('div');
      bubble.className = `emote-bubble ${isTaunt ? 'taunt' : ''}`;
      bubble.style.left = `${Math.round(clampedX)}px`;
      bubble.style.top = `${Math.round(anchor.bubbleY)}px`;
      bubble.innerHTML = `<span class="emote-icon">${escapeHtml(emoji)}</span>${text ? `<span>${escapeHtml(text)}</span>` : ''}`;
      layer.appendChild(bubble);
      setTimeout(() => bubble.remove(), 2650);
    }

    function spawnThrownEmoji(fromAnchor, toAnchor, emoji) {
      const layer = $('rwEmoteLayer');
      if (!layer || !fromAnchor || !toAnchor) return;
      const el = document.createElement('div');
      el.className = 'flying-emote';
      el.textContent = emoji;
      layer.appendChild(el);

      const startX = fromAnchor.x;
      const startY = fromAnchor.y;
      const endX = toAnchor.x;
      const endY = toAnchor.y;
      const midX = (startX + endX) / 2 + (Math.random() - 0.5) * 44;
      const midY = Math.min(startY, endY) - 65;
      const spinDir = endX >= startX ? 1 : -1;
      const duration = 500;
      const startTime = performance.now();

      function step(now) {
        const t = Math.min(1, (now - startTime) / duration);
        const inv = 1 - t;
        const x = inv * inv * startX + 2 * inv * t * midX + t * t * endX;
        const y = inv * inv * startY + 2 * inv * t * midY + t * t * endY;
        const rot = spinDir * t * 380;
        const scale = 0.85 + Math.sin(t * Math.PI) * 0.45;
        el.style.transform = `translate(${x - 16}px, ${y - 16}px) rotate(${rot.toFixed(0)}deg) scale(${scale.toFixed(2)})`;
        if (t < 1) {
          requestAnimationFrame(step);
        } else {
          el.remove();
          const impact = document.createElement('div');
          impact.className = 'emote-impact';
          impact.textContent = emoji;
          impact.style.left = `${Math.round(endX)}px`;
          impact.style.top = `${Math.round(endY)}px`;
          layer.appendChild(impact);
          setTimeout(() => impact.remove(), 920);
        }
      }
      requestAnimationFrame(step);
    }

    function showEmoteAnimation(data) {
      if (!gameState || !data || !data.emoji) return;
      const fromAnchor = getSeatAnchor(data.fromId);
      if (!fromAnchor) return;
      const isTargeted = data.toId && data.toId !== data.fromId;
      if (isTargeted) {
        const toAnchor = getSeatAnchor(data.toId);
        sfx.emote();
        spawnThrownEmoji(fromAnchor, toAnchor, data.emoji);
        if (data.text) spawnEmoteBubble(fromAnchor, data.emoji, data.text, true);
        const me = gameState.players[getBottomSeatIndex()];
        if (me && data.toId === me.id && data.fromId !== me.id) {
          showQuickReplyPill(data.fromId, data.emoji);
        }
      } else {
        sfx.emote();
        spawnEmoteBubble(fromAnchor, data.emoji, data.text || '', !!data.text);
      }
    }

    function emitEmote({ fromId, toId = null, emoji, text = '' }) {
      if (!gameState) return;
      const payload = { fromId, toId, emoji, text };
      showEmoteAnimation(payload);
      if (net.isOnline) net.sendEphemeral('emote', payload);
    }

    function scheduleBotEmote(fromId, toId, taunt, delayMs = 400) {
      const timer = setTimeout(() => {
        if (!gameState) return;
        emitEmote({ fromId, toId, emoji: taunt.emoji, text: taunt.text || '' });
      }, delayMs);
      botEmoteTimers.push(timer);
    }

    function triggerBotReaction(kind, actor, victim) {
      if (!gameState || (mode === 'online' && !isHost)) return;
      if (kind === 'steal') {
        if (actor?.isBot && victim) scheduleBotEmote(actor.id, victim.id, pickRandom(BOT_TAUNTS.steal), 320);
        if (victim?.isBot && actor) scheduleBotEmote(victim.id, actor.id, pickRandom(BOT_TAUNTS.stolenFrom), actor.isBot ? 980 : 450);
      } else if (kind === 'bust' && actor) {
        if (actor.isBot) {
          if (Math.random() < 0.72) scheduleBotEmote(actor.id, null, pickRandom(BOT_TAUNTS.botBust), 320);
        } else {
          const bots = gameState.players.filter((p) => p.isBot);
          if (bots.length > 0 && Math.random() < 0.5) {
            scheduleBotEmote(pickRandom(bots).id, actor.id, pickRandom(BOT_TAUNTS.otherBust), 480);
          }
        }
      } else if (kind === 'bigClaim' && actor?.isBot) {
        if (Math.random() < 0.65) scheduleBotEmote(actor.id, null, pickRandom(BOT_TAUNTS.bigClaim), 360);
      }
    }

    function sendMyEmote(emoji, explicitTargetId = undefined) {
      if (!gameState) return;
      const now = Date.now();
      if (now - lastEmoteSentAt < 110) return;
      lastEmoteSentAt = now;

      const me = gameState.players[getBottomSeatIndex()];
      if (!me) return;

      const targetCandidate = explicitTargetId !== undefined ? explicitTargetId : selectedEmoteTargetId;
      const validTarget = targetCandidate && gameState.players.some((p) => p.id === targetCandidate && p.id !== me.id)
        ? targetCandidate
        : null;

      emitEmote({ fromId: me.id, toId: validTarget, emoji, text: '' });

      if (validTarget && (mode !== 'online' || isHost)) {
        const targetBot = gameState.players.find((p) => p.id === validTarget && p.isBot);
        if (targetBot && Math.random() < 0.45) {
          scheduleBotEmote(targetBot.id, me.id, pickRandom(BOT_TAUNTS.retaliate), 750);
        }
      }
    }

    function renderEmoteBar() {
      const btnsEl = $('rwEmoteButtons');
      const targetsEl = $('rwEmoteTargets');
      if (!btnsEl || !targetsEl || !gameState) return;

      if (!btnsEl.dataset.ready) {
        btnsEl.innerHTML = QUICK_EMOTES.map((em) => `<button class="emote-btn" data-emote="${em}" title="Send ${em}">${em}</button>`).join('') +
          `<button class="emote-btn" id="rwOpenAllEmotesBtn" title="All emojis" style="font-size:0.9rem; font-weight:800;">➕</button>`;
        btnsEl.querySelectorAll('[data-emote]').forEach((btn) => {
          btn.addEventListener('click', () => sendMyEmote(btn.dataset.emote));
        });
        btnsEl.querySelector('#rwOpenAllEmotesBtn')?.addEventListener('click', (e) => {
          e.stopPropagation();
          openPlayerEmotePopover(selectedEmoteTargetId || 'ALL');
        });
        btnsEl.dataset.ready = '1';
      }

      const me = gameState.players[getBottomSeatIndex()];
      const others = gameState.players.filter((p) => p.id !== me?.id);
      if (selectedEmoteTargetId && !others.some((p) => p.id === selectedEmoteTargetId)) {
        selectedEmoteTargetId = null;
      }

      targetsEl.innerHTML = `
        <span class="emote-target-label">To:</span>
        <button class="target-pill ${selectedEmoteTargetId === null ? 'active' : ''}" data-emote-target="">All</button>
        ${others.map((p) => `
          <button class="target-pill ${selectedEmoteTargetId === p.id ? 'active' : ''}" data-emote-target="${escapeHtml(p.id)}">
            ${escapeHtml(p.name)}${p.isBot ? ' 🤖' : ''}
          </button>`).join('')}
      `;

      targetsEl.querySelectorAll('[data-emote-target]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedEmoteTargetId = btn.dataset.emoteTarget || null;
          renderEmoteBar();
          container.querySelectorAll('.seat-card[data-player-id]').forEach((card) => {
            card.classList.toggle('emote-targeted', card.dataset.playerId === selectedEmoteTargetId);
          });
        });
      });
    }

    // --- Rendering ---
    function renderDieInnerHtml(face, isLocked = false) {
      if (face === 'W') {
        return `${wormSvg(isLocked ? 28 : 38, '#dc2626')}<span class="die-worm-val">5</span>`;
      }
      const pipMap = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8] };
      const cells = Array.from({ length: 9 }, (_, i) =>
        pipMap[face].includes(i) ? '<span class="pip"></span>' : '<span></span>'
      ).join('');
      return `<div class="pips">${cells}</div>`;
    }

    function renderDieHtml(face, classes = '', styleAttr = '') {
      const isLocked = classes.includes('locked-die');
      return `<div class="die ${classes}" data-face="${face}" ${styleAttr ? `style="${styleAttr}"` : ''}>${renderDieInnerHtml(face, isLocked)}</div>`;
    }

    function renderTileWorms(count, muted = false, mini = false) {
      const color = muted
        ? 'rgba(255,255,255,0.18)'
        : (count === 4 ? '#dc2626' : count === 3 ? '#ea580c' : count === 2 ? '#d97706' : '#059669');
      const size = mini
        ? (count >= 3 ? 16 : 19)
        : (count === 1 ? 28 : count === 2 ? 24 : count === 3 ? 21 : 19);
      return Array.from({ length: count }, () => wormSvg(size, color)).join('');
    }

    function clearDiceCycleTimers() {
      diceCycleTimers.forEach((t) => clearInterval(t));
      diceCycleTimers = [];
    }

    function hideCupOverlay() {
      clearTimeout(cupPourTimer);
      const overlay = $('rwCupOverlay');
      if (overlay) {
        overlay.classList.add('hidden');
        overlay.innerHTML = '';
      }
    }

    function renderLiveCup(count, caption, x = 0, y = 0, rot = 0, jostle = false) {
      clearTimeout(cupPourTimer);
      const overlay = $('rwCupOverlay');
      if (!overlay) return;
      overlay.classList.remove('hidden');

      let cupWrap = $('rwShakeCup');
      if (!cupWrap || cupWrap.classList.contains('pouring')) {
        const cupDiceHtml = Array.from({ length: count }, () => {
          const f = randomFace();
          return `<div class="cup-die ${f === 'W' ? 'is-worm' : ''}">${f === 'W' ? wormSvg(15, '#dc2626') : f}</div>`;
        }).join('');
        overlay.innerHTML = `
          <div id="rwShakeCup" class="shake-cup-wrap">
            <div class="leather-cup">${cupDiceHtml}</div>
            <div class="shake-cup-caption">${escapeHtml(caption)}</div>
            <div class="shake-cup-sub">Right-click, Esc, or drag outside to cancel</div>
          </div>`;
        cupWrap = $('rwShakeCup');
      }

      const captionEl = cupWrap.querySelector('.shake-cup-caption');
      if (captionEl) captionEl.textContent = caption;
      cupWrap.style.transform = `translate(${x}px, ${y}px) rotate(${rot}deg)`;
      if (jostle) {
        cupWrap.querySelectorAll('.cup-die').forEach((d) => {
          const jx = (Math.random() - 0.5) * 12;
          const jy = (Math.random() - 0.5) * 12;
          const jrot = (Math.random() - 0.5) * 110;
          d.style.transform = `translate(${jx.toFixed(1)}px, ${jy.toFixed(1)}px) rotate(${jrot.toFixed(0)}deg)`;
          const f = randomFace();
          d.classList.toggle('is-worm', f === 'W');
          d.innerHTML = f === 'W' ? wormSvg(15, '#dc2626') : f;
        });
      }
    }

    function playCupPourOut(x, y, rot, fromBottom, count) {
      clearTimeout(cupPourTimer);
      const overlay = $('rwCupOverlay');
      if (!overlay) return;
      overlay.classList.remove('hidden');

      const pourDy = fromBottom ? -30 : 30;
      const pourTilt = fromBottom ? -42 : 42;
      const cupDiceHtml = Array.from({ length: Math.min(count, 4) }, () => {
        const f = randomFace();
        return `<div class="cup-die ${f === 'W' ? 'is-worm' : ''}" style="opacity:0.45;">${f === 'W' ? wormSvg(15, '#dc2626') : f}</div>`;
      }).join('');

      overlay.innerHTML = `
        <div id="rwShakeCup" class="shake-cup-wrap pouring"
             style="--cup-x:${x}px;--cup-y:${y}px;--cup-rot:${rot}deg;--pour-dx:${Math.round(rot * 0.6)}px;--pour-dy:${pourDy}px;--pour-tilt:${pourTilt}deg;">
          <div class="leather-cup">${cupDiceHtml}</div>
        </div>`;

      cupPourTimer = setTimeout(() => hideCupOverlay(), 540);
    }

    function renderGame(animateRoll = false) {
      if (!gameState) return;
      clearDiceCycleTimers();

      const { grill, players: gPlayers, currentPlayerIdx, turn, status } = gameState;
      const activePlayer = gPlayers[currentPlayerIdx];
      const bottomIdx = getBottomSeatIndex();
      const canAct = isMyTurn();
      const { grillTile, stealTargets } = getClaimOptions(gameState);

      // 1. Opponents
      const opponentsRail = $('rwOpponentsRail');
      const opponentIndices = [];
      for (let offset = 1; offset < gPlayers.length; offset++) {
        opponentIndices.push((bottomIdx + offset) % gPlayers.length);
      }

      opponentsRail.innerHTML = opponentIndices
        .map((idx) => {
          const p = gPlayers[idx];
          const worms = p.stack.reduce((s, t) => s + wormCountForTile(t), 0);
          const topTile = p.stack.length ? p.stack[p.stack.length - 1] : null;
          const isTurn = idx === currentPlayerIdx && status === 'playing';
          const isStealable = canAct && turn.phase === 'decide' && stealTargets.some((t) => t.playerIdx === idx);

          const tileHtml = topTile
            ? `
              <div class="p-stack-wrap">
                <div class="tile mini-tile">
                  ${isStealable ? '<span class="tile-badge steal">STEAL</span>' : ''}
                  <div class="tile-num">${topTile}</div>
                  <div class="tile-divider"></div>
                  <div class="tile-worms ${wormCountForTile(topTile) === 4 ? 'worms-4' : ''}">${renderTileWorms(wormCountForTile(topTile), false, true)}</div>
                </div>
                <span class="stack-count">×${p.stack.length}</span>
              </div>`
            : `<div class="empty-stack">No<br>tiles</div>`;

          const isTargeted = selectedEmoteTargetId === p.id;
          return `
            <div class="seat-card ${isTurn ? 'active-turn' : ''} ${isStealable ? 'stealable' : 'can-target'} ${isTargeted ? 'emote-targeted' : ''}" data-player-id="${escapeHtml(p.id)}" ${isStealable ? `data-steal="${idx}"` : ''} title="${isStealable ? 'Click to steal tile' : 'Click to throw emojis at ' + escapeHtml(p.name)}">
              <div class="seat-info">
                <div class="seat-name">
                  <span style="width:10px;height:10px;border-radius:50%;background:${p.color};flex-shrink:0;"></span>
                  <span>${escapeHtml(p.name)}${p.isBot ? ' 🤖' : ''}</span>
                </div>
                <div class="seat-meta">
                  <span><strong>${worms}</strong> 🪱</span>
                  <span>•</span>
                  <span>${p.stack.length} ${p.stack.length === 1 ? 'tile' : 'tiles'}</span>
                </div>
              </div>
              ${tileHtml}
            </div>`;
        })
        .join('');

      opponentsRail.querySelectorAll('.seat-card').forEach((card) => {
        if (card.dataset.steal !== undefined) {
          card.addEventListener('click', () => dispatchAction({ type: 'steal', targetPlayerIdx: Number(card.dataset.steal) }));
        } else {
          card.addEventListener('click', (e) => {
            e.stopPropagation();
            openPlayerEmotePopover(card.dataset.playerId);
          });
        }
      });

      // 2. Grill
      const grillEl = $('rwGrillGrid');
      let remainingGrill = 0;
      let grillHtml = '';
      for (let v = 21; v <= 36; v++) {
        const st = grill[v];
        if (st === 'grill') remainingGrill++;
        const isClaimable = canAct && turn.phase === 'decide' && grillTile === v;
        const cls = st === 'flipped' ? 'flipped' : st === 'taken' ? 'taken' : (isClaimable ? 'claimable' : '');
        const worms = wormCountForTile(v);
        const wormCls = worms === 4 ? 'worms-4' : '';

        if (st === 'taken') {
          grillHtml += `<div class="tile taken"><div class="tile-num" style="opacity:0.4;">${v}</div><div class="tile-divider"></div><div class="tile-worms"></div></div>`;
        } else if (st === 'flipped') {
          grillHtml += `<div class="tile flipped" title="Removed from game"><div class="tile-num">${v}</div><div class="tile-divider"></div><div class="tile-worms ${wormCls}">${renderTileWorms(worms, true)}</div></div>`;
        } else {
          grillHtml += `<div class="tile ${cls}" ${isClaimable ? 'data-claim="grill"' : ''}>${isClaimable ? '<span class="tile-badge">TAKE</span>' : ''}<div class="tile-num">${v}</div><div class="tile-divider"></div><div class="tile-worms ${wormCls}">${renderTileWorms(worms)}</div></div>`;
        }
      }
      grillEl.innerHTML = grillHtml;
      $('rwGrillRemainingLabel').textContent = `${remainingGrill} left`;
      grillEl.querySelectorAll('[data-claim="grill"]').forEach((el) => {
        el.addEventListener('click', () => dispatchAction({ type: 'claim' }));
      });

      // 3. Dice Zone
      const rolledRow = $('rwRolledDiceRow');
      const statusEl = $('rwStatusMsg');
      statusEl.textContent = gameState.lastEvent;
      statusEl.className = `dice-zone-status ${gameState.lastEventType === 'bust' ? 'bust' : gameState.lastEventType === 'good' ? 'good' : ''}`;

      const canRollNow = canAct && (turn.phase === 'ready_to_roll' || (turn.phase === 'decide' && turn.remainingDice > 0));
      if (!canRollNow) {
        diceTableZoneEl.classList.remove('shaking');
        if (phoneShakeState.active) cancelPhoneShake(true);
      }

      if (turn.currentRoll.length === 0) {
        const shakeHandle = (handRollEnabled && canRollNow)
          ? `<div id="rwCupGrabHandle" class="cup-grab-handle" title="Hold & shake back and forth to roll">
              <div class="cup-grab-mini">
                <span style="font-size:1.15rem; line-height:1;">🎲</span>
                <span>×${turn.remainingDice}</span>
              </div>
              <div class="shake-hint-pill">${phoneShakeEnabled ? '📱 Shake phone or hold &amp; shake cup' : '✋ Hold &amp; shake cup • Right-click or drag out to cancel'}</div>
            </div>`
          : '';
        const phoneOnlyHint = (!shakeHandle && phoneShakeEnabled && canRollNow)
          ? `<div class="shake-hint-pill">📱 Shake your phone to roll ${turn.remainingDice} ${turn.remainingDice === 1 ? 'die' : 'dice'}!</div>`
          : '';
        rolledRow.innerHTML = `<div style="display:flex; flex-direction:column; align-items:center; gap:8px;">
          ${shakeHandle || phoneOnlyHint || `<span style="color:rgba(255,255,255,0.58); font-size:0.9rem; font-weight:600;">${
            turn.phase === 'ready_to_roll'
              ? (canAct ? 'Press Roll 8 Dice to toss onto the table' : `Waiting for ${escapeHtml(activePlayer.name)} to roll…`)
              : turn.remainingDice > 0
                ? `Roll ${turn.remainingDice} remaining ${turn.remainingDice === 1 ? 'die' : 'dice'} or claim a tile`
                : 'No dice left — claim a tile!'
          }</span>`}
        </div>`;
      } else {
        const fromBottom = currentPlayerIdx === bottomIdx;
        let oppHorizontalBias = 0;
        if (!fromBottom && opponentIndices.length > 1) {
          const oppPos = opponentIndices.indexOf(currentPlayerIdx);
          const ratio = opponentIndices.length === 1 ? 0 : (oppPos / (opponentIndices.length - 1)) * 2 - 1;
          oppHorizontalBias = Math.round(ratio * 120);
        }
        const handThrow = gameState.lastThrow && gameState.lastThrow.hand ? gameState.lastThrow : null;
        const cupOriginX = handThrow
          ? (fromBottom ? handThrow.cupX : handThrow.cupX + oppHorizontalBias * 0.4)
          : (fromBottom ? 0 : oppHorizontalBias);
        const cupOriginY = handThrow
          ? (fromBottom ? handThrow.cupY : -handThrow.cupY - 38)
          : (fromBottom ? 52 : -52);
        const cupOriginRot = handThrow ? handThrow.cupRot : (fromBottom ? -8 : 8);

        const handVx = handThrow ? Math.max(-160, Math.min(160, handThrow.vx * 90)) : 0;
        const handVy = handThrow ? Math.max(-100, Math.min(100, handThrow.vy * 65)) : 0;

        const sortedRoll = [...turn.currentRoll].sort((a, b) => (a === 'W' ? 6 : a) - (b === 'W' ? 6 : b));
        rolledRow.innerHTML = sortedRoll
          .map((face, i) => {
            const alreadyLocked = turn.lockedFaces.includes(face);
            const cls = alreadyLocked ? 'disabled-face' : (canAct && turn.phase === 'choose_face' ? 'selectable' : '');
            const seed = (gameState.rollSeq * 31 + i * 17) % 100;
            const landRot = (seed % 25) - 12;
            const landX = (((seed * 7) % 13) - 6) + Math.round(handVx * 0.08);
            const landY = (((seed * 11) % 15) - 7) + Math.round(handVy * 0.06);
            const spinBoost = handThrow ? Math.round(Math.hypot(handVx, handVy) * 1.1) : 0;
            const spinStart = (i % 2 === 0 ? 1 : -1) * (240 + (seed % 180) + spinBoost);
            const delay = 55 + i * 38;
            const styleAttr = `--land-rot:${landRot}deg;--land-x:${landX}px;--land-y:${landY}px;--spin-start:${spinStart}deg;--delay:${delay}ms;`;
            return renderDieHtml(face, cls, styleAttr);
          })
          .join('');

        if (animateRoll) {
          playCupPourOut(cupOriginX, cupOriginY, cupOriginRot, fromBottom, sortedRoll.length);
          const zoneRect = diceTableZoneEl.getBoundingClientRect();
          const cupCenterX = zoneRect.left + zoneRect.width / 2 + cupOriginX;
          const cupCenterY = zoneRect.top + zoneRect.height / 2 + cupOriginY;

          rolledRow.querySelectorAll('.die').forEach((dieEl, i) => {
            const dieRect = dieEl.getBoundingClientRect();
            const fromX = Math.round(cupCenterX - (dieRect.left + dieRect.width / 2));
            const fromY = Math.round(cupCenterY - (dieRect.top + dieRect.height / 2));
            dieEl.style.setProperty('--from-x', `${fromX}px`);
            dieEl.style.setProperty('--from-y', `${fromY}px`);
            dieEl.classList.add('throwing');

            const finalFace = dieEl.dataset.face === 'W' ? 'W' : Number(dieEl.dataset.face);
            let ticks = 0;
            const maxTicks = 5 + (i % 3);
            const interval = setInterval(() => {
              ticks++;
              if (ticks >= maxTicks) {
                clearInterval(interval);
                dieEl.innerHTML = renderDieInnerHtml(finalFace, false);
              } else {
                dieEl.innerHTML = renderDieInnerHtml(randomFace(), false);
              }
            }, 68);
            diceCycleTimers.push(interval);
          });
        }

        if (canAct && turn.phase === 'choose_face') {
          rolledRow.querySelectorAll('.die.selectable').forEach((dieEl) => {
            const f = dieEl.dataset.face === 'W' ? 'W' : Number(dieEl.dataset.face);
            dieEl.addEventListener('mouseenter', () => {
              rolledRow.querySelectorAll(`.die[data-face="${dieEl.dataset.face}"]`).forEach((d) => d.classList.add('highlight-group'));
            });
            dieEl.addEventListener('mouseleave', () => {
              rolledRow.querySelectorAll('.die.highlight-group').forEach((d) => d.classList.remove('highlight-group'));
            });
            dieEl.addEventListener('click', () => dispatchAction({ type: 'pick', face: f }));
          });
        }
      }

      // 4. Bottom Dock
      const me = gPlayers[bottomIdx];
      const myWorms = me.stack.reduce((s, t) => s + wormCountForTile(t), 0);
      const myTop = me.stack.length ? me.stack[me.stack.length - 1] : null;
      const bottomDock = $('rwBottomSeatDock');
      bottomDock.dataset.playerId = me.id;
      bottomDock.classList.toggle('active-turn', currentPlayerIdx === bottomIdx && status === 'playing');

      const myTileHtml = myTop
        ? `<div class="p-stack-wrap"><div class="tile mini-tile"><div class="tile-num">${myTop}</div><div class="tile-divider"></div><div class="tile-worms ${wormCountForTile(myTop) === 4 ? 'worms-4' : ''}">${renderTileWorms(wormCountForTile(myTop), false, true)}</div></div><span class="stack-count">×${me.stack.length}</span></div>`
        : `<div class="empty-stack">No<br>tiles</div>`;

      $('rwMySeatSummary').innerHTML = `
        ${myTileHtml}
        <div class="seat-info">
          <div class="seat-name" style="font-size:1rem;">
            <span style="width:11px;height:11px;border-radius:50%;background:${me.color};flex-shrink:0;"></span>
            <span>${escapeHtml(me.name)}${mode === 'online' ? ' (You)' : ''}</span>
          </div>
          <div class="seat-meta">
            <span><strong>${myWorms}</strong> 🪱</span>
            <span>•</span>
            <span>${me.stack.length} ${me.stack.length === 1 ? 'tile' : 'tiles'}</span>
          </div>
        </div>`;

      $('rwTurnPlayerLabel').textContent = `${activePlayer.name}${activePlayer.isBot ? ' 🤖' : ''}'s Turn`;
      $('rwTurnScoreVal').textContent = getTurnScore(turn);
      $('rwDiceLeftVal').textContent = turn.remainingDice;

      const wormChip = $('rwWormStatusChip');
      if (hasWorm(turn)) {
        wormChip.textContent = '✓ Worm Kept';
        wormChip.className = 'hud-chip ok';
      } else {
        wormChip.textContent = 'Need Worm';
        wormChip.className = 'hud-chip warn';
      }

      const lockedRow = $('rwLockedDiceRow');
      lockedRow.innerHTML = turn.lockedDice.length === 0
        ? '<span style="color:rgba(255,255,255,0.45); font-size:0.84rem;">Kept dice appear here</span>'
        : turn.lockedDice.map((f) => renderDieHtml(f, 'locked-die')).join('');

      const rollBtn = $('rwRollBtn');
      const claimBtn = $('rwClaimBtn');
      const stealBtn = $('rwStealBtn');

      const canRoll = canAct && (turn.phase === 'ready_to_roll' || (turn.phase === 'decide' && turn.remainingDice > 0));
      rollBtn.disabled = !canRoll;
      rollBtn.textContent = turn.phase === 'ready_to_roll' ? '🎲 Roll 8 Dice' : `🎲 Roll ${turn.remainingDice} Again`;

      if (canAct && turn.phase === 'decide' && grillTile !== null) {
        claimBtn.classList.remove('hidden');
        claimBtn.textContent = `Take #${grillTile} (${wormCountForTile(grillTile)}🪱)`;
      } else {
        claimBtn.classList.add('hidden');
      }

      if (canAct && turn.phase === 'decide' && stealTargets.length > 0) {
        const target = stealTargets[0];
        stealBtn.classList.remove('hidden');
        stealBtn.textContent = `Steal #${target.tile} from ${gPlayers[target.playerIdx].name}`;
        stealBtn.onclick = () => dispatchAction({ type: 'steal', targetPlayerIdx: target.playerIdx });
      } else {
        stealBtn.classList.add('hidden');
      }

      // 5. Emotes & Log
      renderEmoteBar();
      $('rwLogBar').innerHTML = gameState.log.map((l) => `<div>• ${escapeHtml(l)}</div>`).join('');

      // 6. Game Over Modal
      const overModal = $('rwGameOverModal');
      if (status === 'gameover') {
        const ranked = getRankings(gPlayers);
        $('rwWinnerTitle').textContent = `🏆 ${ranked[0].name} Wins!`;
        $('rwPodiumList').innerHTML = ranked
          .map((p, i) => `
            <div class="podium-row ${i === 0 ? 'winner' : ''}">
              <div><strong>#${i + 1} ${escapeHtml(p.name)}</strong> <span style="color:var(--text-muted); font-size:0.82rem;">(${p.stack.length} tiles${p.highestTile ? `, max #${p.highestTile}` : ''})</span></div>
              <div style="font-weight:900; font-size:1.05rem;">${p.worms} 🪱</div>
            </div>`)
          .join('');
        $('rwPlayAgainBtn').classList.toggle('hidden', mode === 'online' && !isHost);
        overModal.classList.remove('hidden');
      } else {
        overModal.classList.add('hidden');
      }
    }

    // --- Hand Roll (Pointer Shake) ---
    function canShakeNow() {
      if (!handRollEnabled || !gameState || !isMyTurn()) return false;
      const { phase, remainingDice } = gameState.turn;
      return phase === 'ready_to_roll' || (phase === 'decide' && remainingDice > 0);
    }

    function mixEntropy(val) {
      shakeState.hash ^= val | 0;
      shakeState.hash = Math.imul(shakeState.hash, 16777619) >>> 0;
    }

    function isShakeArmed() {
      return (shakeState.totalDist >= 85 && shakeState.reversals >= 1) || shakeState.totalDist >= 165;
    }

    function cancelShake() {
      if (!shakeState.active) return;
      const pid = shakeState.pointerId;
      shakeState.active = false;
      shakeState.outsideCancel = false;
      diceTableZoneEl.classList.remove('shaking');
      try { if (pid !== null) diceTableZoneEl.releasePointerCapture(pid); } catch (_) {}
      hideCupOverlay();
      if (net.isOnline) net.sendEphemeral('shake', { active: false });
      showToast('Roll cancelled');
    }

    function isPointerOutsideZone(e) {
      const r = diceTableZoneEl.getBoundingClientRect();
      const pad = 28;
      return e.clientX < r.left - pad || e.clientX > r.right + pad || e.clientY < r.top - pad || e.clientY > r.bottom + pad;
    }

    const onContextMenu = (e) => {
      if (shakeState.active) {
        e.preventDefault();
        cancelShake();
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (shakeState.active) cancelShake();
        closePlayerEmotePopover();
      }
    };
    const onDocClick = (e) => {
      const pop = $('rwPlayerEmotePopover');
      if (!pop || pop.classList.contains('hidden')) return;
      if (e.target.closest('#rwPlayerEmotePopover') || e.target.closest('.seat-card') || e.target.closest('#rwOpenAllEmotesBtn')) return;
      closePlayerEmotePopover();
    };

    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onDocClick);

    diceTableZoneEl.addEventListener('pointerdown', (e) => {
      if (e.button === 2 && shakeState.active) { e.preventDefault(); cancelShake(); return; }
      if (e.button !== 0 || !canShakeNow()) return;
      if (!e.target.closest('#rwCupGrabHandle')) return;
      if (phoneShakeState.active) cancelPhoneShake(true);
      e.preventDefault();
      diceTableZoneEl.setPointerCapture(e.pointerId);

      Object.assign(shakeState, {
        active: true, pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY,
        lastTime: performance.now(), vx: 0, vy: 0, cupX: 0, cupY: 18, cupRot: 0,
        prevDx: 0, prevDy: 0, totalDist: 0, reversals: 0, outsideCancel: false,
        hash: (2166136261 ^ Math.round(e.clientX * 13) ^ Math.round(e.clientY * 29) ^ (Date.now() & 0xffff)) >>> 0,
        lastRattleAt: 0, lastNetShakeAt: 0
      });

      diceTableZoneEl.classList.add('shaking');
      const count = gameState.turn.remainingDice;
      renderLiveCup(count, 'Shake back & forth to roll…', shakeState.cupX, shakeState.cupY, 0, false);
      if (net.isOnline) net.sendEphemeral('shake', { active: true, x: shakeState.cupX, y: shakeState.cupY, rot: 0, count, rattle: false });
    });

    diceTableZoneEl.addEventListener('pointermove', (e) => {
      if (!shakeState.active || e.pointerId !== shakeState.pointerId) return;
      const now = performance.now();
      const dt = Math.max(4, now - shakeState.lastTime);
      const dx = e.clientX - shakeState.lastX;
      const dy = e.clientY - shakeState.lastY;
      const dist = Math.hypot(dx, dy);
      const outside = isPointerOutsideZone(e);
      shakeState.outsideCancel = outside;

      if (dist > 1.5) {
        mixEntropy(Math.round(dx * 10));
        mixEntropy(Math.round(dy * 10));
        mixEntropy(Math.round(now * 3));
        shakeState.vx = dx / dt;
        shakeState.vy = dy / dt;
        if (!outside) shakeState.totalDist += dist;
        const reversed = (dx * shakeState.prevDx < -4) || (dy * shakeState.prevDy < -4);
        if (reversed && !outside) shakeState.reversals += 1;
        shakeState.prevDx = dx;
        shakeState.prevDy = dy;

        const zoneRect = diceTableZoneEl.getBoundingClientRect();
        shakeState.cupX = Math.round(Math.max(-130, Math.min(130, (e.clientX - (zoneRect.left + zoneRect.width / 2)) * 0.55)));
        shakeState.cupY = Math.round(Math.max(-44, Math.min(54, (e.clientY - (zoneRect.top + zoneRect.height / 2)) * 0.55)));
        shakeState.cupRot = Math.round(Math.max(-26, Math.min(26, dx * 0.9)));

        const shouldJostle = !outside && (reversed || dist > 10);
        const count = gameState.turn.remainingDice;
        const armed = isShakeArmed();
        const cap = outside ? '✕ Release here to cancel' : (armed ? `Release to toss ${count} ${count === 1 ? 'die' : 'dice'}! ✓` : 'Keep shaking back & forth…');
        renderLiveCup(count, cap, shakeState.cupX, shakeState.cupY, shakeState.cupRot, shouldJostle);

        const cupWrap = $('rwShakeCup');
        if (cupWrap) cupWrap.classList.toggle('cancelling', outside);

        if (!outside && (reversed || dist > 18) && now - shakeState.lastRattleAt > 70) {
          sfx.rattle();
          shakeState.lastRattleAt = now;
        }
        if (net.isOnline && now - shakeState.lastNetShakeAt > 55) {
          shakeState.lastNetShakeAt = now;
          net.sendEphemeral('shake', { active: !outside, x: shakeState.cupX, y: shakeState.cupY, rot: shakeState.cupRot, count, rattle: shouldJostle });
        }
      }
      shakeState.lastX = e.clientX;
      shakeState.lastY = e.clientY;
      shakeState.lastTime = now;
    });

    function finishShake(e) {
      if (!shakeState.active || e.pointerId !== shakeState.pointerId) return;
      const outside = shakeState.outsideCancel || isPointerOutsideZone(e);
      shakeState.active = false;
      shakeState.outsideCancel = false;
      diceTableZoneEl.classList.remove('shaking');
      try { diceTableZoneEl.releasePointerCapture(e.pointerId); } catch (_) {}
      if (net.isOnline) net.sendEphemeral('shake', { active: false });

      if (outside || !isShakeArmed()) {
        hideCupOverlay();
        if (outside) showToast('Roll cancelled');
        return;
      }

      mixEntropy(Math.round(e.clientX * 7));
      mixEntropy(Math.round(e.clientY * 11));
      mixEntropy(Math.round(performance.now() * 5));

      dispatchAction({
        type: 'roll',
        throwData: {
          seed: shakeState.hash >>> 0,
          vx: Number(shakeState.vx.toFixed(3)),
          vy: Number(shakeState.vy.toFixed(3)),
          cupX: shakeState.cupX,
          cupY: shakeState.cupY,
          cupRot: shakeState.cupRot,
          hand: true
        }
      });
    }

    diceTableZoneEl.addEventListener('pointerup', finishShake);
    diceTableZoneEl.addEventListener('pointercancel', finishShake);

    // --- Phone Accelerometer Shake ---
    const phoneShakeBtn = $('rwPhoneShakeBtn');
    const supportsDeviceMotion = typeof window.DeviceMotionEvent !== 'undefined';
    const requiresMotionPermission = supportsDeviceMotion && typeof window.DeviceMotionEvent.requestPermission === 'function';
    const isTouchCapableDevice = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0) || requiresMotionPermission;

    function updatePhoneShakeBtnUI() {
      if (!phoneShakeBtn) return;
      phoneShakeBtn.textContent = phoneShakeEnabled ? '📱 Shake: ON' : '📱 Shake: OFF';
      phoneShakeBtn.classList.toggle('active', phoneShakeEnabled);
    }

    function canPhoneShakeNow() {
      if (!phoneShakeEnabled || shakeState.active || !gameState || !isMyTurn()) return false;
      if (gameState.status !== 'playing') return false;
      const { phase, remainingDice } = gameState.turn;
      return phase === 'ready_to_roll' || (phase === 'decide' && remainingDice > 0);
    }

    function mixPhoneEntropy(val) {
      phoneShakeState.hash ^= val | 0;
      phoneShakeState.hash = Math.imul(phoneShakeState.hash, 16777619) >>> 0;
    }

    function isPhoneShakeArmed() {
      return (phoneShakeState.energy >= 2.4 && phoneShakeState.peaks >= 2) || phoneShakeState.energy >= 4.2;
    }

    function cancelPhoneShake(silent = true) {
      clearTimeout(phoneShakeState.settleTimer);
      phoneShakeState.settleTimer = null;
      if (!phoneShakeState.active) return;
      phoneShakeState.active = false;
      phoneShakeState.armed = false;
      phoneShakeState.energy = 0;
      phoneShakeState.peaks = 0;
      diceTableZoneEl.classList.remove('shaking');
      hideCupOverlay();
      if (net.isOnline) net.sendEphemeral('shake', { active: false });
      if (!silent) showToast('Shake cancelled');
    }

    function commitPhoneShakeRoll() {
      clearTimeout(phoneShakeState.settleTimer);
      phoneShakeState.settleTimer = null;
      if (!phoneShakeState.active) return;
      const armed = isPhoneShakeArmed();
      const canRoll = canPhoneShakeNow();
      const seed = phoneShakeState.hash >>> 0;
      const vx = Number(Math.max(-2.2, Math.min(2.2, phoneShakeState.vx)).toFixed(3));
      const vy = Number(Math.max(-2.2, Math.min(2.2, phoneShakeState.vy)).toFixed(3));
      const { cupX, cupY, cupRot } = phoneShakeState;

      phoneShakeState.active = false;
      phoneShakeState.armed = false;
      phoneShakeState.energy = 0;
      phoneShakeState.peaks = 0;
      diceTableZoneEl.classList.remove('shaking');
      if (net.isOnline) net.sendEphemeral('shake', { active: false });

      if (!armed || !canRoll) { hideCupOverlay(); return; }

      phoneShakeState.cooldownUntil = performance.now() + 900;
      try { navigator.vibrate?.([25, 20, 40]); } catch (_) {}
      dispatchAction({ type: 'roll', throwData: { seed, vx, vy, cupX, cupY, cupRot, hand: true } });
    }

    function handleDeviceMotion(e) {
      if (!phoneShakeEnabled) return;
      const now = performance.now();
      if (now < phoneShakeState.cooldownUntil) return;
      if (!canPhoneShakeNow()) { if (phoneShakeState.active) cancelPhoneShake(true); return; }

      const acc = e.acceleration;
      const accG = e.accelerationIncludingGravity;
      let lx = 0, ly = 0, lz = 0;
      if (acc && acc.x !== null && acc.y !== null && acc.z !== null && (Math.abs(acc.x) + Math.abs(acc.y) + Math.abs(acc.z) > 0.01 || !accG)) {
        lx = acc.x; ly = acc.y; lz = acc.z;
      } else if (accG && accG.x !== null && accG.y !== null && accG.z !== null) {
        if (!phoneShakeState.gravInit) {
          phoneShakeState.gx = accG.x; phoneShakeState.gy = accG.y; phoneShakeState.gz = accG.z;
          phoneShakeState.gravInit = true; phoneShakeState.lastTime = now;
          return;
        }
        const alpha = 0.8;
        phoneShakeState.gx = alpha * phoneShakeState.gx + (1 - alpha) * accG.x;
        phoneShakeState.gy = alpha * phoneShakeState.gy + (1 - alpha) * accG.y;
        phoneShakeState.gz = alpha * phoneShakeState.gz + (1 - alpha) * accG.z;
        lx = accG.x - phoneShakeState.gx; ly = accG.y - phoneShakeState.gy; lz = accG.z - phoneShakeState.gz;
      } else return;

      const dt = phoneShakeState.lastTime ? Math.max(5, Math.min(80, now - phoneShakeState.lastTime)) : 16;
      phoneShakeState.lastTime = now;
      const mag = Math.hypot(lx, ly, lz);

      if (!phoneShakeState.active) {
        if (mag < 10.5) return;
        Object.assign(phoneShakeState, {
          active: true, armed: false, energy: 0, peaks: 0, lastPeakAt: 0,
          prevAx: lx, prevAy: ly, vx: 0, vy: 0, cupX: 0, cupY: 12, cupRot: 0,
          hash: (2166136261 ^ Math.round(lx * 37) ^ Math.round(ly * 53) ^ Math.round(lz * 71) ^ (Date.now() & 0xffff)) >>> 0,
          lastRattleAt: 0, lastVibrateAt: 0, lastNetShakeAt: 0
        });
        diceTableZoneEl.classList.add('shaking');
      }

      if (mag >= 6.5) {
        phoneShakeState.lastMotionAt = now;
        phoneShakeState.energy += Math.max(0, mag - 5.0) * (dt / 1000);
        const reversed = (lx * phoneShakeState.prevAx < -12) || (ly * phoneShakeState.prevAy < -12);
        if ((mag >= 10.5 || reversed) && now - phoneShakeState.lastPeakAt > 85) {
          phoneShakeState.peaks += 1;
          phoneShakeState.lastPeakAt = now;
        }
        phoneShakeState.prevAx = lx;
        phoneShakeState.prevAy = ly;
        mixPhoneEntropy(Math.round(lx * 100));
        mixPhoneEntropy(Math.round(ly * 100));
        mixPhoneEntropy(Math.round(lz * 100));

        phoneShakeState.vx = lx * 0.12;
        phoneShakeState.vy = -ly * 0.12;
        phoneShakeState.cupX = Math.round(Math.max(-110, Math.min(110, lx * 5.2)));
        phoneShakeState.cupY = Math.round(Math.max(-38, Math.min(46, -ly * 3.4)));
        phoneShakeState.cupRot = Math.round(Math.max(-28, Math.min(28, lx * 1.9)));

        const armed = isPhoneShakeArmed();
        phoneShakeState.armed = armed;
        const count = gameState.turn.remainingDice;
        renderLiveCup(count, armed ? `Stop shaking to toss ${count}! ✓` : '📱 Keep shaking phone…', phoneShakeState.cupX, phoneShakeState.cupY, phoneShakeState.cupRot, true);

        if (now - phoneShakeState.lastRattleAt > 75) { sfx.rattle(); phoneShakeState.lastRattleAt = now; }
        if (now - phoneShakeState.lastVibrateAt > 95) { try { navigator.vibrate?.(18); } catch (_) {} phoneShakeState.lastVibrateAt = now; }
        if (net.isOnline && now - phoneShakeState.lastNetShakeAt > 60) {
          phoneShakeState.lastNetShakeAt = now;
          net.sendEphemeral('shake', { active: true, x: phoneShakeState.cupX, y: phoneShakeState.cupY, rot: phoneShakeState.cupRot, count, rattle: true });
        }

        clearTimeout(phoneShakeState.settleTimer);
        phoneShakeState.settleTimer = setTimeout(commitPhoneShakeRoll, armed ? 340 : 650);
      }
    }

    function setPhoneShakeEnabled(enabled, persist = true) {
      phoneShakeEnabled = enabled;
      phoneShakeState.gravInit = false;
      phoneShakeState.lastTime = 0;
      if (enabled) window.addEventListener('devicemotion', handleDeviceMotion);
      else {
        window.removeEventListener('devicemotion', handleDeviceMotion);
        cancelPhoneShake(true);
      }
      if (persist && !requiresMotionPermission) {
        try { localStorage.setItem(PHONE_SHAKE_KEY, enabled ? '1' : '0'); } catch (_) {}
      }
      updatePhoneShakeBtnUI();
      if (gameState) renderGame(false);
    }

    if (supportsDeviceMotion && isTouchCapableDevice) {
      phoneShakeBtn.classList.remove('hidden');
      if (!requiresMotionPermission && localStorage.getItem(PHONE_SHAKE_KEY) === '1') {
        setPhoneShakeEnabled(true, false);
      } else {
        updatePhoneShakeBtnUI();
      }
      phoneShakeBtn.addEventListener('click', async () => {
        if (phoneShakeEnabled) { setPhoneShakeEnabled(false); return; }
        if (requiresMotionPermission) {
          try {
            const res = await window.DeviceMotionEvent.requestPermission();
            if (res !== 'granted') { showToast('Motion sensor permission denied'); return; }
          } catch (_) { showToast('Motion sensor unavailable'); return; }
        }
        setPhoneShakeEnabled(true);
        showToast('Shake your phone on your turn to roll!');
      });
    }

    // Button bindings
    $('rwRollBtn').addEventListener('click', () => dispatchAction({ type: 'roll' }));
    $('rwClaimBtn').addEventListener('click', () => dispatchAction({ type: 'claim' }));
    $('rwHandModeBtn').addEventListener('click', () => {
      handRollEnabled = !handRollEnabled;
      $('rwHandModeBtn').textContent = handRollEnabled ? '✋ Hand Roll: ON' : '✋ Hand Roll: OFF';
      if (gameState) renderGame(false);
    });

    $('rwPlayAgainBtn').addEventListener('click', () => {
      if (mode === 'online' && !isHost) return;
      clearTimeout(botTimer);
      clearTimeout(bustPauseTimer);
      clearBotEmoteTimers();
      gameState = createInitialState(
        gameState.players.map((p) => ({ id: p.id, name: p.name, isBot: p.isBot })),
        mode
      );
      net.broadcastState(gameState, { resetVer: true });
      renderGame(false);
      scheduleBotIfNeeded();
    });

    $('rwBackToRoomBtn').addEventListener('click', () => onReturnToRoom());

    // Initial broadcast & render
    if (isHost && gameState) {
      net.broadcastState(gameState, { resetVer: !restoredState });
      renderGame(false);
      scheduleBotIfNeeded();
    } else if (gameState) {
      renderGame(false);
    }

    return {
      onState(nextState) {
        const prevSeq = gameState ? gameState.rollSeq : -1;
        gameState = nextState;
        renderGame(nextState.rollSeq !== prevSeq);
      },

      onAction(action, senderClientId, peerId) {
        if (!isHost || !gameState) return;
        const activePlayer = gameState.players[gameState.currentPlayerIdx];
        if (!activePlayer || activePlayer.id !== senderClientId) {
          net.sendStateToPeer(peerId);
          return;
        }
        executeAuthoritativeAction(action);
      },

      onEphemeral(type, data) {
        if (!gameState) return;
        if (type === 'shake') {
          if (gameState.status !== 'playing') return;
          const activePlayer = gameState.players[gameState.currentPlayerIdx];
          if (!activePlayer) return;
          if (!data?.active) { hideCupOverlay(); return; }
          const bottomIdx = getBottomSeatIndex();
          const fromBottom = gameState.currentPlayerIdx === bottomIdx;
          const x = data.x || 0;
          const y = fromBottom ? (data.y || 0) : -(data.y || 0) - 24;
          renderLiveCup(data.count || gameState.turn.remainingDice, `${activePlayer.name} is shaking…`, x, y, data.rot || 0, !!data.rattle);
        } else if (type === 'emote') {
          if (!data?.emoji) return;
          showEmoteAnimation(data);
          if (isHost && data.toId && data.fromId !== data.toId) {
            const targetBot = gameState.players.find((p) => p.id === data.toId && p.isBot);
            if (targetBot && Math.random() < 0.65) {
              scheduleBotEmote(targetBot.id, data.fromId, pickRandom(BOT_TAUNTS.retaliate), 750);
            }
          }
        }
      },

      destroy() {
        clearTimeout(botTimer);
        clearTimeout(bustPauseTimer);
        clearTimeout(cupPourTimer);
        clearTimeout(quickReplyTimer);
        clearTimeout(phoneShakeState.settleTimer);
        clearDiceCycleTimers();
        clearBotEmoteTimers();
        window.removeEventListener('contextmenu', onContextMenu);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('devicemotion', handleDeviceMotion);
        document.removeEventListener('click', onDocClick);
      }
    };
  }
};
