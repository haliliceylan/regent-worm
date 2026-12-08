import './styles.css';
import { escapeHtml } from '../../core/utils.js';
import {
  applyBid,
  applyChallenge,
  chooseBotMove,
  createGameState,
  getMinQtyForFace,
  isValidBid,
  rollInitialSecretDice,
  shakePlayerCup,
  startNextRound,
  totalDiceInPlay
} from './engine.js';

const RULES_HTML = `
  <ul>
    <li><strong>Setup:</strong> Every player starts with <strong>5 dice</strong> hidden under their leather cup.</li>
    <li><strong>Bidding:</strong> On your turn, bid a higher total quantity of a die face across <em>all</em> cups (e.g. "four 5s"), or challenge the previous bid.</li>
    <li><strong>Jokers (1s):</strong> Normally, <strong>1s (★) are wild</strong> and count as any face. To switch from a normal bid to 1s, halve the quantity (rounded up). To switch from 1s back to normal faces, double + 1.</li>
    <li><strong>Calling Liar:</strong> Everyone reveals their dice! If the total matching dice is <strong>less</strong> than the bid, the bidder loses 1 die; otherwise the caller loses 1 die.</li>
    <li><strong>Exact Call (Calza):</strong> If enabled, calling Exact when the count matches <em>exactly</em> awards +1 die (up to 5); otherwise the caller loses 1 die.</li>
    <li><strong>Mean Round (Palifico):</strong> When a player drops to 1 die for the first time (with 3+ players alive), 1s are NOT wild and the opening bid locks the face!</li>
    <li><strong>Winner:</strong> Last player with dice remaining wins!</li>
  </ul>
`;

export default {
  id: 'liars-dice',
  name: "Liar's Dice",
  subtitle: 'Perudo Bluffing Dice Game',
  icon: '🎲',
  description: 'Hide 5 dice under your leather cup, raise the bid, bluff your friends, or call LIAR!',
  minPlayers: 2,
  maxPlayers: 6,
  supportsBots: true,
  supportsLocal: true,
  rulesHtml: RULES_HTML,

  getDefaultOptions() {
    return {
      exactCall: true,
      meanRound: true
    };
  },

  renderOptionsHtml(options, isEditable) {
    const dis = isEditable ? '' : 'disabled';
    return `
      <div class="opt-row">
        <label class="opt-toggle">
          <input type="checkbox" data-ld-opt="exactCall" ${options.exactCall !== false ? 'checked' : ''} ${dis} />
          <span>🎯 Allow Exact / Calza Call (+1 die)</span>
        </label>
        <label class="opt-toggle">
          <input type="checkbox" data-ld-opt="meanRound" ${options.meanRound !== false ? 'checked' : ''} ${dis} />
          <span>⚡ Mean Round (Palifico at 1 die)</span>
        </label>
      </div>
    `;
  },

  bindOptionsEvents(container, options, onChange) {
    container.querySelectorAll('[data-ld-opt]').forEach((inp) => {
      inp.addEventListener('change', () => {
        onChange({
          ...options,
          [inp.dataset.ldOpt]: inp.checked
        });
      });
    });
  },

  mount({ container, ctx }) {
    const {
      mode,
      isHost,
      selfId,
      players,
      options,
      restoredState,
      restoredPrivate,
      net,
      sfx,
      onReturnToRoom
    } = ctx;

    let gameState = restoredState || (isHost ? createGameState(players, mode, options) : null);
    let hostSecretDice = {};
    if (isHost && gameState) {
      if (restoredPrivate && Object.keys(restoredPrivate).length > 0) {
        for (const [cid, payload] of Object.entries(restoredPrivate)) {
          hostSecretDice[cid] = payload?.dice || [];
        }
        // Ensure every player has dice (e.g., host's own dice or bots)
        for (const p of gameState.players) {
          if (!hostSecretDice[p.id]) {
            hostSecretDice[p.id] = rollInitialSecretDice({ players: [p] })[p.id];
          }
        }
      } else {
        hostSecretDice = rollInitialSecretDice(gameState);
      }
    }

    let myPrivateDice = [];
    let selectedFace = 2;
    let selectedQty = 1;
    let passPlayRevealed = false;
    let botTimer = null;
    const shakingPeers = new Set();

    container.innerHTML = `
      <div class="game-liars-dice table-scene">
        <div class="table-frame">
          <div class="table-felt">
            <div id="ldMeanRoundBanner" class="mean-round-banner hidden"></div>
            <div id="ldOpponentsRail" class="opponents-rail"></div>

            <div class="center-arena">
              <div class="arena-meta">
                <span class="felt-label" id="ldRoundLabel">Round 1</span>
                <span class="hud-chip" id="ldTotalDiceChip">🎲 0 dice in play</span>
                <span class="hud-chip joker-on" id="ldJokerChip">★ 1s are Jokers</span>
              </div>

              <div id="ldCurrentBidDisplay" class="current-bid-display"></div>
              <div id="ldStatusBanner" class="status-banner">Make an opening bid!</div>

              <div id="ldBidControls" class="bid-controls hidden">
                <div class="bid-picker-row">
                  <div class="qty-stepper">
                    <button id="ldQtyMinusBtn" class="stepper-btn">−</button>
                    <span id="ldQtyVal" class="qty-val">1</span>
                    <button id="ldQtyPlusBtn" class="stepper-btn">+</button>
                  </div>
                  <div id="ldFacePicker" class="face-picker"></div>
                </div>
                <div class="bid-action-row">
                  <button id="ldPlaceBidBtn" class="btn btn-primary">📣 Place Bid</button>
                  <button id="ldCallLiarBtn" class="btn btn-danger hidden">🚨 Call LIAR!</button>
                  <button id="ldCallExactBtn" class="btn btn-success hidden">🎯 Call EXACT!</button>
                </div>
              </div>

              <div id="ldRevealActions" class="hidden" style="display:flex; gap:10px; flex-wrap:wrap; justify-content:center;">
                <button id="ldNextRoundBtn" class="btn btn-primary">Start Next Round →</button>
              </div>
            </div>

            <div id="ldBottomCupDock" class="bottom-cup-dock">
              <div class="my-cup-left">
                <div id="ldMyLeatherCup" class="my-leather-cup" title="Hold & shake to re-roll at round start">
                  <span style="font-size:1.35rem;">🥃</span>
                  <span id="ldMyCupCount" style="font-size:0.78rem; font-weight:800;">5🎲</span>
                </div>
                <div>
                  <div id="ldMySeatName" style="font-weight:800; font-size:1rem; margin-bottom:4px;">You</div>
                  <div id="ldMyDiceTray" class="my-dice-tray"></div>
                </div>
              </div>
              <div id="ldMyDockRight" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                <button id="ldPeekToggleBtn" class="btn btn-secondary hidden" style="padding:9px 14px; font-size:0.86rem;">👁 Hold to Peek</button>
                <button id="ldShakeDoneBtn" class="icon-btn hidden" style="padding:9px 12px;">🎲 Shake Cup</button>
              </div>
            </div>
          </div>
        </div>

        <div id="ldLogBar" class="log-bar"></div>

        <div id="ldGameOverModal" class="modal-backdrop hidden">
          <div class="modal-card" style="text-align:center;">
            <h2 id="ldWinnerTitle">🏆 Game Over!</h2>
            <p id="ldWinnerSubtitle" style="color:var(--text-muted); font-size:0.95rem;"></p>
            <div class="field-row" style="margin-top:8px;">
              <button id="ldPlayAgainBtn" class="btn btn-primary" style="flex:1;">Play Again</button>
              <button id="ldBackToRoomBtn" class="btn btn-secondary" style="flex:1;">${mode === 'online' ? 'Back to Room' : 'Back to Lobby'}</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const $ = (id) => container.querySelector(`#${id}`);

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

    function isMyTurn() {
      if (!gameState || gameState.status !== 'playing') return false;
      const active = gameState.players[gameState.currentPlayerIdx];
      if (!active || active.isBot) return false;
      if (mode === 'online') return active.id === selfId;
      return true;
    }

    function getVisibleMyDice() {
      if (!gameState) return [];
      const me = gameState.players[getBottomSeatIndex()];
      if (!me) return [];
      if (mode === 'online' && !isHost) return myPrivateDice;
      return hostSecretDice[me.id] || [];
    }

    function broadcastAllPrivateDice() {
      if (!isHost || !gameState) return;
      for (const p of gameState.players) {
        net.sendPrivate(p.id, { dice: hostSecretDice[p.id] || [] });
      }
    }

    function syncBidPickerDefaults() {
      if (!gameState || gameState.phase !== 'bidding') return;
      const pIdx = gameState.currentPlayerIdx;
      const bid = gameState.currentBid;
      const maxDice = totalDiceInPlay(gameState);

      if (!bid) {
        selectedFace = gameState.isMeanRound ? 1 : 2;
        selectedQty = 1;
        return;
      }

      if (gameState.isMeanRound && gameState.lockedFace !== null && gameState.players[pIdx].diceCount > 1) {
        selectedFace = gameState.lockedFace;
      } else {
        selectedFace = bid.face;
      }

      let minQty = getMinQtyForFace(gameState, selectedFace, pIdx);
      if (!Number.isFinite(minQty) || minQty > maxDice) {
        for (let f = 1; f <= 6; f++) {
          const mq = getMinQtyForFace(gameState, f, pIdx);
          if (Number.isFinite(mq) && mq <= maxDice) {
            selectedFace = f;
            minQty = mq;
            break;
          }
        }
      }
      selectedQty = Math.min(maxDice, Math.max(1, minQty));
    }

    function dispatchAction(action) {
      if (!gameState) return;
      if (mode === 'online' && !isHost) {
        net.sendAction(action);
        return;
      }
      executeAuthoritativeAction(action, selfId);
    }

    function executeAuthoritativeAction(action, actorClientId = selfId) {
      if (!gameState) return;
      clearTimeout(botTimer);

      if (action.type === 'roll_cup') {
        const targetId = mode === 'online' ? actorClientId : gameState.players[getBottomSeatIndex()]?.id;
        if (!targetId) return;
        if (!shakePlayerCup(gameState, hostSecretDice, targetId, action.seed)) return;
        net.sendPrivate(targetId, { dice: hostSecretDice[targetId] || [] });
        net.broadcastState(gameState);
        renderGame();
        return;
      }

      if (action.type === 'bid') {
        if (!applyBid(gameState, action.qty, action.face)) return;
        sfx.bid();
        passPlayRevealed = false;
      } else if (action.type === 'liar' || action.type === 'exact') {
        if (!applyChallenge(gameState, hostSecretDice, action.type)) return;
        if (action.type === 'liar') sfx.liar();
        else sfx.exact();
        if (gameState.status === 'gameover') sfx.win();
      } else if (action.type === 'next_round') {
        if (gameState.phase !== 'reveal' || gameState.status !== 'playing') return;
        startNextRound(gameState, hostSecretDice);
        sfx.roll();
        passPlayRevealed = false;
        broadcastAllPrivateDice();
      }

      syncBidPickerDefaults();
      net.broadcastState(gameState);
      renderGame();
      scheduleBotIfNeeded();
    }

    function scheduleBotIfNeeded() {
      clearTimeout(botTimer);
      if (!gameState || gameState.status !== 'playing') return;
      if (mode === 'online' && !isHost) return;
      if (gameState.phase === 'reveal') return;

      const active = gameState.players[gameState.currentPlayerIdx];
      if (!active || !active.isBot) return;

      botTimer = setTimeout(() => {
        if (!gameState || gameState.status !== 'playing' || gameState.phase !== 'bidding') return;
        const move = chooseBotMove(gameState, hostSecretDice[active.id] || []);
        if (move) executeAuthoritativeAction(move, active.id);
      }, 1050);
    }

    function renderDieHtml(face, sizeCls = '', extraCls = '', showJokerStar = false) {
      const pipMap = {
        1: [4],
        2: [0, 8],
        3: [0, 4, 8],
        4: [0, 2, 6, 8],
        5: [0, 2, 4, 6, 8],
        6: [0, 2, 3, 5, 6, 8]
      };
      const cells = Array.from({ length: 9 }, (_, i) => {
        if (!pipMap[face].includes(i)) return '<span></span>';
        const isJokerPip = face === 1 && showJokerStar;
        return `<span class="pip ${isJokerPip ? 'joker-pip' : ''}"></span>`;
      }).join('');
      return `<div class="die ${sizeCls} ${extraCls}"><div class="pips">${cells}</div></div>`;
    }

    function renderBidPicker() {
      const pIdx = gameState.currentPlayerIdx;
      const maxDice = totalDiceInPlay(gameState);
      const minQty = getMinQtyForFace(gameState, selectedFace, pIdx);
      selectedQty = Math.min(maxDice, Math.max(Number.isFinite(minQty) ? minQty : 1, selectedQty));

      $('ldQtyVal').textContent = selectedQty;
      $('ldQtyMinusBtn').disabled = selectedQty <= minQty;
      $('ldQtyPlusBtn').disabled = selectedQty >= maxDice;

      const jokersActive = !gameState.isMeanRound;
      const picker = $('ldFacePicker');
      picker.innerHTML = [1, 2, 3, 4, 5, 6]
        .map((f) => {
          const mq = getMinQtyForFace(gameState, f, pIdx);
          const disabled = !Number.isFinite(mq) || mq > maxDice;
          return `<button class="face-opt ${selectedFace === f ? 'selected' : ''}" data-face="${f}" ${disabled ? 'disabled' : ''}>
            ${renderDieHtml(f, 'small', '', jokersActive)}
          </button>`;
        })
        .join('');

      picker.querySelectorAll('.face-opt').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedFace = Number(btn.dataset.face);
          const mq = getMinQtyForFace(gameState, selectedFace, pIdx);
          if (Number.isFinite(mq)) selectedQty = Math.min(maxDice, mq);
          renderBidPicker();
        });
      });

      const canPlace = isValidBid(gameState, selectedQty, selectedFace, pIdx);
      const placeBtn = $('ldPlaceBidBtn');
      placeBtn.disabled = !canPlace;
      placeBtn.textContent = `📣 Bid ${selectedQty}× [${selectedFace}${jokersActive && selectedFace === 1 ? '★' : ''}]`;

      $('ldCallLiarBtn').classList.toggle('hidden', !gameState.currentBid);
      $('ldCallExactBtn').classList.toggle('hidden', !gameState.currentBid || !gameState.options.exactCall);
    }

    function renderGame() {
      if (!gameState) return;
      const { players: gPlayers, currentPlayerIdx, currentBid, phase, isMeanRound, revealedDice, status } = gameState;
      const bottomIdx = getBottomSeatIndex();
      const canAct = isMyTurn() && phase === 'bidding';
      const jokersActive = !isMeanRound;

      const meanBanner = $('ldMeanRoundBanner');
      if (isMeanRound) {
        meanBanner.textContent = gameState.lockedFace
          ? `⚡ MEAN ROUND (Palifico) — NO JOKERS! Face is locked to [${gameState.lockedFace}]!`
          : `⚡ MEAN ROUND (Palifico) — NO JOKERS! Opening bid locks the face!`;
        meanBanner.classList.remove('hidden');
      } else {
        meanBanner.classList.add('hidden');
      }

      const oppRail = $('ldOpponentsRail');
      const oppIndices = [];
      for (let off = 1; off < gPlayers.length; off++) {
        oppIndices.push((bottomIdx + off) % gPlayers.length);
      }

      oppRail.innerHTML = oppIndices
        .map((idx) => {
          const p = gPlayers[idx];
          const isTurn = idx === currentPlayerIdx && status === 'playing' && phase === 'bidding';
          const isShaking = shakingPeers.has(p.id);
          let cupBody = '';

          if (p.diceCount <= 0 && !(phase === 'reveal' && revealedDice && revealedDice[p.id]?.length)) {
            cupBody = `<span style="font-size:0.78rem; color:var(--text-muted); font-weight:700;">OUT</span>`;
          } else if (phase === 'reveal' && revealedDice && revealedDice[p.id]) {
            const bidFace = currentBid?.face;
            cupBody = `<div class="revealed-row">${revealedDice[p.id]
              .map((d) => {
                const isExact = d === bidFace;
                const isWild = jokersActive && bidFace !== 1 && d === 1;
                const cls = isExact ? 'match' : isWild ? 'wild-match' : 'dim';
                return renderDieHtml(d, 'small', cls, jokersActive);
              })
              .join('')}</div>`;
          } else {
            cupBody = `<div class="opp-cup ${isShaking ? 'shaking-anim' : ''}">${isShaking ? 'SHAKING' : `${p.diceCount} 🎲`}</div>`;
          }

          return `
            <div class="seat-card ${isTurn ? 'active-turn' : ''} ${p.diceCount <= 0 ? 'eliminated' : ''}">
              <div class="seat-header">
                <div class="seat-name">
                  <span style="width:9px;height:9px;border-radius:50%;background:${p.color};flex-shrink:0;"></span>
                  <span>${escapeHtml(p.name)}${p.isBot ? ' 🤖' : ''}</span>
                </div>
                <span class="seat-count-badge">${p.diceCount}🎲</span>
              </div>
              ${cupBody}
            </div>`;
        })
        .join('');

      $('ldRoundLabel').textContent = `Round ${gameState.round}${isMeanRound ? ' • MEAN ROUND' : ''}`;
      $('ldTotalDiceChip').textContent = `🎲 ${totalDiceInPlay(gameState)} dice in play`;
      const jokerChip = $('ldJokerChip');
      jokerChip.textContent = jokersActive ? '★ 1s are Jokers' : '✕ No Jokers (Mean Round)';
      jokerChip.className = `hud-chip ${jokersActive ? 'joker-on' : 'joker-off'}`;

      const bidDisplay = $('ldCurrentBidDisplay');
      if (!currentBid) {
        bidDisplay.innerHTML = `<span style="color:rgba(255,255,255,0.6); font-size:0.95rem; font-weight:700;">No bid yet — ${escapeHtml(gPlayers[currentPlayerIdx].name)} opens!</span>`;
      } else {
        const bidder = gPlayers[currentBid.playerIdx];
        bidDisplay.innerHTML = `
          <span class="bid-qty-huge">${currentBid.qty} ×</span>
          ${renderDieHtml(currentBid.face, 'big', '', jokersActive)}
          <div class="bid-by">
            <div>Current Bid</div>
            <div style="color:#fff; font-weight:800;">by ${escapeHtml(bidder.name)}</div>
          </div>`;
      }

      const statusBanner = $('ldStatusBanner');
      statusBanner.textContent = gameState.lastEvent;
      statusBanner.className = `status-banner ${gameState.lastEventType === 'good' ? 'good' : gameState.lastEventType === 'bad' ? 'bad' : ''}`;

      const bidControls = $('ldBidControls');
      const revealActions = $('ldRevealActions');
      if (canAct) {
        bidControls.classList.remove('hidden');
        revealActions.classList.add('hidden');
        renderBidPicker();
      } else if (phase === 'reveal' && status === 'playing') {
        bidControls.classList.add('hidden');
        revealActions.classList.remove('hidden');
        const nextBtn = $('ldNextRoundBtn');
        const canNext = mode !== 'online' || isHost;
        nextBtn.disabled = !canNext;
        nextBtn.textContent = canNext ? 'Start Next Round →' : 'Waiting for Host…';
      } else {
        bidControls.classList.add('hidden');
        revealActions.classList.add('hidden');
      }

      const me = gPlayers[bottomIdx];
      const dock = $('ldBottomCupDock');
      dock.classList.toggle('active-turn', currentPlayerIdx === bottomIdx && status === 'playing' && phase === 'bidding');
      $('ldMyCupCount').textContent = `${me.diceCount}🎲`;
      $('ldMySeatName').textContent = `${me.name}${mode === 'online' ? ' (You)' : ''}'s Cup`;

      const myDice = phase === 'reveal' && revealedDice && revealedDice[me.id] ? revealedDice[me.id] : getVisibleMyDice();
      const tray = $('ldMyDiceTray');
      const peekBtn = $('ldPeekToggleBtn');
      const shakeBtn = $('ldShakeDoneBtn');

      const hideForPassPlay = mode === 'local' && phase === 'bidding' && !passPlayRevealed;
      peekBtn.classList.toggle('hidden', !(mode === 'local' && phase === 'bidding'));

      const canReshake = phase === 'bidding' && !currentBid && me.diceCount > 0 && !me.isBot;
      shakeBtn.classList.toggle('hidden', !canReshake);

      if (me.diceCount <= 0 && phase !== 'reveal') {
        tray.innerHTML = `<span style="color:var(--text-muted); font-size:0.86rem;">Eliminated — spectating</span>`;
      } else if (hideForPassPlay) {
        tray.innerHTML = `<span style="color:rgba(255,255,255,0.6); font-size:0.86rem;">Hidden under cup — hold "Peek" to view your dice</span>`;
      } else {
        const bidFace = currentBid?.face;
        tray.innerHTML = myDice
          .map((d) => {
            let cls = '';
            if (phase === 'reveal' && bidFace) {
              const isExact = d === bidFace;
              const isWild = jokersActive && bidFace !== 1 && d === 1;
              cls = isExact ? 'match' : isWild ? 'wild-match' : 'dim';
            }
            return renderDieHtml(d, '', cls, jokersActive);
          })
          .join('');
      }

      $('ldLogBar').innerHTML = gameState.log.map((l) => `<div>• ${escapeHtml(l)}</div>`).join('');

      const overModal = $('ldGameOverModal');
      if (status === 'gameover') {
        const winner = gPlayers[gameState.winnerIdx];
        $('ldWinnerTitle').textContent = `🏆 ${winner.name} Wins!`;
        $('ldWinnerSubtitle').textContent = `Last player standing with ${winner.diceCount} ${winner.diceCount === 1 ? 'die' : 'dice'} left after ${gameState.round} rounds.`;
        $('ldPlayAgainBtn').classList.toggle('hidden', mode === 'online' && !isHost);
        overModal.classList.remove('hidden');
      } else {
        overModal.classList.add('hidden');
      }
    }

    // --- Cup Shake ---
    const cupEl = $('ldMyLeatherCup');
    const cupShake = { active: false, pointerId: null, lastX: 0, lastY: 0, hash: 2166136261, lastRattle: 0 };

    function canShakeMyCup() {
      if (!gameState || gameState.phase !== 'bidding' || gameState.currentBid !== null) return false;
      const me = gameState.players[getBottomSeatIndex()];
      return me && me.diceCount > 0 && !me.isBot;
    }

    cupEl.addEventListener('pointerdown', (e) => {
      if (!canShakeMyCup()) return;
      e.preventDefault();
      cupEl.setPointerCapture(e.pointerId);
      cupShake.active = true;
      cupShake.pointerId = e.pointerId;
      cupShake.lastX = e.clientX;
      cupShake.lastY = e.clientY;
      cupShake.hash = (2166136261 ^ Math.round(e.clientX * 13) ^ Math.round(e.clientY * 29) ^ (Date.now() & 0xffff)) >>> 0;
      if (net.isOnline) net.sendEphemeral('shake', { active: true, playerId: selfId });
    });

    cupEl.addEventListener('pointermove', (e) => {
      if (!cupShake.active || e.pointerId !== cupShake.pointerId) return;
      const dx = e.clientX - cupShake.lastX;
      const dy = e.clientY - cupShake.lastY;
      const dist = Math.hypot(dx, dy);
      if (dist > 1.5) {
        cupShake.hash ^= Math.round(dx * 11) ^ Math.round(dy * 17);
        cupShake.hash = Math.imul(cupShake.hash, 16777619) >>> 0;
        const ox = Math.max(-24, Math.min(24, dx * 1.3));
        const oy = Math.max(-18, Math.min(18, dy * 1.3));
        const rot = Math.max(-22, Math.min(22, dx * 0.9));
        cupEl.style.transform = `translate(${ox}px, ${oy}px) rotate(${rot}deg)`;
        const now = performance.now();
        if (dist > 10 && now - cupShake.lastRattle > 70) {
          sfx.rattle();
          cupShake.lastRattle = now;
        }
      }
      cupShake.lastX = e.clientX;
      cupShake.lastY = e.clientY;
    });

    function endCupShake(e) {
      if (!cupShake.active || e.pointerId !== cupShake.pointerId) return;
      cupShake.active = false;
      cupEl.style.transform = '';
      try { cupEl.releasePointerCapture(e.pointerId); } catch (_) {}
      if (net.isOnline) net.sendEphemeral('shake', { active: false, playerId: selfId });
      sfx.roll();
      dispatchAction({ type: 'roll_cup', seed: cupShake.hash >>> 0 });
    }
    cupEl.addEventListener('pointerup', endCupShake);
    cupEl.addEventListener('pointercancel', endCupShake);

    // --- Button Bindings ---
    $('ldQtyMinusBtn').addEventListener('click', () => {
      if (!gameState) return;
      const minQty = getMinQtyForFace(gameState, selectedFace, gameState.currentPlayerIdx);
      if (selectedQty > minQty) {
        selectedQty--;
        renderBidPicker();
      }
    });

    $('ldQtyPlusBtn').addEventListener('click', () => {
      if (!gameState) return;
      const maxDice = totalDiceInPlay(gameState);
      if (selectedQty < maxDice) {
        selectedQty++;
        renderBidPicker();
      }
    });

    $('ldPlaceBidBtn').addEventListener('click', () => {
      dispatchAction({ type: 'bid', qty: selectedQty, face: selectedFace });
    });

    $('ldCallLiarBtn').addEventListener('click', () => {
      dispatchAction({ type: 'liar' });
    });

    $('ldCallExactBtn').addEventListener('click', () => {
      dispatchAction({ type: 'exact' });
    });

    $('ldNextRoundBtn').addEventListener('click', () => {
      dispatchAction({ type: 'next_round' });
    });

    $('ldShakeDoneBtn').addEventListener('click', () => {
      if (!canShakeMyCup()) return;
      sfx.roll();
      dispatchAction({ type: 'roll_cup', seed: Math.floor(Math.random() * 0xffffffff) });
    });

    const peekBtn = $('ldPeekToggleBtn');
    const showPeek = () => { passPlayRevealed = true; renderGame(); };
    const hidePeek = () => { passPlayRevealed = false; renderGame(); };
    peekBtn.addEventListener('pointerdown', showPeek);
    peekBtn.addEventListener('pointerup', hidePeek);
    peekBtn.addEventListener('pointerleave', hidePeek);
    peekBtn.addEventListener('pointercancel', hidePeek);

    $('ldPlayAgainBtn').addEventListener('click', () => {
      if (mode === 'online' && !isHost) return;
      clearTimeout(botTimer);
      gameState = createGameState(
        gameState.players.map((p) => ({ id: p.id, name: p.name, isBot: p.isBot })),
        mode,
        gameState.options
      );
      hostSecretDice = rollInitialSecretDice(gameState);
      passPlayRevealed = false;
      syncBidPickerDefaults();
      broadcastAllPrivateDice();
      net.broadcastState(gameState, { resetVer: true });
      renderGame();
      scheduleBotIfNeeded();
    });

    $('ldBackToRoomBtn').addEventListener('click', () => onReturnToRoom());

    // Initial broadcast & render
    if (isHost && gameState) {
      syncBidPickerDefaults();
      broadcastAllPrivateDice();
      net.broadcastState(gameState, { resetVer: !restoredState });
      renderGame();
      scheduleBotIfNeeded();
    } else if (gameState) {
      syncBidPickerDefaults();
      renderGame();
    }

    return {
      onState(nextState) {
        gameState = nextState;
        syncBidPickerDefaults();
        renderGame();
      },

      onPrivate(payload) {
        myPrivateDice = payload?.dice || [];
        renderGame();
      },

      onAction(action, senderClientId, peerId) {
        if (!isHost || !gameState) return;
        if (action.type === 'roll_cup') {
          executeAuthoritativeAction(action, senderClientId);
          return;
        }
        const active = gameState.players[gameState.currentPlayerIdx];
        if (!active || active.id !== senderClientId) {
          net.sendStateToPeer(peerId);
          return;
        }
        executeAuthoritativeAction(action, senderClientId);
      },

      onEphemeral(type, data) {
        if (type === 'shake' && data?.playerId) {
          if (data.active) {
            shakingPeers.add(data.playerId);
            sfx.rattle();
          } else {
            shakingPeers.delete(data.playerId);
          }
          renderGame();
        }
      },

      destroy() {
        clearTimeout(botTimer);
        shakingPeers.clear();
      }
    };
  }
};
