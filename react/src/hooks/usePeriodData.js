import { useEffect, useState } from "react";
import { api } from "../api/client";

// Loads `path` whenever it changes. The previous answer stays available while
// the next one loads (so the page doesn't collapse and jump), and an answer
// that arrives after the path has moved on is dropped.
export function usePeriodData(path, refreshKey = 0) {
  const [state, setState] = useState({ path: null, refreshKey: null, data: null, error: null });

  useEffect(() => {
    if (!path) return undefined;
    let stale = false;
    api
      .get(path)
      .then((data) => !stale && setState({ path, refreshKey, data, error: null }))
      .catch((error) => !stale && setState((previous) => ({ ...previous, path, refreshKey, error })));
    return () => {
      stale = true;
    };
  }, [path, refreshKey]);

  return {
    data: path ? state.data : null,
    error: state.error,
    loading: Boolean(path) && (state.path !== path || state.refreshKey !== refreshKey),
  };
}
