"use client"

import { useState } from "react"

import Logo from "@/components/logo"

/** A company's logo, or the TACET logo when it has none or it cannot be loaded. The name is always written beside it. */
export default function CompanyLogo({ url, size = 24, className = "" }: { url?: string | null; size?: number; className?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  if (!url || failedUrl === url) return <Logo size={size} decorative className={`shrink-0 ${className}`} />
  return (
    // eslint-disable-next-line @next/next/no-img-element -- served to signed-in users only, which the image optimiser cannot be
    <img
      src={url}
      alt=""
      width={size}
      height={size}
      onError={() => setFailedUrl(url)}
      className={`shrink-0 rounded object-contain ${className}`}
      style={{ width: size, height: size }}
    />
  )
}
