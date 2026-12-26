/** Each board owns its recovery; retain the original key only for the legacy board. */
export function recoveryFor(sessionId, boardId = 'default', storage = localStorage) {
  const key = boardId === 'default'
    ? `dsh-whiteboard:recovery:${sessionId}`
    : `dsh-whiteboard:recovery-v2:${JSON.stringify([sessionId, boardId])}`;
  let known = null;
  return {
    load() {
      const raw = storage.getItem(key);
      const value = JSON.parse(raw ?? 'null');
      if (value && (value.base?.sessionId !== sessionId || (value.base?.boardId ?? 'default') !== boardId)) {
        throw new Error('Recovery belongs to a different whiteboard');
      }
      known = raw;
      return value;
    },
    save(value) {
      const raw = JSON.stringify(value);
      storage.setItem(key, raw);
      known = raw;
    },
    clear() {
      // A second view may have backed up other edits since our last save.
      if (known != null && storage.getItem(key) === known) storage.removeItem(key);
      known = null;
    },
  };
}
