import { useDispatch } from '../cast/useDispatch.js';
import { useSessionController } from '../controller/useSessionController.js';
import { useUrlCommand } from './useUrlCommand.js';

/** Runs the command a link carries. It stands inside DispatchProvider, where a failed one can say so. */
export function UrlCommand() {
  const { controller } = useSessionController('local');
  const { recordLocal } = useDispatch();
  useUrlCommand(controller, { recordLocal });
  return null;
}
