import { useContext } from 'react';
import { ScreenReadContext, ScreenDataContext, ScreenDataActionsContext } from './ScreenDataProvider.jsx';

export function useScreenData(key) {
  const store = useContext(ScreenDataContext);
  return store[key] ?? null;
}

export function useScreenDataRefetch() {
  const { refetch } = useContext(ScreenDataActionsContext);
  return refetch;
}

/** Unlike useScreenData, an explicit null is distinct from a missing answer. */
export function useScreenDataState(key) {
  const store = useContext(ScreenDataContext);
  const read = useContext(ScreenReadContext)[key];
  return { data: store[key], loading: Boolean(read?.loading), failed: Boolean(read?.failed) };
}
