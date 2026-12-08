import { showToast } from './utils.js';

const CLIENT_ID_KEY = 'tabletop_client_id_v1';
const SESSION_KEY = 'tabletop_session_v1';
const APP_ID = 'tabletop-p2p-hub-v1';

export function getPersistentClientId() {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = 'u-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    try {
      localStorage.setItem(CLIENT_ID_KEY, id);
    } catch (_) {}
  }
  return id;
}

async function loadTrystero() {
  try {
    return await import('https://esm.run/trystero@0.22.0/mqtt');
  } catch (_) {
    return await import('https://esm.run/trystero@0.22.0/nostr');
  }
}

export class RoomManager {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.selfId = getPersistentClientId();

    this.active = false;
    this.isHost = false;
    this.roomCode = '';
    this.room = null;
    this.myName = '';
    this.hostId = '';

    this.selectedGameId = 'regenwormen';
    this.gameOptions = {};
    this.activeGameId = null;
    this.lobbyPlayers = [];

    this.peers = new Set();
    this.peerToClient = new Map();
    this.clientToPeer = new Map();

    this.stateVer = 0;
    this.lastGameState = null;
    this.privateStateByClientId = new Map();

    this.processedActionIds = new Set();
    this.localActionSeq = 0;
    this.lastHostMsgAt = 0;

    this.helloTimer = null;
    this.syncTimer = null;
    this.actRetryTimer = null;

    this._sendState = null;
    this._sendPrivate = null;
    this._sendLobby = null;
    this._sendAct = null;
    this._sendHello = null;
    this._sendEph = null;
    this._sendCmd = null;
  }

  getPeerCount() {
    return this.peers.size;
  }

  saveSession(extraGameState = undefined) {
    try {
      if (!this.active) {
        localStorage.removeItem(SESSION_KEY);
        return;
      }
      const stateToSave = extraGameState !== undefined ? extraGameState : this.lastGameState;
      const privObj = {};
      for (const [cid, val] of this.privateStateByClientId.entries()) {
        privObj[cid] = val;
      }
      const payload = {
        savedAt: Date.now(),
        roomCode: this.roomCode,
        isHost: this.isHost,
        myName: this.myName,
        selectedGameId: this.selectedGameId,
        gameOptions: this.gameOptions,
        activeGameId: this.activeGameId,
        lobbyPlayers: this.lobbyPlayers,
        stateVer: this.stateVer,
        gameState: stateToSave,
        privateState: this.isHost ? privObj : null
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  loadSavedSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || !data.roomCode) return null;
      // Expire after 3 hours
      if (Date.now() - (data.savedAt || 0) > 3 * 60 * 60 * 1000) {
        localStorage.removeItem(SESSION_KEY);
        return null;
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  clearSavedSession() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (_) {}
  }

  async connect({ code, name, asHost, restored = null, defaultGameId = 'regenwormen', defaultOptions = {} }) {
    const { joinRoom } = await loadTrystero();
    this.leave({ resetUrl: false, clearSession: false, notify: false });

    const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (!cleanCode) throw new Error('Invalid room code');

    const room = joinRoom({ appId: APP_ID }, `hub-${cleanCode}`);

    const [sendState, onState] = room.makeAction('state');
    const [sendPrivate, onPrivate] = room.makeAction('priv');
    const [sendLobby, onLobby] = room.makeAction('lobby');
    const [sendAct, onAct] = room.makeAction('act');
    const [sendHello, onHello] = room.makeAction('hello');
    const [sendEph, onEph] = room.makeAction('eph');
    const [sendCmd, onCmd] = room.makeAction('cmd');

    this.active = true;
    this.isHost = asHost;
    this.roomCode = cleanCode;
    this.room = room;
    this.myName = name;
    this.hostId = asHost ? this.selfId : '';

    this._sendState = sendState;
    this._sendPrivate = sendPrivate;
    this._sendLobby = sendLobby;
    this._sendAct = sendAct;
    this._sendHello = sendHello;
    this._sendEph = sendEph;
    this._sendCmd = sendCmd;

    this.selectedGameId = restored?.selectedGameId || defaultGameId;
    this.gameOptions = restored?.gameOptions || defaultOptions;
    this.activeGameId = restored?.activeGameId || null;
    this.stateVer = restored?.stateVer || 0;
    this.lastGameState = restored?.gameState || null;
    this.privateStateByClientId.clear();
    if (asHost && restored?.privateState) {
      for (const [cid, val] of Object.entries(restored.privateState)) {
        this.privateStateByClientId.set(cid, val);
      }
    }

    this.lobbyPlayers = restored?.lobbyPlayers?.length
      ? restored.lobbyPlayers
      : (asHost ? [{ id: this.selfId, name, isBot: false }] : []);

    // Update URL ?room=CODE
    const url = new URL(window.location.href);
    url.searchParams.set('room', cleanCode);
    window.history.replaceState({}, '', url);

    room.onPeerJoin((peerId) => {
      this.peers.add(peerId);
      this.cb.onPeersChange?.();
      if (this.isHost) {
        this._sendLobby(this._buildLobbyPayload(), peerId);
        if (this.activeGameId && this.lastGameState) {
          this._sendState(
            { gameId: this.activeGameId, stateVer: this.stateVer, state: this.lastGameState },
            peerId
          );
          const cid = this.peerToClient.get(peerId);
          if (cid && this.privateStateByClientId.has(cid)) {
            this._sendPrivate(
              { gameId: this.activeGameId, payload: this.privateStateByClientId.get(cid) },
              peerId
            );
          }
        }
      } else {
        this._sendHello({ name: this.myName, clientId: this.selfId, wantState: true }, peerId);
      }
    });

    room.onPeerLeave((peerId) => {
      this.peers.delete(peerId);
      this.cb.onPeersChange?.();
      const leftClientId = this.peerToClient.get(peerId) || peerId;
      this.peerToClient.delete(peerId);
      if (this.clientToPeer.get(leftClientId) === peerId) {
        this.clientToPeer.delete(leftClientId);
      }

      if (this.isHost) {
        if (!this.activeGameId) {
          const idx = this.lobbyPlayers.findIndex((p) => p.id === leftClientId);
          if (idx !== -1) {
            this.lobbyPlayers.splice(idx, 1);
            this.broadcastLobby();
            this.cb.onLobbyUpdate?.();
          }
        } else {
          const p = this.lobbyPlayers.find((pl) => pl.id === leftClientId);
          if (p) showToast(`${p.name} disconnected (can rejoin)`);
        }
      } else if (leftClientId === this.hostId) {
        showToast('Host reconnecting…');
      }
    });

    onHello((data, peerId) => {
      if (!this.isHost) return;
      this.peers.add(peerId);
      this.cb.onPeersChange?.();

      const cid = data?.clientId || peerId;
      this.peerToClient.set(peerId, cid);
      this.clientToPeer.set(cid, peerId);

      // Always sync lobby info
      this._sendLobby(this._buildLobbyPayload(), peerId);

      if (this.activeGameId && this.lastGameState) {
        this._sendState(
          { gameId: this.activeGameId, stateVer: this.stateVer, state: this.lastGameState },
          peerId
        );
        if (this.privateStateByClientId.has(cid)) {
          this._sendPrivate(
            { gameId: this.activeGameId, payload: this.privateStateByClientId.get(cid) },
            peerId
          );
        }
        this.cb.onPeerRejoin?.(cid);
        return;
      }

      const maxPlayers = this.cb.getMaxPlayers?.() || 8;
      if (this.lobbyPlayers.length >= maxPlayers && !this.lobbyPlayers.some((p) => p.id === cid)) {
        return;
      }
      const existing = this.lobbyPlayers.find((p) => p.id === cid);
      const cleanName = (data?.name || 'Guest').slice(0, 16);
      if (!existing) {
        this.lobbyPlayers.push({ id: cid, name: cleanName, isBot: false });
      } else {
        existing.name = cleanName || existing.name;
      }
      this.broadcastLobby();
      this.cb.onLobbyUpdate?.();
    });

    onLobby((data) => {
      if (this.isHost || !data) return;
      this.lastHostMsgAt = Date.now();
      this.hostId = data.hostId || this.hostId;
      this.lobbyPlayers = data.players || [];
      if (data.selectedGameId) this.selectedGameId = data.selectedGameId;
      if (data.gameOptions) this.gameOptions = data.gameOptions;

      const wasActive = this.activeGameId;
      this.activeGameId = data.activeGameId || null;

      if (wasActive && !this.activeGameId) {
        this.lastGameState = null;
        this.stateVer = 0;
        this.cb.onReturnToLobby?.();
      }

      this.saveSession();
      this.cb.onLobbyUpdate?.();
    });

    onState((envelope) => {
      if (this.isHost || !this.active || !envelope || !envelope.state) return;
      this.lastHostMsgAt = Date.now();
      clearTimeout(this.actRetryTimer);
      this.actRetryTimer = null;

      const { gameId, stateVer = 0, state } = envelope;
      const sameGame = this.activeGameId === gameId && this.lastGameState !== null;

      // Ignore duplicate heartbeat states
      if (sameGame && stateVer > 0 && stateVer === this.stateVer) return;
      // Ignore stale out-of-order states (allow reset to stateVer === 1 for Play Again)
      if (sameGame && stateVer > 1 && stateVer < this.stateVer) return;

      this.activeGameId = gameId;
      this.stateVer = stateVer;
      this.lastGameState = state;
      this.saveSession(state);
      this.cb.onGameState?.(gameId, state);
    });

    onPrivate((envelope) => {
      if (this.isHost || !this.active || !envelope) return;
      this.lastHostMsgAt = Date.now();
      this.cb.onPrivateState?.(envelope.gameId, envelope.payload);
    });

    onAct((action, peerId) => {
      if (!this.isHost || !this.activeGameId || !action) return;
      this.peers.add(peerId);
      const cid = action.clientId || this.peerToClient.get(peerId) || peerId;
      this.peerToClient.set(peerId, cid);
      this.clientToPeer.set(cid, peerId);

      // Ignore actions intended for a different game
      if (action.gameId && action.gameId !== this.activeGameId) return;

      // Deduplicate retried actions: re-send latest state without re-executing
      if (action.actionId && this.processedActionIds.has(action.actionId)) {
        if (this.lastGameState) {
          this._sendState(
            { gameId: this.activeGameId, stateVer: this.stateVer, state: this.lastGameState },
            peerId
          );
        }
        return;
      }

      if (action.actionId) {
        this.processedActionIds.add(action.actionId);
        if (this.processedActionIds.size > 60) {
          const first = this.processedActionIds.values().next().value;
          this.processedActionIds.delete(first);
        }
      }

      this.cb.onGameAction?.(action, cid, peerId);
    });

    onEph((msg, peerId) => {
      if (!this.active || !msg) return;
      if (msg.gameId && msg.gameId !== this.activeGameId) return;
      const cid = msg.fromId || this.peerToClient.get(peerId) || peerId;
      this.cb.onEphemeral?.(msg.type, msg.data, cid);
    });

    onCmd((cmd) => {
      if (this.isHost || !this.active || !cmd) return;
      if (cmd.type === 'return_to_lobby') {
        this.activeGameId = null;
        this.lastGameState = null;
        this.stateVer = 0;
        this.saveSession();
        this.cb.onReturnToLobby?.();
        this.cb.onLobbyUpdate?.();
      }
    });

    // Heartbeats
    if (!asHost) {
      this._sendHello({ name: this.myName, clientId: this.selfId, wantState: true });
      this.helloTimer = setInterval(() => {
        if (!this.active) {
          clearInterval(this.helloTimer);
          return;
        }
        const stale = Date.now() - this.lastHostMsgAt > 6000;
        if (!this.hostId || stale) {
          this._sendHello({ name: this.myName, clientId: this.selfId, wantState: true });
        }
      }, 2200);
    } else {
      this.syncTimer = setInterval(() => {
        if (!this.active || !this.isHost) {
          clearInterval(this.syncTimer);
          return;
        }
        if (this.activeGameId && this.lastGameState && this.peers.size > 0) {
          this._sendState({
            gameId: this.activeGameId,
            stateVer: this.stateVer,
            state: this.lastGameState
          });
        }
      }, 4000);
    }

    this.saveSession();
    this.cb.onConnected?.();
    this.cb.onLobbyUpdate?.();
  }

  _buildLobbyPayload() {
    return {
      hostId: this.selfId,
      players: this.lobbyPlayers,
      selectedGameId: this.selectedGameId,
      gameOptions: this.gameOptions,
      activeGameId: this.activeGameId
    };
  }

  broadcastLobby() {
    if (this.active && this.isHost && this._sendLobby) {
      this._sendLobby(this._buildLobbyPayload());
    }
    this.saveSession();
  }

  setSelectedGame(gameId, options) {
    if (!this.isHost && this.active) return;
    this.selectedGameId = gameId;
    if (options !== undefined) this.gameOptions = options;
    this.broadcastLobby();
    this.cb.onLobbyUpdate?.();
  }

  setGameOptions(options) {
    if (!this.isHost && this.active) return;
    this.gameOptions = options;
    this.broadcastLobby();
    this.cb.onLobbyUpdate?.();
  }

  startGame(gameId) {
    this.activeGameId = gameId;
    this.stateVer = 0;
    this.lastGameState = null;
    this.privateStateByClientId.clear();
    this.processedActionIds.clear();
    this.broadcastLobby();
  }

  returnToLobby() {
    this.activeGameId = null;
    this.stateVer = 0;
    this.lastGameState = null;
    this.privateStateByClientId.clear();
    this.processedActionIds.clear();
    if (this.active && this.isHost) {
      this._sendCmd?.({ type: 'return_to_lobby' });
      this.broadcastLobby();
    }
    this.saveSession();
  }

  broadcastState(state, { resetVer = false } = {}) {
    this.lastGameState = state;
    this.stateVer = resetVer ? 1 : this.stateVer + 1;
    if (this.active && this.isHost && this._sendState && this.activeGameId) {
      this._sendState({
        gameId: this.activeGameId,
        stateVer: this.stateVer,
        state
      });
    }
    this.saveSession(state);
  }

  sendStateToPeer(peerId) {
    if (this.active && this.isHost && this._sendState && this.activeGameId && this.lastGameState) {
      this._sendState(
        { gameId: this.activeGameId, stateVer: this.stateVer, state: this.lastGameState },
        peerId
      );
    }
  }

  sendPrivate(clientId, payload) {
    this.privateStateByClientId.set(clientId, payload);
    if (!this.active || !this.isHost || !this._sendPrivate || !this.activeGameId) return;
    if (clientId === this.selfId) return;
    const peerId = this.clientToPeer.get(clientId);
    if (peerId) {
      this._sendPrivate({ gameId: this.activeGameId, payload }, peerId);
    }
    this.saveSession();
  }

  sendAction(action) {
    if (!this.active || this.isHost || !this._sendAct || !this.activeGameId) return;
    const enriched = {
      ...action,
      gameId: this.activeGameId,
      clientId: this.selfId,
      actionId: `${this.selfId}-${++this.localActionSeq}-${Date.now()}`
    };
    this._sendAct(enriched);

    clearTimeout(this.actRetryTimer);
    let retries = 0;
    const retry = () => {
      if (!this.active || this.isHost || !this._sendAct || retries >= 3) return;
      retries++;
      this._sendAct(enriched);
      this.actRetryTimer = setTimeout(retry, 1400);
    };
    this.actRetryTimer = setTimeout(retry, 1400);
  }

  sendEphemeral(type, data) {
    if (!this.active || !this._sendEph || !this.activeGameId) return;
    this._sendEph({
      gameId: this.activeGameId,
      type,
      data,
      fromId: this.selfId
    });
  }

  leave({ resetUrl = true, clearSession = true, notify = true } = {}) {
    clearInterval(this.helloTimer);
    clearInterval(this.syncTimer);
    clearTimeout(this.actRetryTimer);
    this.helloTimer = null;
    this.syncTimer = null;
    this.actRetryTimer = null;

    if (this.room) {
      try {
        this.room.leave();
      } catch (_) {}
    }

    this.active = false;
    this.isHost = false;
    this.room = null;
    this.roomCode = '';
    this.hostId = '';
    this.activeGameId = null;
    this.lastGameState = null;
    this.stateVer = 0;
    this.lobbyPlayers = [];
    this.peers.clear();
    this.peerToClient.clear();
    this.clientToPeer.clear();
    this.privateStateByClientId.clear();
    this.processedActionIds.clear();

    if (clearSession) this.clearSavedSession();
    if (resetUrl) {
      const url = new URL(window.location.href);
      url.searchParams.delete('room');
      window.history.replaceState({}, '', url);
    }
    if (notify) {
      this.cb.onDisconnected?.();
    }
  }
}
