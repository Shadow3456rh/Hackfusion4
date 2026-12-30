"use client";

import React, { useState } from "react";

interface UserAvatarProps {
  name: string;
  initial: string;
  avatarUrl?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "w-9 h-9 text-sm",
  md: "w-12 h-12 text-base",
  lg: "w-16 h-16 sm:w-20 sm:h-20 text-xl sm:text-2xl",
};

export function UserAvatar({
  name,
  initial,
  avatarUrl,
  size = "sm",
  className = "",
}: UserAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = Boolean(avatarUrl && !imgFailed);

  return (
    <div
      className={`relative rounded-full overflow-hidden shrink-0 flex items-center justify-center font-semibold select-none ${
        SIZE_CLASSES[size]
      } ${
        showImage
          ? "bg-orange-50"
          : "bg-gradient-to-br from-gray-900 to-gray-800 text-white"
      } ${className}`}
    >
      {showImage ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={avatarUrl!}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{initial}</span>
      )}
    </div>
  );
}
