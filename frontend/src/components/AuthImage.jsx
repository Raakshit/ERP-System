import { useEffect, useState } from "react";
import api, { API_BASE } from "@/lib/api";

/**
 * Fetches storage-backed file via the authenticated backend and displays as blob.
 * Used for component photos etc. that require auth.
 */
export default function AuthImage({ path, alt = "", className = "", fallback = null }) {
  const [src, setSrc] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!path) {
      setSrc(null);
      return;
    }
    let url = null;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get(`/files/${path}`, { responseType: "blob" });
        if (cancelled) return;
        url = URL.createObjectURL(res.data);
        setSrc(url);
      } catch (e) {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);

  if (!path || error) return fallback;
  if (!src)
    return (
      <div className={`${className} bg-slate-100 dark:bg-slate-800 animate-pulse`} />
    );
  return <img src={src} alt={alt} className={className} />;
}
