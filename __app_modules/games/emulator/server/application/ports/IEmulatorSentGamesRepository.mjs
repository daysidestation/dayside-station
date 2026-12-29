/**
 * The games sent to screens, kept across a backend restart so the running
 * game's next save is not refused.
 *
 * Shape: the grants of `sentGames.mjs`, in the order they were sent. A store
 * that was never written reads as an empty list; a damaged one throws.
 */
export class IEmulatorSentGamesRepository {
  read() { throw new Error('IEmulatorSentGamesRepository.read not implemented'); }
  write(_grants) { throw new Error('IEmulatorSentGamesRepository.write not implemented'); }
}

export default IEmulatorSentGamesRepository;
