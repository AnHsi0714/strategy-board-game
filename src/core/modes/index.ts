import type { GameState } from '../state';
import type { GameMode } from './mode';
import { annihilationMode } from './annihilation';
import { ctfMode } from './ctf';

export function gameModeOf(id: GameState['modeId']): GameMode {
  return id === 'ctf' ? ctfMode : annihilationMode;
}
