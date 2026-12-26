import React, { useEffect, useState } from 'react';
import { bridgePaths } from './bridge-paint.mjs';

// Subscribe independently: repainting a view decoration must not drive the
// parent -> Excalidraw -> onChange -> save cycle. Pan/zoom reuse geometry.
export function BridgeOverlay({ api }) {
  const [view, setView] = useState(null);
  useEffect(() => {
    let frame, signature, paths;
    function paint() {
      frame = null;
      const state = api.getAppState();
      // Don't flash every unrelated crossing off and back on during a drag.
      const elements = api.getSceneElements().filter(e => e.id !== state.newElement?.id);
      const key = JSON.stringify([state.viewBackgroundColor, elements.map(e => [e.id, e.version, e.versionNonce])]);
      if (signature !== key) {
        signature = key;
        paths = bridgePaths(elements, state.viewBackgroundColor);
      }
      const zoom = state.zoom?.value ?? 1;
      const transform = `translate(${(state.scrollX ?? 0) * zoom} ${(state.scrollY ?? 0) * zoom}) scale(${zoom})`;
      const dark = state.theme === 'dark';
      setView(old => !paths.length ? null : old?.paths === paths && old.transform === transform && old.dark === dark ? old : { paths, transform, dark });
    }
    paint();
    const stop = api.onChange?.(() => { frame ??= requestAnimationFrame(paint); });
    return () => { stop?.(); if (frame != null) cancelAnimationFrame(frame); };
  }, [api]);
  if (!view) return null;
  return <svg className="dsh-wb-bridges" aria-hidden="true" style={{ filter: view.dark ? 'invert(93%) hue-rotate(180deg)' : 'none' }}>
    <g transform={view.transform} fill="none" strokeLinecap="butt">
      {view.paths.map((path, i) => <path key={i} {...path} />)}
    </g>
  </svg>;
}
