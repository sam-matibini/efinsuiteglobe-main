import { useEffect, useState } from 'react';
import { logoWithoutBackground } from '@/lib/print/logoBackground';

/** The logo with its solid background removed (falls back to the original while processing or on failure). */
export function useLogoWithoutBackground(src: string | null | undefined): string | null {
  const [clean, setClean] = useState<string | null>(src ?? null);
  useEffect(() => {
    let alive = true;
    setClean(src ?? null);
    if (src) {
      logoWithoutBackground(src).then((out) => {
        if (alive) setClean(out);
      });
    }
    return () => {
      alive = false;
    };
  }, [src]);
  return clean;
}
