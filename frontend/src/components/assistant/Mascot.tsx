"use client";

import type { Mood } from "@/lib/pagecontext";

/**
 * Revi, the revenue assistant mascot: a rounded "coin-bot" drawn in SVG and animated with CSS
 * (see .revi-* rules in globals.scss). Moods change the eyes, mouth and antenna light.
 */
export function Mascot({ mood = "idle", size = 56, className = "" }: { mood?: Mood; size?: number; className?: string }) {
  return (
    <svg className={`revi revi--${mood} ${className}`} width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={`Revi, the revenue assistant (${mood})`}>
      <defs>
        <linearGradient id="revi-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4589ff" />
          <stop offset="1" stopColor="#0f62fe" />
        </linearGradient>
        <linearGradient id="revi-face" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4f4f4" />
          <stop offset="1" stopColor="#e0e0e0" />
        </linearGradient>
      </defs>
      <g className="revi__shadow">
        <ellipse cx="60" cy="112" rx="26" ry="4" fill="#161616" opacity="0.15" />
      </g>
      <g className="revi__body">
        {/* antenna */}
        <line x1="60" y1="18" x2="60" y2="6" stroke="#161616" strokeWidth="3" strokeLinecap="round" />
        <circle className="revi__light" cx="60" cy="6" r="5" fill="#42be65" />
        {/* head */}
        <rect x="22" y="18" width="76" height="62" rx="22" fill="url(#revi-body)" />
        <rect x="31" y="27" width="58" height="42" rx="14" fill="url(#revi-face)" />
        {/* eyes */}
        <g className="revi__eyes">
          <g className="revi__eye revi__eye--l">
            <circle cx="48" cy="46" r="6.5" fill="#161616" />
            <circle cx="50" cy="44" r="2" fill="#fff" />
          </g>
          <g className="revi__eye revi__eye--r">
            <circle cx="72" cy="46" r="6.5" fill="#161616" />
            <circle cx="74" cy="44" r="2" fill="#fff" />
          </g>
          {/* brows (concerned) */}
          <path className="revi__brow revi__brow--l" d="M41 37 L54 40" stroke="#161616" strokeWidth="2.5" strokeLinecap="round" />
          <path className="revi__brow revi__brow--r" d="M79 37 L66 40" stroke="#161616" strokeWidth="2.5" strokeLinecap="round" />
        </g>
        {/* mouth */}
        <path className="revi__mouth revi__mouth--smile" d="M50 58 Q60 66 70 58" fill="none" stroke="#161616" strokeWidth="3" strokeLinecap="round" />
        <path className="revi__mouth revi__mouth--flat" d="M51 60 L69 60" fill="none" stroke="#161616" strokeWidth="3" strokeLinecap="round" />
        <ellipse className="revi__mouth revi__mouth--talk" cx="60" cy="60" rx="6" ry="4" fill="#161616" />
        {/* body / coin */}
        <rect x="36" y="82" width="48" height="22" rx="10" fill="#161616" />
        <circle cx="60" cy="93" r="7" fill="#f1c21b" />
        <text x="60" y="96.5" textAnchor="middle" fontFamily="IBM Plex Sans, Arial" fontWeight="700" fontSize="9" fill="#161616">$</text>
        {/* arms */}
        <g className="revi__arm revi__arm--l">
          <rect x="18" y="84" width="16" height="7" rx="3.5" fill="#0f62fe" />
        </g>
        <g className="revi__arm revi__arm--r">
          <rect x="86" y="84" width="16" height="7" rx="3.5" fill="#0f62fe" />
        </g>
      </g>
      {/* thinking dots */}
      <g className="revi__dots">
        <circle cx="94" cy="20" r="3" fill="#8a3ffc" />
        <circle cx="104" cy="14" r="4" fill="#8a3ffc" />
        <circle cx="114" cy="6" r="5" fill="#8a3ffc" />
      </g>
    </svg>
  );
}
