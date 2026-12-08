import { GAMES, getGameById } from './registry.js';
import { RoomManager } from '../core/p2p.js';
import { sfx, isSoundEnabled, toggleSound } from '../core/sfx.js';
import {
  BOT_NAMES,
  copyToClipboard,
  escapeHtml,
  randomRoomCode,
  showToast
} from '../core/utils.js';

const NAME_KEY = 'tabletop_player_name_v1';

export class HubApp {
  constructor(rootEl) {
    this.rootEl = rootEl;
    this.currentMode = 'online'; // 'online' | 'solo' | 'local'
    this.selectedGameId = GAMES[0].id;
    this.gameOptionsById = {};
    for (const g of GAMES) {
      this.gameOptionsById[g.id] = g.getDefaultOptions ? g.getDefaultOptions() : {};
    }

    this.localPlayers = [
      { id: 'p1', name: 'Player 1', isBot: false },
      { id: 'p2', name: 'Player 2', isBot: false }
    ];
    this.soloBotCount = 2;

    this.activeGameInstance = null;
    this.activeGameDef = null;
    this.activeSessionMode = null; // 'online' | 'solo' | 'local'

    this.room = new RoomManager({
      getMaxPlayers: () => getGameById(this.room.selectedGameId || this.selectedGameId).maxPlayers,
      onConnected: () => this._onRoomConnected(),
      onDisconnected: () => this._onRoomDisconnected(),
      onPeersChange: () => this._updateRoomPill(),
      onLobbyUpdate: () => this._onLobbyUpdate(),
      onGameState: (gameId, state) => this._onGuestReceiveState(gameId, state),
      onPrivateState: (gameId, payload) => this._onGuestReceivePrivate(gameId, payload),
      onGameAction: (action, senderClientId, peerId) => {
        if (this.activeGameInstance?.onAction) {
          this.activeGameInstance.onAction(action, senderClientId, peerId);
        }
      },
      onEphemeral: (type, data, senderClientId) => {
        if (this.activeGameInstance?.onEphemeral) {
          this.activeGameInstance.onEphemeral(type, data, senderClientId);
        }
      },
      onPeerRejoin: (clientId) => {
        this.activeGameInstance?.onPeerRejoin?.(clientId);
      },
      onReturnToLobby: () => {
        this._unmountGame();
        this._showScreen('lobby');
        showToast('Host returned to room lobby');
      }
    });

    this._renderShell();
    this._bindShellEvents();
    this._initFromUrlOrSession();
  }

  _renderShell() {
    const savedName = localStorage.getItem(NAME_KEY) || '';
    this.rootEl.innerHTML = `
      <header class="app-header">
        <div class="brand">
          <div class="brand-icon" id="brandIcon">🎲</div>
          <span class="brand-title" id="brandTitle">Tabletop Hub</span>
        </div>
        <div class="header-actions">
          <button id="roomPill" class="pill-badge hidden" title="Copy invite link"></button>
          <div id="headerExtra" class="header-extra"></div>
          <button id="soundBtn" class="icon-btn" title="Toggle sound">${isSoundEnabled() ? '🔊 Sound' : '🔇 Muted'}</button>
          <button id="rulesBtn" class="icon-btn">📖 Rules</button>
          <button id="menuBtn" class="icon-btn hidden">🏠 Room</button>
        </div>
      </header>

      <main class="app-main">
        <section id="lobbyScreen" class="lobby-wrap">
          <div class="hero-card">
            <h1>Tabletop Game Room</h1>
            <p>Create a P2P room once, invite your friends with a link, and switch between games anytime.</p>
          </div>

          <div class="mode-tabs">
            <button class="mode-tab active" data-mode="online">🌐 Online Room</button>
            <button class="mode-tab" data-mode="solo">🤖 Solo vs Bots</button>
            <button class="mode-tab" data-mode="local">👥 Pass &amp; Play</button>
          </div>

          <!-- ONLINE PANEL -->
          <div id="panelOnline" class="panel">
            <div id="onlineJoinView">
              <div class="field-row" style="margin-bottom: 12px;">
                <div class="field-group">
                  <label for="onlineName">Your Name</label>
                  <input id="onlineName" type="text" maxlength="16" placeholder="e.g. Halil" value="${escapeHtml(savedName)}" />
                </div>
                <div class="field-group">
                  <label for="roomCodeInput">Room Code (to join)</label>
                  <input id="roomCodeInput" type="text" maxlength="8" placeholder="e.g. WORM" style="text-transform: uppercase;" />
                </div>
              </div>
              <div class="field-row">
                <button id="createRoomBtn" class="btn btn-primary" style="flex:1;">Create New Room</button>
                <button id="joinRoomBtn" class="btn btn-success" style="flex:1;">Join Room</button>
              </div>
              <p id="onlineStatus" style="font-size:0.84rem; color:var(--text-muted); margin-top:10px;">
                Serverless P2P multiplayer via WebRTC — open a room first, then pick any game to play.
              </p>
            </div>

            <div id="onlineWaitingView" class="hidden" style="display:flex; flex-direction:column; gap:14px;">
              <div class="room-banner">
                <div>
                  <div style="font-size:0.75rem; font-weight:700; text-transform:uppercase; color:var(--text-muted);">Room Code</div>
                  <div class="room-code-big" id="displayRoomCode">----</div>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button id="copyLinkBtn" class="btn btn-success" style="padding:9px 14px; font-size:0.86rem;">Copy Invite Link</button>
                  <button id="leaveRoomBtn" class="btn btn-secondary" style="padding:9px 14px; font-size:0.86rem;">Leave</button>
                </div>
              </div>

              <div style="display:flex; flex-direction:column; gap:8px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <span class="section-label">Select Game</span>
                  <span id="onlineGamePickerHint" style="font-size:0.78rem; color:var(--text-muted);"></span>
                </div>
                <div id="onlineGamePicker" class="game-picker-grid"></div>
                <div id="onlineGameOptions" class="game-options-box hidden"></div>
              </div>

              <div style="display:flex; justify-content:space-between; align-items:center;">
                <span class="section-label">Players in Room (<span id="onlinePlayerCount">1</span>/<span id="onlineMaxPlayers">7</span>)</span>
                <button id="addOnlineBotBtn" class="icon-btn hidden">+ Add Bot</button>
              </div>
              <div id="onlinePlayerList" class="player-list"></div>

              <button id="startOnlineBtn" class="btn btn-primary hidden">Start Game</button>
              <p id="waitingForHostMsg" class="hidden" style="font-size:0.88rem; color:var(--text-muted); text-align:center;">
                Waiting for the host to start the game…
              </p>
            </div>
          </div>

          <!-- SOLO PANEL -->
          <div id="panelSolo" class="panel hidden">
            <span class="section-label">Select Game</span>
            <div id="soloGamePicker" class="game-picker-grid"></div>
            <div id="soloGameOptions" class="game-options-box hidden"></div>

            <div class="field-row">
              <div class="field-group">
                <label for="soloName">Your Name</label>
                <input id="soloName" type="text" maxlength="16" value="${escapeHtml(savedName || 'You')}" />
              </div>
              <div class="field-group">
                <label for="botCountSelect">AI Opponents</label>
                <select id="botCountSelect"></select>
              </div>
            </div>
            <button id="startSoloBtn" class="btn btn-primary">Play Solo vs Bots</button>
          </div>

          <!-- LOCAL PASS & PLAY PANEL -->
          <div id="panelLocal" class="panel hidden">
            <span class="section-label">Select Game</span>
            <div id="localGamePicker" class="game-picker-grid"></div>
            <div id="localGameOptions" class="game-options-box hidden"></div>

            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span class="section-label">Local Players (<span id="localPlayerRange">2–7</span>)</span>
              <button id="addLocalPlayerBtn" class="icon-btn">+ Add Player</button>
            </div>
            <div id="localPlayersList" class="player-list"></div>
            <button id="startLocalBtn" class="btn btn-primary">Start Pass &amp; Play</button>
          </div>
        </section>

        <section id="gameScreen" class="game-mount-root hidden"></section>
      </main>

      <!-- Rules Modal -->
      <div id="rulesModal" class="modal-backdrop hidden">
        <div class="modal-card">
          <h2 id="rulesModalTitle">How to Play</h2>
          <div id="rulesModalBody"></div>
          <button id="closeRulesBtn" class="btn btn-primary">Got it!</button>
        </div>
      </div>
    `;
  }

  _bindShellEvents() {
    // Mode tabs
    this.rootEl.querySelectorAll('.mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        sfx.click();
        this.currentMode = btn.dataset.mode;
        this.rootEl.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('panelOnline').classList.toggle('hidden', this.currentMode !== 'online');
        document.getElementById('panelSolo').classList.toggle('hidden', this.currentMode !== 'solo');
        document.getElementById('panelLocal').classList.toggle('hidden', this.currentMode !== 'local');
        this._renderLocalAndSoloPickers();
      });
    });

    // Header buttons
    document.getElementById('soundBtn').addEventListener('click', () => {
      const on = toggleSound();
      document.getElementById('soundBtn').textContent = on ? '🔊 Sound' : '🔇 Muted';
      if (on) sfx.click();
    });

    document.getElementById('rulesBtn').addEventListener('click', () => {
      const game = this._getCurrentGameDef();
      document.getElementById('rulesModalTitle').textContent = `${game.icon} ${game.name} — Rules`;
      document.getElementById('rulesModalBody').innerHTML = game.rulesHtml || '<p>No rules available.</p>';
      document.getElementById('rulesModal').classList.remove('hidden');
    });

    document.getElementById('closeRulesBtn').addEventListener('click', () => {
      document.getElementById('rulesModal').classList.add('hidden');
    });

    document.getElementById('rulesModal').addEventListener('click', (e) => {
      if (e.target.id === 'rulesModal') {
        document.getElementById('rulesModal').classList.add('hidden');
      }
    });

    document.getElementById('menuBtn').addEventListener('click', () => {
      this._handleReturnToRoomClick();
    });

    document.getElementById('roomPill').addEventListener('click', () => this._copyInviteLink());
    document.getElementById('copyLinkBtn').addEventListener('click', () => this._copyInviteLink());

    // Online room buttons
    document.getElementById('createRoomBtn').addEventListener('click', () => {
      const name = this._getOnlineName();
      const code = randomRoomCode(4);
      this._connectRoom(code, name, true);
    });

    document.getElementById('joinRoomBtn').addEventListener('click', () => {
      const name = this._getOnlineName();
      const code = document.getElementById('roomCodeInput').value.trim().toUpperCase();
      if (!code) {
        showToast('Enter a room code first');
        document.getElementById('roomCodeInput').focus();
        return;
      }
      this._connectRoom(code, name, false);
    });

    document.getElementById('leaveRoomBtn').addEventListener('click', () => {
      this._unmountGame();
      this.room.leave({ resetUrl: true, clearSession: true, notify: true });
      showToast('Left the room');
    });

    document.getElementById('addOnlineBotBtn').addEventListener('click', () => {
      if (!this.room.isHost) return;
      const game = getGameById(this.room.selectedGameId);
      if (this.room.lobbyPlayers.length >= game.maxPlayers) {
        showToast(`Max ${game.maxPlayers} players for ${game.name}`);
        return;
      }
      const used = new Set(this.room.lobbyPlayers.map((p) => p.name));
      const botName = BOT_NAMES.find((n) => !used.has(n)) || `Bot ${this.room.lobbyPlayers.length}`;
      this.room.lobbyPlayers.push({
        id: 'bot-' + Math.random().toString(36).slice(2, 8),
        name: botName,
        isBot: true
      });
      this.room.broadcastLobby();
      this._renderOnlineLobby();
    });

    document.getElementById('startOnlineBtn').addEventListener('click', () => {
      if (!this.room.isHost) return;
      const game = getGameById(this.room.selectedGameId);
      if (this.room.lobbyPlayers.length < game.minPlayers) {
        showToast(`Need at least ${game.minPlayers} players for ${game.name}`);
        return;
      }
      if (this.room.lobbyPlayers.length > game.maxPlayers) {
        showToast(`Max ${game.maxPlayers} players for ${game.name}`);
        return;
      }
      this._startHostOnlineGame(game);
    });

    // Solo
    document.getElementById('botCountSelect').addEventListener('change', (e) => {
      this.soloBotCount = Number(e.target.value) || 1;
    });

    document.getElementById('startSoloBtn').addEventListener('click', () => {
      const game = getGameById(this.selectedGameId);
      const name = (document.getElementById('soloName').value.trim() || 'You').slice(0, 16);
      try { localStorage.setItem(NAME_KEY, name); } catch (_) {}
      const count = Math.min(game.maxPlayers - 1, Math.max(1, Number(document.getElementById('botCountSelect').value) || 1));
      const players = [{ id: this.room.selfId, name, isBot: false }];
      for (let i = 0; i < count; i++) {
        players.push({ id: `bot-${i + 1}`, name: BOT_NAMES[i % BOT_NAMES.length], isBot: true });
      }
      this._mountGame(game, {
        mode: 'solo',
        isHost: true,
        players,
        options: { ...this.gameOptionsById[game.id] }
      });
    });

    // Local Pass & Play
    document.getElementById('addLocalPlayerBtn').addEventListener('click', () => {
      const game = getGameById(this.selectedGameId);
      if (this.localPlayers.length >= game.maxPlayers) {
        showToast(`Max ${game.maxPlayers} players for ${game.name}`);
        return;
      }
      this.localPlayers.push({
        id: `p${this.localPlayers.length + 1}-${Date.now().toString(36).slice(-3)}`,
        name: `Player ${this.localPlayers.length + 1}`,
        isBot: false
      });
      this._renderLocalPlayers();
    });

    document.getElementById('startLocalBtn').addEventListener('click', () => {
      const game = getGameById(this.selectedGameId);
      if (this.localPlayers.length < game.minPlayers) {
        showToast(`Need at least ${game.minPlayers} players for ${game.name}`);
        return;
      }
      const players = this.localPlayers.slice(0, game.maxPlayers).map((p, idx) => ({
        id: p.id,
        name: (p.name || `Player ${idx + 1}`).trim().slice(0, 16) || `Player ${idx + 1}`,
        isBot: false
      }));
      this._mountGame(game, {
        mode: 'local',
        isHost: true,
        players,
        options: { ...this.gameOptionsById[game.id] }
      });
    });

    window.addEventListener('beforeunload', (e) => {
      if (this.activeGameInstance) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    this._renderLocalAndSoloPickers();
  }

  _getCurrentGameDef() {
    if (this.activeGameDef) return this.activeGameDef;
    if (this.room.active) return getGameById(this.room.selectedGameId);
    return getGameById(this.selectedGameId);
  }

  _getOnlineName() {
    const val = document.getElementById('onlineName').value.trim();
    const name = (val || `Player ${Math.floor(10 + Math.random() * 89)}`).slice(0, 16);
    try { localStorage.setItem(NAME_KEY, name); } catch (_) {}
    document.getElementById('onlineName').value = name;
    return name;
  }

  async _connectRoom(code, name, asHost, restored = null) {
    const statusEl = document.getElementById('onlineStatus');
    const createBtn = document.getElementById('createRoomBtn');
    const joinBtn = document.getElementById('joinRoomBtn');
    statusEl.textContent = 'Connecting to P2P room…';
    createBtn.disabled = true;
    joinBtn.disabled = true;

    try {
      const defaultGame = getGameById(this.selectedGameId);
      await this.room.connect({
        code,
        name,
        asHost,
        restored,
        defaultGameId: defaultGame.id,
        defaultOptions: { ...this.gameOptionsById[defaultGame.id] }
      });
      statusEl.textContent = '';

      // If restored session had an active game, mount it right away!
      if (restored?.activeGameId && restored?.gameState) {
        const game = getGameById(restored.activeGameId);
        this._mountGame(game, {
          mode: 'online',
          isHost: asHost,
          players: restored.gameState.players || this.room.lobbyPlayers,
          options: restored.gameOptions || this.gameOptionsById[game.id],
          restoredState: restored.gameState,
          restoredPrivate: restored.privateState || null
        });
      }
    } catch (err) {
      console.error(err);
      statusEl.textContent = `Could not connect (${err?.message || 'network error'}). Try again.`;
    } finally {
      createBtn.disabled = false;
      joinBtn.disabled = false;
    }
  }

  _initFromUrlOrSession() {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = (params.get('room') || '').trim().toUpperCase();
    const saved = this.room.loadSavedSession();

    if (saved && (!urlRoom || saved.roomCode === urlRoom)) {
      document.getElementById('onlineName').value = saved.myName || '';
      document.getElementById('roomCodeInput').value = saved.roomCode;
      this._connectRoom(saved.roomCode, saved.myName || 'Player', !!saved.isHost, saved);
      return;
    }

    if (urlRoom) {
      document.getElementById('roomCodeInput').value = urlRoom;
      document.getElementById('onlineName').focus();
      showToast(`Room ${urlRoom} ready — enter your name and click Join Room`);
    }
  }

  _onRoomConnected() {
    document.getElementById('onlineJoinView').classList.add('hidden');
    document.getElementById('onlineWaitingView').classList.remove('hidden');
    document.getElementById('displayRoomCode').textContent = this.room.roomCode;
    this._updateRoomPill();
    this._renderOnlineLobby();
  }

  _onRoomDisconnected() {
    document.getElementById('onlineJoinView').classList.remove('hidden');
    document.getElementById('onlineWaitingView').classList.add('hidden');
    this._updateRoomPill();
    this._showScreen('lobby');
  }

  _onLobbyUpdate() {
    if (this.room.selectedGameId && this.room.gameOptions) {
      this.gameOptionsById[this.room.selectedGameId] = {
        ...this.gameOptionsById[this.room.selectedGameId],
        ...this.room.gameOptions
      };
    }
    this._renderOnlineLobby();
  }

  _renderGamePickerGrid(container, selectedId, isEditable, onSelect) {
    container.innerHTML = GAMES.map((g) => {
      const selected = g.id === selectedId;
      return `
        <button type="button" class="game-card ${selected ? 'selected' : ''} ${isEditable ? '' : 'readonly'}" data-game-id="${g.id}">
          <div class="game-card-top">
            <span class="game-card-icon">${g.icon}</span>
            <span class="game-card-players">${g.minPlayers}–${g.maxPlayers} players</span>
          </div>
          <div class="game-card-name">${escapeHtml(g.name)}</div>
          <div class="game-card-desc">${escapeHtml(g.description)}</div>
        </button>
      `;
    }).join('');

    if (isEditable) {
      container.querySelectorAll('.game-card').forEach((card) => {
        card.addEventListener('click', () => {
          sfx.click();
          onSelect(card.dataset.gameId);
        });
      });
    }
  }

  _renderGameOptions(container, game, options, isEditable, onChange) {
    if (!game.renderOptionsHtml) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }
    const html = game.renderOptionsHtml(options, isEditable);
    if (!html) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }
    container.classList.remove('hidden');
    container.innerHTML = html;
    if (isEditable && game.bindOptionsEvents) {
      game.bindOptionsEvents(container, options, (updated) => {
        onChange(updated);
      });
    }
  }

  _renderOnlineLobby() {
    if (!this.room.active) return;
    const isHost = this.room.isHost;
    const game = getGameById(this.room.selectedGameId);
    const opts = this.gameOptionsById[game.id] || (game.getDefaultOptions ? game.getDefaultOptions() : {});

    document.getElementById('onlineGamePickerHint').textContent = isHost
      ? 'Click a game to switch'
      : 'Host chooses the game';

    this._renderGamePickerGrid(
      document.getElementById('onlineGamePicker'),
      game.id,
      isHost,
      (nextGameId) => {
        const nextGame = getGameById(nextGameId);
        const nextOpts = this.gameOptionsById[nextGame.id] || (nextGame.getDefaultOptions ? nextGame.getDefaultOptions() : {});
        this.room.setSelectedGame(nextGame.id, nextOpts);
      }
    );

    this._renderGameOptions(
      document.getElementById('onlineGameOptions'),
      game,
      opts,
      isHost,
      (updated) => {
        this.gameOptionsById[game.id] = updated;
        this.room.setGameOptions(updated);
      }
    );

    const players = this.room.lobbyPlayers;
    document.getElementById('onlinePlayerCount').textContent = String(players.length);
    document.getElementById('onlineMaxPlayers').textContent = String(game.maxPlayers);

    const listEl = document.getElementById('onlinePlayerList');
    if (!players.length) {
      listEl.innerHTML = `<div class="player-row"><div class="left">Connecting to host…</div></div>`;
    } else {
      listEl.innerHTML = players
        .map((p) => {
          const isMe = p.id === this.room.selfId;
          const isRoomHost = p.id === this.room.hostId;
          const removeBtn = isHost && p.isBot
            ? `<button class="icon-btn" data-remove-bot="${p.id}" style="padding:4px 8px;">✕</button>`
            : '';
          return `
            <div class="player-row">
              <div class="left">
                <span>${p.isBot ? '🤖' : '🧑'} ${escapeHtml(p.name)}${isMe ? ' (You)' : ''}</span>
              </div>
              <div style="display:flex; align-items:center; gap:6px;">
                ${isRoomHost ? '<span class="tag host">Host</span>' : ''}
                ${p.isBot ? '<span class="tag">Bot</span>' : ''}
                ${removeBtn}
              </div>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-remove-bot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.removeBot;
          this.room.lobbyPlayers = this.room.lobbyPlayers.filter((p) => p.id !== id);
          this.room.broadcastLobby();
          this._renderOnlineLobby();
        });
      });
    }

    const addBotBtn = document.getElementById('addOnlineBotBtn');
    const startBtn = document.getElementById('startOnlineBtn');
    const waitMsg = document.getElementById('waitingForHostMsg');

    addBotBtn.classList.toggle('hidden', !isHost || !game.supportsBots);
    startBtn.classList.toggle('hidden', !isHost);
    waitMsg.classList.toggle('hidden', isHost);

    if (isHost) {
      const tooFew = players.length < game.minPlayers;
      const tooMany = players.length > game.maxPlayers;
      startBtn.disabled = tooFew || tooMany;
      if (tooFew) {
        startBtn.textContent = `Need ${game.minPlayers - players.length} more player(s) for ${game.name}`;
      } else if (tooMany) {
        startBtn.textContent = `Max ${game.maxPlayers} players for ${game.name}`;
      } else {
        startBtn.textContent = `Start ${game.icon} ${game.name}`;
      }
    } else {
      waitMsg.textContent = `Waiting for host to start ${game.icon} ${game.name}…`;
    }
  }

  _renderLocalAndSoloPickers() {
    const game = getGameById(this.selectedGameId);
    const opts = this.gameOptionsById[game.id] || (game.getDefaultOptions ? game.getDefaultOptions() : {});

    // Solo
    this._renderGamePickerGrid(
      document.getElementById('soloGamePicker'),
      game.id,
      true,
      (id) => {
        this.selectedGameId = id;
        this._renderLocalAndSoloPickers();
      }
    );
    this._renderGameOptions(
      document.getElementById('soloGameOptions'),
      game,
      opts,
      true,
      (updated) => {
        this.gameOptionsById[game.id] = updated;
      }
    );

    const botSel = document.getElementById('botCountSelect');
    const maxBots = Math.max(1, game.maxPlayers - 1);
    const clamped = Math.min(maxBots, Math.max(1, this.soloBotCount));
    this.soloBotCount = clamped;
    botSel.innerHTML = '';
    for (let i = 1; i <= maxBots; i++) {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `${i} Bot${i > 1 ? 's' : ''} (${i + 1} players)`;
      if (i === clamped) opt.selected = true;
      botSel.appendChild(opt);
    }

    // Local
    this._renderGamePickerGrid(
      document.getElementById('localGamePicker'),
      game.id,
      true,
      (id) => {
        this.selectedGameId = id;
        this._renderLocalAndSoloPickers();
      }
    );
    this._renderGameOptions(
      document.getElementById('localGameOptions'),
      game,
      opts,
      true,
      (updated) => {
        this.gameOptionsById[game.id] = updated;
      }
    );
    document.getElementById('localPlayerRange').textContent = `${game.minPlayers}–${game.maxPlayers}`;
    this._renderLocalPlayers();
  }

  _renderLocalPlayers() {
    const listEl = document.getElementById('localPlayersList');
    listEl.innerHTML = this.localPlayers
      .map(
        (p, idx) => `
        <div class="player-row">
          <input type="text" data-local-idx="${idx}" value="${escapeHtml(p.name)}" maxlength="16" style="flex:1; padding:8px 10px;" />
          ${this.localPlayers.length > 2 ? `<button class="icon-btn" data-remove-local="${idx}">✕</button>` : ''}
        </div>
      `
      )
      .join('');

    listEl.querySelectorAll('[data-local-idx]').forEach((input) => {
      input.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.localIdx);
        if (this.localPlayers[idx]) this.localPlayers[idx].name = e.target.value;
      });
    });

    listEl.querySelectorAll('[data-remove-local]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeLocal);
        this.localPlayers.splice(idx, 1);
        this._renderLocalPlayers();
      });
    });
  }

  _startHostOnlineGame(game) {
    this.room.startGame(game.id);
    const opts = this.gameOptionsById[game.id] || (game.getDefaultOptions ? game.getDefaultOptions() : {});
    this._mountGame(game, {
      mode: 'online',
      isHost: true,
      players: this.room.lobbyPlayers.map((p) => ({ ...p })),
      options: { ...opts }
    });
  }

  _onGuestReceiveState(gameId, state) {
    const game = getGameById(gameId);
    if (!this.activeGameInstance || this.activeGameDef?.id !== game.id) {
      this._mountGame(game, {
        mode: 'online',
        isHost: false,
        players: state.players || this.room.lobbyPlayers,
        options: this.room.gameOptions || {},
        restoredState: state
      });
      return;
    }
    this.activeGameInstance.onState?.(state);
  }

  _onGuestReceivePrivate(gameId, payload) {
    if (this.activeGameInstance && this.activeGameDef?.id === gameId) {
      this.activeGameInstance.onPrivate?.(payload);
    }
  }

  _mountGame(game, { mode, isHost, players, options, restoredState = null, restoredPrivate = null }) {
    this._unmountGame();

    const container = document.getElementById('gameScreen');
    container.innerHTML = '';
    this.activeGameDef = game;
    this.activeSessionMode = mode;

    document.getElementById('brandIcon').textContent = game.icon;
    document.getElementById('brandTitle').textContent = game.name;
    document.getElementById('menuBtn').textContent = mode === 'online' ? '🏠 Room' : '🏠 Lobby';

    const ctx = {
      mode,
      isHost,
      selfId: this.room.selfId,
      players,
      options: options || {},
      restoredState,
      restoredPrivate,
      sfx,
      showToast,
      net: {
        isOnline: mode === 'online',
        isHost,
        selfId: this.room.selfId,
        broadcastState: (state, opts) => {
          if (mode === 'online' && isHost) {
            this.room.broadcastState(state, opts);
          }
        },
        sendStateToPeer: (peerId) => {
          if (mode === 'online' && isHost) {
            this.room.sendStateToPeer(peerId);
          }
        },
        sendPrivate: (clientId, payload) => {
          if (mode === 'online' && isHost) {
            this.room.sendPrivate(clientId, payload);
          }
        },
        sendAction: (action) => {
          if (mode === 'online' && !isHost) {
            this.room.sendAction(action);
          }
        },
        sendEphemeral: (type, data) => {
          if (mode === 'online') {
            this.room.sendEphemeral(type, data);
          }
        }
      },
      setHeaderExtra: (html) => {
        const el = document.getElementById('headerExtra');
        el.innerHTML = html || '';
        return el;
      },
      onReturnToRoom: () => this._handleReturnToRoomClick()
    };

    this._showScreen('game');
    this.activeGameInstance = game.mount({ container, ctx });
  }

  _unmountGame() {
    if (this.activeGameInstance) {
      try {
        this.activeGameInstance.destroy?.();
      } catch (err) {
        console.error('Error destroying game:', err);
      }
      this.activeGameInstance = null;
    }
    this.activeGameDef = null;
    this.activeSessionMode = null;
    document.getElementById('gameScreen').innerHTML = '';
    document.getElementById('headerExtra').innerHTML = '';
    document.getElementById('brandIcon').textContent = '🎲';
    document.getElementById('brandTitle').textContent = 'Tabletop Hub';
  }

  _handleReturnToRoomClick() {
    if (this.activeSessionMode === 'online') {
      if (this.room.isHost) {
        this._unmountGame();
        this.room.returnToLobby();
        this._showScreen('lobby');
        this._renderOnlineLobby();
      } else {
        if (confirm('Leave the current online game and room?')) {
          this._unmountGame();
          this.room.leave({ resetUrl: true, clearSession: true, notify: true });
        }
      }
    } else {
      this._unmountGame();
      this._showScreen('lobby');
    }
  }

  _showScreen(which) {
    document.getElementById('lobbyScreen').classList.toggle('hidden', which !== 'lobby');
    document.getElementById('gameScreen').classList.toggle('hidden', which !== 'game');
    document.getElementById('menuBtn').classList.toggle('hidden', which !== 'game');
  }

  _updateRoomPill() {
    const pill = document.getElementById('roomPill');
    if (this.room.active) {
      const peerCount = this.room.getPeerCount();
      pill.textContent = `Room ${this.room.roomCode} (${peerCount + 1}) 📋`;
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
    }
  }

  async _copyInviteLink() {
    const url = new URL(window.location.href);
    if (this.room.roomCode) url.searchParams.set('room', this.room.roomCode);
    const ok = await copyToClipboard(url.toString());
    showToast(ok ? 'Invite link copied!' : `Room code: ${this.room.roomCode}`);
  }
}
