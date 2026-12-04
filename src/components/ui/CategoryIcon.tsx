"use client";

import React from "react";
import {
  AlertCircle,
  ClipboardList,
  Layers,
  ShieldAlert,
  Tag,
} from "lucide-react";

interface CategoryIconProps {
  category: string;
  sensitive?: boolean;
  className?: string;
}

const ICON_PALETTE = [ClipboardList, Layers, Tag, AlertCircle] as const;

export function CategoryIcon({
  category,
  sensitive = false,
  className = "w-4 h-4 text-brand-500 shrink-0",
}: CategoryIconProps) {
  if (sensitive) {
    return <ShieldAlert className={className} aria-hidden="true" />;
  }

  const hash = (category || "")
    .split("")
    .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const Icon = ICON_PALETTE[hash % ICON_PALETTE.length];
  return <Icon className={className} aria-hidden="true" />;
}
