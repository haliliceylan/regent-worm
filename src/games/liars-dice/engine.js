import { PLAYER_COLORS, mulberry32 } from '../../core/utils.js';

export function rollDiceArray(count, rng = Math.random) {
  const arr = [];
  for (let i = 0; i < count; i++) arr.push(1 + Math.floor(rng() * 6));
  return arr.sort((a, b) => a - b);
}

export function createGameState(players, mode, options = {}) {
  return {
    mode,
    options: {
      exactCall: options.exactCall !== false,
      meanRound: options.meanRound !== false
    },
    status: 'playing',
    phase: 'bidding',
    round: 1,
    isMeanRound: false,
    lockedFace: null,
    players: players.map((p, i) => ({
      id: p.id,
      name: p.name,
      isBot: !!p.isBot,
      color: PLAYER_COLORS[i % PLAYER_COLORS.length],
      diceCount: 5,
      usedPalifico: false,
      hasShakenThisRound: false
    })),
    currentPlayerIdx: 0,
    currentBid: null,
    revealedDice: null,
    revealSummary: null,
    winnerIdx: null,
    lastEvent: 'Round 1 started! Make an opening bid.',
    lastEventType: 'info',
    log: ['Round 1 started!']
  };
}

export function rollInitialSecretDice(state) {
  const secretDice = {};
  for (const p of state.players) {
    secretDice[p.id] = p.diceCount > 0 ? rollDiceArray(p.diceCount) : [];
  }
  return secretDice;
}

export function totalDiceInPlay(state) {
  return state.players.reduce((s, p) => s + p.diceCount, 0);
}

export function nextAliveIdx(state, fromIdx) {
  const n = state.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (fromIdx + step) % n;
    if (state.players[idx].diceCount > 0) return idx;
  }
  return fromIdx;
}

export function getMinQtyForFace(state, face, playerIdx) {
  const bid = state.currentBid;
  const player = state.players[playerIdx];
  if (!bid) return 1;

  if (state.isMeanRound) {
    if (state.lockedFace !== null && face !== state.lockedFace && player.diceCount > 1) {
      return Infinity;
    }
    if (face > bid.face) return bid.qty;
    return bid.qty + 1;
  }

  if (bid.face !== 1 && face === 1) return Math.ceil(bid.qty / 2);
  if (bid.face === 1 && face !== 1) return bid.qty * 2 + 1;
  if (face > bid.face) return bid.qty;
  return bid.qty + 1;
}

export function isValidBid(state, qty, face, playerIdx) {
  if (face < 1 || face > 6) return false;
  const maxDice = totalDiceInPlay(state);
  if (qty < 1 || qty > maxDice) return false;
  return qty >= getMinQtyForFace(state, face, playerIdx);
}

export function countMatchingDice(state, secretDice, face) {
  let exactFace = 0;
  let wildOnes = 0;
  const jokersActive = !state.isMeanRound && face !== 1;
  for (const p of state.players) {
    if (p.diceCount <= 0) continue;
    const arr = secretDice[p.id] || [];
    for (const d of arr) {
      if (d === face) exactFace++;
      else if (jokersActive && d === 1) wildOnes++;
    }
  }
  return { total: exactFace + wildOnes, wildOnes };
}

export function applyBid(state, qty, face) {
  if (state.status !== 'playing' || state.phase !== 'bidding') return false;
  const pIdx = state.currentPlayerIdx;
  if (!isValidBid(state, qty, face, pIdx)) return false;

  if (state.isMeanRound && state.lockedFace === null) {
    state.lockedFace = face;
  }
  state.currentBid = { qty, face, playerIdx: pIdx };
  const p = state.players[pIdx];
  const msg = `${p.name} bid ${qty}× [${face}${!state.isMeanRound && face === 1 ? '★' : ''}]`;
  state.lastEvent = msg;
  state.lastEventType = 'info';
  state.log.unshift(msg);
  if (state.log.length > 25) state.log.pop();
  state.currentPlayerIdx = nextAliveIdx(state, pIdx);
  return true;
}

export function applyChallenge(state, secretDice, type) {
  if (state.status !== 'playing' || state.phase !== 'bidding' || !state.currentBid) return false;
  if (type === 'exact' && !state.options.exactCall) return false;

  const callerIdx = state.currentPlayerIdx;
  const bidderIdx = state.currentBid.playerIdx;
  const { qty, face } = state.currentBid;
  const { total, wildOnes } = countMatchingDice(state, secretDice, face);

  let loserIdx = null;
  let gainedIdx = null;
  let text = '';
  const wildNote = wildOnes > 0 ? ` (incl. ${wildOnes} Joker${wildOnes > 1 ? 's' : ''})` : '';

  if (type === 'liar') {
    if (total >= qty) {
      loserIdx = callerIdx;
      text = `${state.players[callerIdx].name} called LIAR! Found ${total}× [${face}]${wildNote} (bid ${qty}) → ${state.players[callerIdx].name} loses 1 die!`;
    } else {
      loserIdx = bidderIdx;
      text = `${state.players[callerIdx].name} called LIAR! Only ${total}× [${face}]${wildNote} (bid ${qty}) → ${state.players[bidderIdx].name} loses 1 die!`;
    }
  } else {
    if (total === qty) {
      gainedIdx = callerIdx;
      const canGain = state.players[callerIdx].diceCount < 5;
      text = `${state.players[callerIdx].name} called EXACT! Spot on: ${total}× [${face}]${wildNote} → ${canGain ? `${state.players[callerIdx].name} gains +1 die!` : 'already at 5 dice!'}`;
    } else {
      loserIdx = callerIdx;
      text = `${state.players[callerIdx].name} called EXACT! Found ${total}× [${face}]${wildNote} (bid ${qty}) → ${state.players[callerIdx].name} loses 1 die!`;
    }
  }

  if (loserIdx !== null) {
    state.players[loserIdx].diceCount = Math.max(0, state.players[loserIdx].diceCount - 1);
  }
  if (gainedIdx !== null && state.players[gainedIdx].diceCount < 5) {
    state.players[gainedIdx].diceCount += 1;
  }

  const revealed = {};
  for (const p of state.players) {
    if (secretDice[p.id]) revealed[p.id] = [...secretDice[p.id]];
  }
  state.revealedDice = revealed;
  state.revealSummary = {
    type,
    callerIdx,
    bidderIdx,
    actualCount: total,
    wildCount: wildOnes,
    bid: state.currentBid,
    loserIdx,
    gainedIdx,
    text
  };
  state.phase = 'reveal';
  state.lastEvent = text;
  state.lastEventType = gainedIdx !== null ? 'good' : 'bad';
  state.log.unshift(text);
  if (state.log.length > 25) state.log.pop();

  const alive = state.players.map((p, i) => ({ p, i })).filter(({ p }) => p.diceCount > 0);
  if (alive.length <= 1) {
    state.status = 'gameover';
    state.winnerIdx = alive.length === 1 ? alive[0].i : 0;
  }
  return true;
}

export function startNextRound(state, secretDice) {
  if (state.status !== 'playing') return;
  const summary = state.revealSummary;
  let starterIdx = 0;

  if (summary) {
    const focusIdx = summary.loserIdx !== null ? summary.loserIdx : summary.gainedIdx;
    starterIdx = state.players[focusIdx].diceCount > 0 ? focusIdx : nextAliveIdx(state, focusIdx);
  }

  let meanRound = false;
  const aliveCount = state.players.filter((p) => p.diceCount > 0).length;
  if (state.options.meanRound && aliveCount >= 3 && summary && summary.loserIdx !== null) {
    const lp = state.players[summary.loserIdx];
    if (lp.diceCount === 1 && !lp.usedPalifico) {
      lp.usedPalifico = true;
      meanRound = true;
      starterIdx = summary.loserIdx;
    }
  }

  state.round += 1;
  state.phase = 'bidding';
  state.isMeanRound = meanRound;
  state.lockedFace = null;
  state.currentBid = null;
  state.revealedDice = null;
  state.revealSummary = null;
  state.currentPlayerIdx = starterIdx;

  for (const p of state.players) {
    p.hasShakenThisRound = false;
    secretDice[p.id] = p.diceCount > 0 ? rollDiceArray(p.diceCount) : [];
  }

  const starter = state.players[starterIdx];
  state.lastEvent = meanRound
    ? `⚡ MEAN ROUND! ${starter.name} has 1 die — NO JOKERS & face locked!`
    : `Round ${state.round} — ${starter.name} opens the bidding!`;
  state.lastEventType = meanRound ? 'bad' : 'info';
  state.log.unshift(state.lastEvent);
  if (state.log.length > 25) state.log.pop();
}

export function shakePlayerCup(state, secretDice, playerId, seed) {
  if (!state || state.phase !== 'bidding' || state.currentBid !== null) return false;
  const p = state.players.find((pl) => pl.id === playerId);
  if (!p || p.diceCount <= 0) return false;
  const rng = typeof seed === 'number' ? mulberry32(seed) : Math.random;
  secretDice[p.id] = rollDiceArray(p.diceCount, rng);
  p.hasShakenThisRound = true;
  return true;
}

export function chooseBotMove(state, myDice) {
  const pIdx = state.currentPlayerIdx;
  const totalDice = totalDiceInPlay(state);
  const unknownDice = totalDice - myDice.length;
  const bid = state.currentBid;

  const expectedForFace = (face) => {
    const jokers = !state.isMeanRound && face !== 1;
    const own = myDice.filter((d) => d === face || (jokers && d === 1)).length;
    const prob = jokers ? 1 / 3 : 1 / 6;
    return own + unknownDice * prob;
  };

  if (!bid) {
    let bestFace = 2;
    let bestExp = -1;
    for (let f = state.isMeanRound ? 1 : 2; f <= 6; f++) {
      const exp = expectedForFace(f) + Math.random() * 0.4;
      if (exp > bestExp) {
        bestExp = exp;
        bestFace = f;
      }
    }
    const qty = Math.max(1, Math.min(totalDice, Math.round(bestExp - 0.35)));
    return { type: 'bid', qty, face: bestFace };
  }

  const curExp = expectedForFace(bid.face);

  if (state.options.exactCall && state.players[pIdx].diceCount < 5) {
    if (Math.abs(curExp - bid.qty) < 0.28 && Math.random() < 0.22) {
      return { type: 'exact' };
    }
  }

  if (bid.qty > curExp + 1.05 || (bid.qty > curExp + 0.5 && Math.random() < 0.55)) {
    return { type: 'liar' };
  }

  let bestMove = null;
  let bestMargin = -999;
  for (let f = 1; f <= 6; f++) {
    const minQty = getMinQtyForFace(state, f, pIdx);
    if (!Number.isFinite(minQty) || minQty > totalDice) continue;
    const margin = expectedForFace(f) - minQty + Math.random() * 0.35;
    if (margin > bestMargin) {
      bestMargin = margin;
      bestMove = { type: 'bid', qty: minQty, face: f };
    }
  }

  if (!bestMove || bestMargin < -1.15) return { type: 'liar' };
  return bestMove;
}
