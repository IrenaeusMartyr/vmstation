// The ticker's view of the round, as the game modes read it. Kept apart from the modes themselves so that the
// ticker can bind it without loading every mode.

/** The ticker's view of the round that the modes read */
export interface RoundState {
  /** SSticker.setup_done */
  readonly setupDone: boolean;
  /** SSticker.current_state == GAME_STATE_SETTING_UP */
  settingUp(): boolean;
  /** SSticker.IsRoundInProgress() */
  roundInProgress(): boolean;
  /** GLOB.joined_player_list: everyone who joined this round */
  readonly joinedPlayers: ReadonlySet<string>;
  /** SSticker.round_start_time, in milliseconds */
  roundStartTime(): number;
  /** SSticker.force_ending: an admin ended the round */
  forceEnding(): boolean;
  /** SSticker.mode.station_was_nuked */
  stationWasNuked(): boolean;
}

let roundState: RoundState = {
  setupDone: false,
  settingUp: () => false,
  roundInProgress: () => false,
  joinedPlayers: new Set(),
  roundStartTime: () => 0,
  forceEnding: () => false,
  stationWasNuked: () => false,
};

/** Called once by the ticker so the modes can see the round without importing it */
export function bindRoundState(state: RoundState): void {
  roundState = state;
}

/** The round as the ticker last bound it */
export function currentRoundState(): RoundState {
  return roundState;
}

/** SSticker.current_state == GAME_STATE_SETTING_UP */
export function roundSettingUp(): boolean {
  return roundState.settingUp();
}

/** SSticker.IsRoundInProgress() */
export function roundInProgress(): boolean {
  return roundState.roundInProgress();
}

/** SSticker.round_start_time */
export function roundStartTime(): number {
  return roundState.roundStartTime();
}

/** GLOB.joined_player_list.len */
export function joinedPlayerCount(): number {
  return roundState.joinedPlayers.size;
}
