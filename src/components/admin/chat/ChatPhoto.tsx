import { useState } from "react";
import { Icons, cx } from "@/components/ui";

/** The person's own profile picture, or the first letter of their name while there is none. */
export function ChatPhoto({ photo, name, size, className }: { photo: string; name: string; size: number; className?: string }) {
  const [failed, setFailed] = useState("");
  const shown = photo && failed !== photo;
  return (
    <span aria-hidden="true" style={{ width: size, height: size }} className={cx("flex shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-bold", className)}>
      {shown
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photo} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(photo)} className="h-full w-full object-cover" />
        : name ? name.replace(/^@/, "").slice(0, 1).toUpperCase() : <Icons.user size={Math.round(size * 0.45)} />}
    </span>
  );
}
