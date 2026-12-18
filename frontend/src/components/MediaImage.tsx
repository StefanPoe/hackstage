import { useEffect, useState } from "react";
import { apiFetch } from "../lib/auth";

export function MediaImage({ url, alt, className }: { url?: string | null; alt: string; className?: string }) {
  const [blob, setBlob] = useState<string>();
  useEffect(() => {
    setBlob(undefined);
    // Never attach bearer credentials to third-party URLs.
    if (!url || !/^\/media\/(evidence|logos)\/[\w.-]+$/.test(url)) return;
    const controller = new AbortController();
    let src: string | undefined;
    apiFetch(url, { signal: controller.signal }).then(async res => {
      if (!res.ok) return;
      const image = await res.blob();
      if (!controller.signal.aborted) setBlob(src = URL.createObjectURL(image));
    }).catch(() => undefined);
    return () => { controller.abort(); if (src) URL.revokeObjectURL(src); };
  }, [url]);
  return blob ? <img src={blob} alt={alt} draggable={false} className={className} /> : <span className="text-sm text-muted">{alt}</span>;
}
