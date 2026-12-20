import React, { createContext, useContext, useEffect, useState } from 'react';
export const DraftAssets = createContext(null);
export function DraftMedia({ as: Tag, src, ...props }) {
  const context = useContext(DraftAssets);
  const [asset, setAsset] = useState(null);
  const load = context?.load,
    id = context?.id;
  const scoped = load && /^\/api\/v1\/learning\/images\/(?:voice\/)?[a-f0-9]{40}$/.test(src);
  useEffect(() => {
    if (!scoped) return;
    let live = true,
      url;
    load(src, id)
      .then((blob) => {
        if (live) {
          url = URL.createObjectURL(blob);
          setAsset({ src, url, id });
        }
      })
      .catch(() => {
        if (live) setAsset({ src, id, error: true });
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [load, id, src, scoped]);
  if (!scoped) return <Tag src={src} {...props} />;
  if (asset?.src !== src || asset.id !== id) return <small>Loading media…</small>;
  if (asset.error)
    return <small role="alert">Media unavailable. Reopen the draft or replace this attachment.</small>;
  return <Tag src={asset.url} {...props} />;
}
