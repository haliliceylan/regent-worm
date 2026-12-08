import { PLAYER_COLORS, mulberry32 } from '../../core/utils.js';

export const FACES = [1, 2, 3, 4, 5, 'W'];

export const QUICK_EMOTES = ['😈', '😂', '😡', '😱', '👏', '🔥', '💀', '🍅', '🤡', '💩', '🪱'];
export const ALL_EMOTES = [
  '😈', '😂', '🤣', '😡', '🤬', '😱', '😭',
  '🤡', '💩', '🍅', '🔥', '💀', '👏', '🥳',
  '😎', '💅', '😜', '😏', '😤', '🫠', '👀',
  '🍿', '🫡', '❤️', '😘', '🥶', '🤯', '🪱'
];

export const BOT_TAUNTS = {
  steal: [
    { emoji: '😈', text: 'Yoink!' },
    { emoji: '😜', text: 'Mine now!' },
    { emoji: '🤣', text: 'Too easy!' },
    { emoji: '💅', text: 'Thanks!' },
    { emoji: '👋', text: 'Bye tile!' },
    { emoji: '😏', text: 'I’ll take that!' }
  ],
  stolenFrom: [
    { emoji: '😡', text: 'Hey!' },
    { emoji: '😤', text: 'Rude!' },
    { emoji: '😭', text: 'My worms!' },
    { emoji: '🤬', text: 'Payback time!' },
    { emoji: '🍅', text: 'Booo!' }
  ],
  botBust: [
    { emoji: '💀', text: 'Bruh...' },
    { emoji: '😭', text: 'Pain' },
    { emoji: '🫠', text: 'Oops' }
  ],
  otherBust: [
    { emoji: '😂', text: 'Rip!' },
    { emoji: '😈', text: 'Hehe' },
    { emoji: '🍿', text: 'Oof' }
  ],
  bigClaim: [
    { emoji: '🔥', text: 'Ez!' },
    { emoji: '😎', text: 'Big worms!' },
    { emoji: '🪱', text: 'Feast!' }
  ],
  retaliate: [
    { emoji: '😜', text: '' },
    { emoji: '😡', text: '' },
    { emoji: '😂', text: '' },
    { emoji: '😈', text: '' },
    { emoji: '🍅', text: '' },
    { emoji: '🫡', text: '' }
  ]
};

export const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

export const wormCountForTile = (val) => {
  if (val <= 24) return 1;
  if (val <= 28) return 2;
  if (val <= 32) return 3;
  return 4;
};

export const wormSvg = (size = 20, color = '#dc2626') => `
  <svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M4.5 20.5C4.5 16.5 7.5 14.8 9.8 16.8C12 18.8 14.5 18.6 16 15.2C17.5 11.8 19.8 10.5 21.8 11.8C23.5 12.9 24.4 10.2 23.4 7.6"
          stroke="${color}" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M5.2 19.6C5.6 17.2 7.8 16.2 9.6 17.6"
          stroke="rgba(255,255,255,0.42)" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="23.2" cy="7.2" r="2.6" fill="${color}"/>
    <circle cx="23.9" cy="6.6" r="0.85" fill="#ffffff"/>
  </svg>`;

export const dieValue = (face) => (face === 'W' ? 5 : Number(face));
export const randomFace = (rng = Math.random) => FACES[Math.floor(rng() * FACES.length)];

export function freshTurn() {
  return {
    phase: 'ready_to_roll',
    remainingDice: 8,
    currentRoll: [],
    lockedDice: [],
    lockedFaces: []
  };
}

export function createInitialState(players, mode = 'solo') {
  const grill = {};
  for (let v = 21; v <= 36; v++) grill[v] = 'grill';
  return {
    mode,
    status: 'playing',
    grill,
    players: players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      isBot: !!p.isBot,
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
      stack: []
    })),
    currentPlayerIdx: 0,
    turn: freshTurn(),
    lastEvent: 'Roll the 8 dice onto the table!',
    lastEventType: 'info',
    rollSeq: 0,
    lastThrow: null,
    log: ['Game started!']
  };
}

export function getTurnScore(turn) {
  return turn.lockedDice.reduce((sum, f) => sum + dieValue(f), 0);
}

export function hasWorm(turn) {
  return turn.lockedFaces.includes('W');
}

export function getClaimOptions(state) {
  const { turn, grill, players, currentPlayerIdx } = state;
  if (!hasWorm(turn)) return { grillTile: null, stealTargets: [] };
  const score = getTurnScore(turn);
  if (score < 21) return { grillTile: null, stealTargets: [] };

  const stealTargets = [];
  players.forEach((p, idx) => {
    if (idx !== currentPlayerIdx && p.stack.length > 0) {
      const top = p.stack[p.stack.length - 1];
      if (top === score) stealTargets.push({ playerIdx: idx, tile: top });
    }
  });

  let grillTile = null;
  for (let v = Math.min(score, 36); v >= 21; v--) {
    if (grill[v] === 'grill') {
      grillTile = v;
      break;
    }
  }

  return { grillTile, stealTargets };
}

function pushLog(state, text) {
  state.log.unshift(text);
  if (state.log.length > 25) state.log.pop();
}

function checkGameOver(state) {
  const anyGrill = Object.values(state.grill).some((s) => s === 'grill');
  if (!anyGrill) {
    state.status = 'gameover';
    state.lastEvent = 'All grill tiles are gone — Game Over!';
    state.lastEventType = 'good';
    pushLog(state, 'Game Over! Counting worms...');
    return true;
  }
  return false;
}

function advanceTurn(state) {
  if (checkGameOver(state)) return;
  state.currentPlayerIdx = (state.currentPlayerIdx + 1) % state.players.length;
  state.turn = freshTurn();
}

export function applyBust(state, reason) {
  const player = state.players[state.currentPlayerIdx];
  let msg = `${player.name} busted (${reason})!`;

  if (player.stack.length > 0) {
    const returned = player.stack.pop();
    state.grill[returned] = 'grill';

    let highest = null;
    for (let v = 36; v >= 21; v--) {
      if (state.grill[v] === 'grill') {
        highest = v;
        break;
      }
    }
    if (highest !== null && highest !== returned) {
      state.grill[highest] = 'flipped';
      msg += ` Returned #${returned} and flipped #${highest}.`;
    } else {
      msg += ` Returned #${returned} (highest tile, none flipped).`;
    }
  } else {
    msg += ' No tile to return.';
  }

  state.lastEvent = msg;
  state.lastEventType = 'bust';
  pushLog(state, msg);
  advanceTurn(state);
}

export function doRoll(state, throwData = null) {
  if (state.status !== 'playing') return false;
  const { turn } = state;
  if (turn.phase !== 'ready_to_roll' && turn.phase !== 'decide') return false;
  if (turn.remainingDice <= 0) return false;

  const rng = throwData && typeof throwData.seed === 'number'
    ? mulberry32(throwData.seed)
    : Math.random;

  const rolled = [];
  for (let i = 0; i < turn.remainingDice; i++) rolled.push(randomFace(rng));
  turn.currentRoll = rolled;
  state.rollSeq += 1;
  state.lastThrow = throwData && throwData.hand
    ? {
        vx: throwData.vx || 0,
        vy: throwData.vy || 0,
        cupX: throwData.cupX || 0,
        cupY: throwData.cupY || 0,
        cupRot: throwData.cupRot || 0,
        hand: true
      }
    : null;

  const hasSelectable = rolled.some((f) => !turn.lockedFaces.includes(f));
  if (!hasSelectable) {
    const player = state.players[state.currentPlayerIdx];
    turn.phase = 'bust_pause';
    state.lastEvent = `${player.name} rolled [${rolled.join(', ')}] — all faces already kept! BUST!`;
    state.lastEventType = 'bust';
    return 'bust_roll';
  }

  turn.phase = 'choose_face';
  const player = state.players[state.currentPlayerIdx];
  const how = state.lastThrow ? 'shook & tossed' : 'rolled';
  state.lastEvent = `${player.name} ${how} ${rolled.length} ${rolled.length === 1 ? 'die' : 'dice'} — pick a symbol to keep.`;
  state.lastEventType = 'info';
  return 'rolled';
}

export function doPickFace(state, face) {
  if (state.status !== 'playing') return false;
  const { turn } = state;
  if (turn.phase !== 'choose_face') return false;
  if (turn.lockedFaces.includes(face)) return false;

  const matching = turn.currentRoll.filter((f) => f === face);
  if (matching.length === 0) return false;

  turn.lockedFaces.push(face);
  turn.lockedDice.push(...matching);
  turn.remainingDice -= matching.length;
  turn.currentRoll = [];

  const score = getTurnScore(turn);
  const { grillTile, stealTargets } = getClaimOptions(state);
  const canClaim = grillTile !== null || stealTargets.length > 0;
  const player = state.players[state.currentPlayerIdx];

  if (turn.remainingDice === 0 && !canClaim) {
    const reason = !hasWorm(turn) ? 'no worm kept' : `score ${score} too low`;
    applyBust(state, reason);
    return 'busted';
  }

  turn.phase = 'decide';
  const faceLabel = face === 'W' ? 'Worm' : face;
  state.lastEvent = `${player.name} kept ${matching.length}× ${faceLabel} (Score: ${score}).`;
  state.lastEventType = canClaim ? 'good' : 'info';
  return 'picked';
}

export function doClaimGrill(state) {
  if (state.status !== 'playing') return false;
  if (state.turn.phase !== 'decide') return false;
  const { grillTile } = getClaimOptions(state);
  if (grillTile === null) return false;

  const player = state.players[state.currentPlayerIdx];
  state.grill[grillTile] = 'taken';
  player.stack.push(grillTile);
  const msg = `${player.name} claimed tile #${grillTile} (${wormCountForTile(grillTile)}🪱) with ${getTurnScore(state.turn)} pts!`;
  state.lastEvent = msg;
  state.lastEventType = 'good';
  pushLog(state, msg);
  advanceTurn(state);
  return 'claimed';
}

export function doSteal(state, targetPlayerIdx) {
  if (state.status !== 'playing') return false;
  if (state.turn.phase !== 'decide') return false;
  const { stealTargets } = getClaimOptions(state);
  const match = stealTargets.find((t) => t.playerIdx === targetPlayerIdx);
  if (!match) return false;

  const player = state.players[state.currentPlayerIdx];
  const victim = state.players[targetPlayerIdx];
  const stolen = victim.stack.pop();
  player.stack.push(stolen);

  const msg = `${player.name} STOLE tile #${stolen} (${wormCountForTile(stolen)}🪱) from ${victim.name}!`;
  state.lastEvent = msg;
  state.lastEventType = 'good';
  pushLog(state, msg);
  advanceTurn(state);
  return 'stolen';
}

export function getRankings(players) {
  return players
    .map((p) => {
      const worms = p.stack.reduce((s, t) => s + wormCountForTile(t), 0);
      const highestTile = p.stack.length ? Math.max(...p.stack) : 0;
      return { ...p, worms, highestTile };
    })
    .sort((a, b) => b.worms - a.worms || b.highestTile - a.highestTile);
}

export function chooseBotAction(state) {
  const { turn } = state;
  if (turn.phase === 'ready_to_roll') return { type: 'roll' };

  if (turn.phase === 'choose_face') {
    const counts = {};
    for (const f of turn.currentRoll) {
      if (!turn.lockedFaces.includes(f)) counts[f] = (counts[f] || 0) + 1;
    }
    const options = Object.keys(counts).map((k) => (k === 'W' ? 'W' : Number(k)));
    let bestFace = options[0];
    let bestWeight = -1;

    for (const f of options) {
      const pts = counts[f] * dieValue(f);
      let weight = pts;
      if (f === 'W' && !hasWorm(turn)) weight += 9;
      if (f === 5 && hasWorm(turn)) weight += 2;
      if (turn.remainingDice - counts[f] <= 2 && !hasWorm(turn) && f !== 'W') weight -= 6;
      if (weight > bestWeight) {
        bestWeight = weight;
        bestFace = f;
      }
    }
    return { type: 'pick', face: bestFace };
  }

  if (turn.phase === 'decide') {
    const { grillTile, stealTargets } = getClaimOptions(state);
    if (stealTargets.length > 0) {
      return { type: 'steal', targetPlayerIdx: stealTargets[0].playerIdx };
    }
    if (grillTile !== null) {
      if (turn.remainingDice === 0) return { type: 'claim' };
      const worms = wormCountForTile(grillTile);
      if (worms >= 3) return { type: 'claim' };
      if (turn.remainingDice <= 2) return { type: 'claim' };
      if (worms >= 2 && turn.remainingDice <= 3) return { type: 'claim' };
      if (turn.lockedFaces.length >= 4) return { type: 'claim' };
    }
    return { type: 'roll' };
  }

  return null;
}
