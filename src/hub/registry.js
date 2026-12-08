import regenwormen from '../games/regenwormen/index.js';
import liarsDice from '../games/liars-dice/index.js';

/**
 * Game Registry.
 * To add a new game (e.g. Wavelength):
 *   1. Create `src/games/<game-id>/index.js` implementing the game module interface
 *   2. Import it here and add it to the GAMES array.
 */
export const GAMES = [
  regenwormen,
  liarsDice
];

export function getGameById(id) {
  return GAMES.find((g) => g.id === id) || GAMES[0];
}
