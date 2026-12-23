"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowUpRight, Check, Mic, Trash2 } from "lucide-react";
import styles from "./HeroSection.module.css";

function Crosshair({ className = "" }: { className?: string }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 11 11"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path d="M5.5 0V11M0 5.5H11" stroke="currentColor" strokeWidth="1" />
    </svg>
  );
}

export function CitySkylineBackdrop({
  variant = "light",
  idPrefix = "",
}: {
  variant?: "light" | "dark";
  idPrefix?: string;
}) {
  const isDark = variant === "dark";
  const farTop = isDark ? "#334155" : "#BACCD5";
  const farMid = isDark ? "#1E293B" : "#C8D7DE";
  const farEnd = isDark ? "#0F172A" : "#EDF3F4";
  const midTop = isDark ? "#475569" : "#AEC2CC";
  const midMid = isDark ? "#1E293B" : "#C2D2DA";
  const lineTop = isDark ? "#64748B" : "#9AB1BC";
  const lineMid = isDark ? "#334155" : "#B8C9D0";
  const windowFill = isDark ? "#0F172A" : "#EDF3F4";
  const uid = `${isDark ? "dark" : "light"}${idPrefix}`;

  return (
    <svg
      viewBox="0 0 980 340"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={isDark ? "w-full h-full block" : `w-full h-auto ${styles.skylineDrift}`}
      preserveAspectRatio="xMidYMax meet"
      style={
        isDark
          ? undefined
          : {
              maskImage:
                "linear-gradient(to bottom, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.8) 54%, rgba(0,0,0,0.28) 80%, rgba(0,0,0,0) 100%)",
              WebkitMaskImage:
                "linear-gradient(to bottom, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.8) 54%, rgba(0,0,0,0.28) 80%, rgba(0,0,0,0) 100%)",
            }
      }
    >
      <defs>
        <linearGradient id={`skylineFar-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={farTop} stopOpacity={isDark ? "0.48" : "0.48"} />
          <stop offset="68%" stopColor={farMid} stopOpacity={isDark ? "0.34" : "0.3"} />
          <stop offset="100%" stopColor={farEnd} stopOpacity={isDark ? "0.28" : "0"} />
        </linearGradient>
        <linearGradient id={`skylineMid-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={midTop} stopOpacity={isDark ? "0.46" : "0.52"} />
          <stop offset="65%" stopColor={midMid} stopOpacity={isDark ? "0.32" : "0.32"} />
          <stop offset="100%" stopColor={farEnd} stopOpacity={isDark ? "0.26" : "0"} />
        </linearGradient>
        <linearGradient id={`skylineLine-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={lineTop} stopOpacity={isDark ? "0.28" : "0.35"} />
          <stop offset="80%" stopColor={lineMid} stopOpacity={isDark ? "0.14" : "0.12"} />
          <stop offset="100%" stopColor={farEnd} stopOpacity={isDark ? "0.1" : "0"} />
        </linearGradient>
      </defs>

      {/* Layer A: Far atmospheric towers with stepped crowns, spires & cornices */}
      <g fill={`url(#skylineFar-${uid})`}>
        {/* Left far cluster */}
        <path d="M10 340V192H22V178H48V192H64V340Z" />
        <path d="M74 340V128H88V110H108V94H114V110H126V128H140V340Z" />
        <path d="M150 340V172H164V162H192V172H204V340Z" />
        <path d="M214 340V92H224V70H234V42H238V70H248V92H258V340Z" />
        <path d="M268 340V146H282V132H316V146H328V340Z" />
        <path d="M338 340V116H354V104H388V116H400V340Z" />

        {/* Central subtle civic dome silhouette echoing municipal heritage */}
        <path d="M412 340V166H438V154H454C454 128 474 114 494 114C514 114 534 128 534 154H550V166H576V340Z" />
        <rect x="492" y="96" width="4" height="20" />

        {/* Right far high-rise cluster */}
        <path d="M588 340V148H602V136H638V148H652V340Z" />
        <path d="M664 340V98H676V82H704V68H714V82H726V98H738V340Z" />
        <path d="M750 340V162H764V146H796V162H810V340Z" />
        <path d="M820 340V76H834V56H864V38H870V20H874V38H884V56H898V76H912V340Z" />
        <path d="M922 340V168H934V156H968V340Z" />
      </g>

      {/* Layer B: Mid-depth detailed architectural blocks */}
      <g fill={`url(#skylineMid-${uid})`}>
        {/* Left stepped residential tower + rooftop tank */}
        <rect x="34" y="182" width="46" height="158" rx="1" />
        <rect x="42" y="168" width="16" height="14" rx="1" />
        <rect x="64" y="174" width="10" height="8" rx="1" />

        {/* Left mid office block */}
        <rect x="118" y="138" width="54" height="202" rx="1" />
        <rect x="128" y="124" width="34" height="14" rx="1" />
        <rect x="142" y="106" width="2" height="18" />

        {/* Left-center terrace building */}
        <rect x="206" y="168" width="58" height="172" rx="1" />
        <rect x="218" y="158" width="34" height="10" rx="1" />

        {/* Right-center tower with crown */}
        <rect x="606" y="122" width="56" height="218" rx="1" />
        <rect x="616" y="106" width="36" height="16" rx="1" />
        <rect x="626" y="96" width="16" height="10" rx="1" />

        {/* Right heritage-modern block */}
        <rect x="708" y="134" width="60" height="206" rx="1" />
        <rect x="720" y="122" width="36" height="12" rx="1" />
        <rect x="774" y="176" width="38" height="164" rx="1" />

        {/* Far-right slender glass tower */}
        <rect x="836" y="88" width="64" height="252" rx="1" />
        <rect x="848" y="72" width="40" height="16" rx="1" />
        <rect x="862" y="54" width="12" height="18" rx="1" />
        <rect x="910" y="154" width="48" height="186" rx="1" />
      </g>

      {/* Architectural cornice lines & curtain-wall mullions */}
      <g stroke={`url(#skylineLine-${uid})`} strokeWidth="1">
        <line x1="118" y1="138" x2="172" y2="138" />
        <line x1="132" y1="138" x2="132" y2="290" />
        <line x1="145" y1="138" x2="145" y2="290" />
        <line x1="158" y1="138" x2="158" y2="290" />

        <line x1="606" y1="122" x2="662" y2="122" />
        <line x1="620" y1="122" x2="620" y2="295" />
        <line x1="634" y1="122" x2="634" y2="295" />
        <line x1="648" y1="122" x2="648" y2="295" />

        <line x1="836" y1="88" x2="900" y2="88" />
        <line x1="852" y1="88" x2="852" y2="295" />
        <line x1="868" y1="88" x2="868" y2="295" />
        <line x1="884" y1="88" x2="884" y2="295" />

        <line x1="708" y1="156" x2="768" y2="156" />
        <line x1="708" y1="184" x2="768" y2="184" />
        <line x1="708" y1="212" x2="768" y2="212" />
      </g>

      {/* Crisp muted window grids fading out downward */}
      <g fill={windowFill} opacity={isDark ? "0.45" : "0.52"}>
        {[150, 166, 182, 198, 214, 230].map((y) => (
          <React.Fragment key={`m1-${y}`}>
            <rect x="125" y={y} width="6" height="9" rx="0.8" />
            <rect x="137" y={y} width="6" height="9" rx="0.8" />
            <rect x="149" y={y} width="6" height="9" rx="0.8" />
            <rect x="160" y={y} width="6" height="9" rx="0.8" />
          </React.Fragment>
        ))}
        {[196, 212, 228, 244].map((y) => (
          <React.Fragment key={`m0-${y}`}>
            <rect x="42" y={y} width="7" height="9" rx="0.8" />
            <rect x="54" y={y} width="7" height="9" rx="0.8" />
            <rect x="66" y={y} width="7" height="9" rx="0.8" />
          </React.Fragment>
        ))}
        {[136, 154, 172, 190, 208, 226, 244].map((y) => (
          <React.Fragment key={`r1-${y}`}>
            <rect x="614" y={y} width="7" height="10" rx="0.8" />
            <rect x="626" y={y} width="7" height="10" rx="0.8" />
            <rect x="638" y={y} width="7" height="10" rx="0.8" />
            <rect x="650" y={y} width="6" height="10" rx="0.8" />
          </React.Fragment>
        ))}
        {[148, 166, 184, 202, 220, 238].map((y) => (
          <React.Fragment key={`r2-${y}`}>
            <rect x="716" y={y} width="8" height="9" rx="0.8" />
            <rect x="729" y={y} width="8" height="9" rx="0.8" />
            <rect x="742" y={y} width="8" height="9" rx="0.8" />
            <rect x="755" y={y} width="7" height="9" rx="0.8" />
          </React.Fragment>
        ))}
        {[104, 122, 140, 158, 176, 194, 212, 230, 248].map((y) => (
          <React.Fragment key={`r3-${y}`}>
            <rect x="844" y={y} width="8" height="10" rx="0.8" />
            <rect x="857" y={y} width="8" height="10" rx="0.8" />
            <rect x="870" y={y} width="8" height="10" rx="0.8" />
            <rect x="883" y={y} width="8" height="10" rx="0.8" />
          </React.Fragment>
        ))}
        {[168, 186, 204, 222, 240].map((y) => (
          <React.Fragment key={`r4-${y}`}>
            <rect x="918" y={y} width="7" height="9" rx="0.8" />
            <rect x="930" y={y} width="7" height="9" rx="0.8" />
            <rect x="942" y={y} width="7" height="9" rx="0.8" />
          </React.Fragment>
        ))}
      </g>
    </svg>
  );
}

export function FooterCitySkyline() {
  // Panoramic viewBox (1680x185, ratio ~9.08) matches full-width footer bar (~1440x168)
  // with 3 depth layers, civic heritage dome, solar roofs, antennas, arches, trees & warm lit windows.
  const farBuildings = [
    "M0 185V112H36V96H68V112H96V185Z",
    "M88 185V76H110V60H140V46H148V60H168V76H188V185Z",
    "M176 185V106H212V94H250V106H272V185Z",
    "M262 185V58H278V40H292V18H296V40H310V58H326V185Z",
    "M318 185V96H342V84H388V96H412V185Z",
    "M402 185V78H428V66H466V78H486V185Z",
    "M478 185V104H506V92H546V104H574V185Z",
    "M564 185V68H586V52H620V38H626V52H644V68H664V185Z",
    "M656 185V98H694V86H734V98H764V185Z",
    // Central civic dome silhouette echoing the hero municipal building
    "M756 185V96H792V84H812C812 58 830 44 852 44C874 44 892 58 892 84H912V96H948V185Z",
    "M940 185V106H976V92H1016V106H1046V185Z",
    "M1038 185V62H1058V46H1094V32H1100V46H1120V62H1142V185Z",
    "M1134 185V92H1164V80H1208V92H1236V185Z",
    "M1228 185V74H1250V58H1284V74H1312V185Z",
    "M1304 185V104H1338V90H1380V104H1412V185Z",
    "M1402 185V52H1420V34H1452V20H1458V34H1472V52H1494V185Z",
    "M1486 185V94H1522V80H1568V94H1602V185Z",
    "M1592 185V76H1618V62H1654V76H1680V185Z",
  ];

  const midBlocks = [
    { x: 14, y: 122, w: 66, h: 63, tank: true },
    { x: 122, y: 88, w: 70, h: 97, crown: true, beacon: true },
    { x: 222, y: 112, w: 72, h: 73, solar: true },
    { x: 332, y: 82, w: 72, h: 103, crown: true, antenna: true },
    { x: 436, y: 108, w: 72, h: 77, cornice: true },
    { x: 528, y: 92, w: 66, h: 93, tank: true },
    { x: 630, y: 114, w: 74, h: 71, solar: true },
    { x: 724, y: 120, w: 60, h: 65, cornice: true },
    { x: 902, y: 118, w: 62, h: 67, cornice: true },
    { x: 984, y: 86, w: 70, h: 99, crown: true, antenna: true },
    { x: 1082, y: 108, w: 76, h: 77, solar: true },
    { x: 1178, y: 80, w: 68, h: 105, tank: true, beacon: true },
    { x: 1270, y: 106, w: 70, h: 79, cornice: true },
    { x: 1362, y: 90, w: 72, h: 95, crown: true, antenna: true },
    { x: 1456, y: 114, w: 68, h: 71, solar: true },
    { x: 1546, y: 88, w: 72, h: 97, crown: true },
    { x: 1628, y: 118, w: 52, h: 67, cornice: true },
  ];

  // Low foreground civic streetscape (small roofs & miniature rounded trees)
  const foreBlocks = [
    { x: 68, y: 152, w: 48, h: 33 },
    { x: 292, y: 148, w: 38, h: 37 },
    { x: 500, y: 150, w: 42, h: 35 },
    { x: 696, y: 146, w: 44, h: 39 },
    { x: 952, y: 148, w: 40, h: 37 },
    { x: 1144, y: 152, w: 44, h: 33 },
    { x: 1336, y: 148, w: 42, h: 37 },
    { x: 1518, y: 150, w: 38, h: 35 },
  ];

  const trees = [
    98, 204, 314, 418, 514, 612, 710, 774, 926, 970, 1068, 1162, 1256, 1348, 1444, 1532, 1618,
  ];

  // Warm subtle amber/orange lit office windows (echoing hero diorama lights)
  const litWindows: Array<[number, number]> = [
    [138, 112], [164, 126], [348, 106], [374, 134], [544, 116],
    [828, 118], [848, 118], [868, 118], [1002, 110], [1028, 138],
    [1194, 104], [1220, 132], [1378, 114], [1564, 112], [1590, 140],
  ];

  return (
    <svg
      viewBox="0 0 1680 185"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="w-full h-full block"
      preserveAspectRatio="xMidYMax slice"
    >
      <defs>
        <linearGradient id="footerSkyFar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#334155" stopOpacity="0.54" />
          <stop offset="65%" stopColor="#1E293B" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0.34" />
        </linearGradient>
        <linearGradient id="footerSkyMid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#475569" stopOpacity="0.52" />
          <stop offset="65%" stopColor="#1E293B" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0.3" />
        </linearGradient>
        <linearGradient id="footerSkyFore" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1E293B" stopOpacity="0.92" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0.88" />
        </linearGradient>
        <linearGradient id="footerSkyLine" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#94A3B8" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#334155" stopOpacity="0.1" />
        </linearGradient>
      </defs>

      {/* Layer 1: Far continuous skyline with dome & spires */}
      <g fill="url(#footerSkyFar)">
        {farBuildings.map((d, i) => (
          <path key={`ff-${i}`} d={d} />
        ))}
        <rect x="850" y="24" width="3.5" height="22" />
        {/* Flag motif silhouette atop central civic dome */}
        <path d="M853.5 25H868V34H853.5Z" fill="#F97316" fillOpacity="0.32" />
        {/* Delicate dome ribs */}
        <path d="M852 44C844 56 840 70 840 84M852 44C860 56 864 70 864 84" stroke="#64748B" strokeOpacity="0.3" strokeWidth="1" />
      </g>

      {/* Central municipal arched colonnade windows */}
      <g fill="#0F172A" opacity="0.55">
        {[802, 818, 834, 850, 866, 882, 898].map((ax) => (
          <path key={`arch-${ax}`} d={`M${ax} 138V116C${ax} 112 ${ax + 9} 112 ${ax + 9} 116V138Z`} />
        ))}
      </g>
      <rect x="786" y="102" width="132" height="2" fill="#64748B" fillOpacity="0.28" />
      <rect x="786" y="142" width="132" height="2" fill="#64748B" fillOpacity="0.22" />

      {/* Layer 2: Mid architectural blocks with rooftop mechanicals, solar arrays & spires */}
      <g fill="url(#footerSkyMid)">
        {midBlocks.map((b, i) => (
          <React.Fragment key={`fm-${i}`}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="1" />
            {b.crown && (
              <>
                <rect x={b.x + 11} y={b.y - 10} width={b.w - 22} height={10} rx="1" />
                <rect x={b.x + 20} y={b.y - 16} width={b.w - 40} height={6} rx="0.8" />
              </>
            )}
            {b.antenna && (
              <rect x={b.x + b.w * 0.5 - 0.8} y={b.y - 30} width="1.6" height="16" fill="#64748B" fillOpacity="0.55" />
            )}
            {b.beacon && (
              <circle cx={b.x + b.w * 0.5} cy={b.crown ? b.y - 19 : b.y - 14} r="2" fill="#F97316" fillOpacity="0.65" />
            )}
            {b.tank && (
              <>
                <rect x={b.x + 10} y={b.y - 11} width="16" height="11" rx="1" />
                <rect x={b.x + 32} y={b.y - 7} width="11" height={7} rx="1" />
              </>
            )}
            {b.solar && (
              <path
                d={`M${b.x + 10} ${b.y}L${b.x + 18} ${b.y - 8}H${b.x + b.w - 14}L${b.x + b.w - 6} ${b.y}Z`}
                fill="#334155"
                fillOpacity="0.68"
                stroke="#64748B"
                strokeOpacity="0.3"
                strokeWidth="0.8"
              />
            )}
          </React.Fragment>
        ))}
      </g>

      {/* Architectural cornices, band ledges & curtain-wall mullions */}
      <g stroke="url(#footerSkyLine)" strokeWidth="1">
        {midBlocks.map((b, i) => (
          <React.Fragment key={`fl-${i}`}>
            <line x1={b.x} y1={b.y} x2={b.x + b.w} y2={b.y} />
            <line x1={b.x + b.w * 0.25} y1={b.y} x2={b.x + b.w * 0.25} y2={185} />
            <line x1={b.x + b.w * 0.5} y1={b.y} x2={b.x + b.w * 0.5} y2={185} />
            <line x1={b.x + b.w * 0.75} y1={b.y} x2={b.x + b.w * 0.75} y2={185} />
            {b.cornice && (
              <>
                <line x1={b.x - 2} y1={b.y + 18} x2={b.x + b.w + 2} y2={b.y + 18} />
                <line x1={b.x - 2} y1={b.y + 38} x2={b.x + b.w + 2} y2={b.y + 38} />
              </>
            )}
          </React.Fragment>
        ))}
      </g>

      {/* Crisp muted window grids across mid towers */}
      <g fill="#0F172A" opacity="0.52">
        {midBlocks.map((b, i) => {
          const rows = [b.y + 10, b.y + 23, b.y + 36, b.y + 49, b.y + 62];
          return rows
            .filter((ry) => ry < 174)
            .map((ry, ri) => (
              <React.Fragment key={`fw-${i}-${ri}`}>
                <rect x={b.x + 7} y={ry} width="7" height="7" rx="0.8" />
                <rect x={b.x + 20} y={ry} width="7" height="7" rx="0.8" />
                <rect x={b.x + 33} y={ry} width="7" height="7" rx="0.8" />
                {b.w >= 62 && <rect x={b.x + 46} y={ry} width="7" height="7" rx="0.8" />}
                {b.w >= 72 && <rect x={b.x + 58} y={ry} width="7" height="7" rx="0.8" />}
              </React.Fragment>
            ));
        })}
      </g>

      {/* Subtle warm amber/orange lit office windows */}
      <g fill="#F97316" opacity="0.28">
        {litWindows.map(([wx, wy], i) => (
          <rect key={`lw-${i}`} x={wx} y={wy} width="7" height="7" rx="0.8" />
        ))}
      </g>

      {/* Layer 3: Foreground low civic blocks & street-level tree canopies */}
      <g fill="url(#footerSkyFore)">
        {foreBlocks.map((fb, i) => (
          <React.Fragment key={`fb-${i}`}>
            <rect x={fb.x} y={fb.y} width={fb.w} height={fb.h} rx="1" />
            <rect x={fb.x - 2} y={fb.y} width={fb.w + 4} height="2.5" fill="#475569" fillOpacity="0.32" />
            <rect x={fb.x + 8} y={fb.y + 10} width="6" height="8" rx="0.6" fill="#0F172A" opacity="0.65" />
            <rect x={fb.x + 20} y={fb.y + 10} width="6" height="8" rx="0.6" fill="#0F172A" opacity="0.65" />
            {fb.w >= 40 && (
              <rect x={fb.x + 32} y={fb.y + 10} width="6" height="8" rx="0.6" fill="#0F172A" opacity="0.65" />
            )}
          </React.Fragment>
        ))}
      </g>

      {/* Subtle dark street tree silhouettes for civic scale */}
      <g fill="#1E293B" opacity="0.85">
        {trees.map((tx, i) => (
          <React.Fragment key={`tr-${i}`}>
            <circle cx={tx} cy={173} r={i % 2 === 0 ? 9 : 7.5} />
            <circle cx={tx + 8} cy={176} r={6} />
          </React.Fragment>
        ))}
      </g>

      {/* Subtle horizon streetlamp dots */}
      <g fill="#F97316" opacity="0.38">
        {[114, 304, 496, 704, 944, 1148, 1340, 1528].map((lx, i) => (
          <circle key={`sl-${i}`} cx={lx} cy="166" r="1.4" />
        ))}
      </g>
    </svg>
  );
}

function PerspectiveFloorGrid() {
  return (
    <div
      aria-hidden="true"
      className="relative w-full h-[260px] lg:h-[300px] overflow-hidden"
      style={{
        perspective: "820px",
        maskImage:
          "radial-gradient(ellipse 68% 62% at 52% 52%, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.45) 48%, rgba(0,0,0,0) 80%)",
        WebkitMaskImage:
          "radial-gradient(ellipse 68% 62% at 52% 52%, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.45) 48%, rgba(0,0,0,0) 80%)",
      }}
    >
      <div
        className="w-[155%] h-[230%] -ml-[27%] -mt-[26%]"
        style={{
          transform: "rotateX(69deg) rotateZ(-30deg)",
          transformOrigin: "center center",
          backgroundImage:
            "linear-gradient(to right, rgba(110,138,152,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(110,138,152,0.28) 1px, transparent 1px)",
          backgroundSize: "52px 52px",
        }}
      />
    </div>
  );
}

export function HeroSection() {
  const heroRef = useRef<HTMLElement | null>(null);
  const parallaxRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const targetOffset = useRef({ x: 0, y: 0 });
  const currentOffset = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const heroEl = heroRef.current;
    if (!heroEl || typeof window === "undefined") return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const desktopQuery = window.matchMedia("(min-width: 1024px)");
    if (motionQuery.matches || !desktopQuery.matches) return;

    const animate = () => {
      const dx = targetOffset.current.x - currentOffset.current.x;
      const dy = targetOffset.current.y - currentOffset.current.y;
      currentOffset.current.x += dx * 0.08;
      currentOffset.current.y += dy * 0.08;

      if (parallaxRef.current) {
        parallaxRef.current.style.transform = `translate3d(${currentOffset.current.x.toFixed(2)}px, ${currentOffset.current.y.toFixed(2)}px, 0)`;
      }

      if (Math.abs(dx) > 0.04 || Math.abs(dy) > 0.04) {
        rafRef.current = window.requestAnimationFrame(animate);
      } else {
        rafRef.current = null;
      }
    };

    const scheduleFrame = () => {
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(animate);
      }
    };

    const handleMove = (e: MouseEvent) => {
      const rect = heroEl.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      targetOffset.current = { x: nx * 16, y: ny * 10 };
      scheduleFrame();
    };

    const handleLeave = () => {
      targetOffset.current = { x: 0, y: 0 };
      scheduleFrame();
    };

    heroEl.addEventListener("mousemove", handleMove, { passive: true });
    heroEl.addEventListener("mouseleave", handleLeave);

    return () => {
      heroEl.removeEventListener("mousemove", handleMove);
      heroEl.removeEventListener("mouseleave", handleLeave);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  return (
    <section
      id="hero"
      ref={heroRef}
      aria-label="Civitas Lens Hero"
      className="relative z-10 w-full bg-[#EDF3F4] text-[#0B1525] overflow-x-clip overflow-y-hidden lg:min-h-[calc(100svh-4rem)] flex flex-col justify-between"
    >
      {/* Subtle architectural dot/grain texture */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 opacity-60 ${styles.heroTexture}`}
      />

      {/* Soft ambient vignette keeping center crisp and edges atmospheric */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_72%_44%,rgba(255,101,0,0.065),transparent_48%),radial-gradient(ellipse_at_15%_20%,rgba(255,255,255,0.55),transparent_55%)]"
      />

      {/* Far-left thin vertical measurement line (desktop architectural detail) */}
      <div
        aria-hidden="true"
        className="hidden xl:flex pointer-events-none absolute left-7 top-10 bottom-20 w-px flex-col items-center justify-between text-[#7A919C] z-20"
      >
        <Crosshair className="text-[#8DA2AC] shrink-0" />
        <div className="flex-1 w-px bg-[#B8C9D0]/75 my-2.5 flex flex-col items-center justify-center gap-16">
          <span className="w-2.5 h-px bg-[#9FB3BC]" />
          <span className="w-2.5 h-px bg-[#9FB3BC]" />
        </div>
        <Crosshair className="text-[#8DA2AC] shrink-0" />
      </div>

      {/* Right-side subtle architectural crosshairs */}
      <Crosshair className="hidden lg:block pointer-events-none absolute right-6 top-10 text-[#8DA2AC] z-20" />
      <Crosshair className="hidden lg:block pointer-events-none absolute right-[16%] top-[28%] text-[#9EB2BC]/80 z-10" />

      {/* Main Content Container */}
      <div className="relative z-10 flex-1 w-full max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-14 xl:pl-24 xl:pr-14 pt-10 pb-6 sm:pt-12 sm:pb-8 lg:pt-8 lg:pb-4 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-4 items-center">
          {/* LEFT COLUMN (~45%): Editorial Typography & CTAs */}
          <div className="lg:col-span-5 xl:col-span-5 relative z-20 flex flex-col justify-center">
            {/* Eyebrow */}
            <div
              className={`inline-flex items-center gap-3 mb-5 sm:mb-6 ${styles.reveal} ${styles.delay1}`}
            >
              <span className="w-6 h-[3px] rounded-full bg-[#FF6500] shrink-0" aria-hidden="true" />
              <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-[0.22em] text-[#475569]">
                A New Way To Be Heard
              </span>
            </div>

            {/* Oversized Three-Line Headline (strictly 3 lines) */}
            <h1 className="font-heading font-extrabold text-[clamp(2.55rem,4.95vw,4.55rem)] leading-[1.0] tracking-[-0.042em] text-[#0B1525]">
              <span className={`block whitespace-nowrap ${styles.reveal} ${styles.delay2}`}>
                Where every
              </span>
              <span className={`block whitespace-nowrap ${styles.reveal} ${styles.delay3}`}>
                voice shapes
              </span>
              <span
                className={`block whitespace-nowrap italic font-extrabold text-[#FF6500] pr-2 ${styles.reveal} ${styles.delay4}`}
              >
                the city.
              </span>
            </h1>

            {/* Subtitle */}
            <p
              className={`mt-6 sm:mt-7 font-body text-base sm:text-[1.125rem] leading-[1.58] text-[#475569] max-w-[26rem] ${styles.reveal} ${styles.delay5}`}
            >
              Report local civic issues in your own language.
              <br />
              Speak naturally — turn every voice into action.
            </p>

            {/* Call-to-Action Row */}
            <div
              className={`mt-7 sm:mt-9 flex flex-wrap items-center gap-x-6 gap-y-4 sm:gap-7 ${styles.reveal} ${styles.delay6}`}
            >
              <Link
                href="/report"
                prefetch={false}
                className="group inline-flex items-center gap-2.5 sm:gap-3 px-5 sm:px-7 py-3 sm:py-4 rounded-full bg-[#0B1525] hover:bg-[#132238] text-white text-sm sm:text-[15px] font-semibold shadow-[0_14px_30px_-10px_rgba(11,21,37,0.45)] hover:shadow-[0_18px_36px_-10px_rgba(11,21,37,0.58)] hover:-translate-y-0.5 active:translate-y-0 transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6500] focus-visible:ring-offset-2 focus-visible:ring-offset-[#EDF3F4] whitespace-nowrap"
              >
                <Mic className="w-4 h-4 text-[#FF6500] transition-transform duration-200 group-hover:scale-110" />
                <span>Report an issue</span>
                <ArrowUpRight className="w-4 h-4 text-white/85 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </Link>

              <a
                href="#process"
                className="group inline-flex items-center gap-1.5 text-sm sm:text-[15px] font-semibold text-[#0B1525] hover:text-[#FF6500] border-b border-[#0B1525]/35 hover:border-[#FF6500] pb-1 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6500] focus-visible:ring-offset-4 focus-visible:ring-offset-[#EDF3F4] whitespace-nowrap"
              >
                <span>See how it works</span>
                <ArrowUpRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </a>
            </div>
          </div>

          {/* RIGHT COLUMN (~55%): Layered Architectural Backdrop + Isometric 3D Diorama */}
          <div className="lg:col-span-7 xl:col-span-7 relative flex items-center justify-center lg:justify-end">
            <div
              className={`relative w-full max-w-[640px] lg:max-w-none lg:w-[116%] xl:w-[120%] lg:-mr-10 xl:-mr-14 ${styles.dioramaReveal}`}
            >
              {/* Layer 1: Faint Architectural City Skyline (independent backdrop, smoothly blended) */}
              <div
                aria-hidden="true"
                className="hidden sm:block pointer-events-none absolute -left-[12%] -right-[8%] top-[2%] z-0 opacity-90"
                style={{
                  maskImage:
                    "linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 14%, rgba(0,0,0,1) 88%, rgba(0,0,0,0) 100%)",
                  WebkitMaskImage:
                    "linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 14%, rgba(0,0,0,1) 88%, rgba(0,0,0,0) 100%)",
                }}
              >
                <CitySkylineBackdrop />
              </div>

              {/* Layer 2: Large Low-Opacity Concentric Circular Outlines centered behind mic */}
              <div
                aria-hidden="true"
                className="hidden sm:block pointer-events-none absolute left-[49.5%] top-[19%] -translate-x-1/2 -translate-y-1/2 z-0"
              >
                <div className="w-[460px] h-[460px] lg:w-[540px] lg:h-[540px] rounded-full border border-[#B8C9D0]/35" />
                <div className="absolute inset-[14%] rounded-full border border-[#B8C9D0]/35" />
              </div>

              {/* Layer 3: Subtle Angled Perspective Floor Grid beneath the diorama */}
              <div
                aria-hidden="true"
                className="hidden sm:block pointer-events-none absolute -left-[22%] -right-[16%] bottom-[-14%] z-0"
              >
                <PerspectiveFloorGrid />
              </div>

              {/* Interactive Parallax Stage (Desktop only) */}
              <div
                ref={parallaxRef}
                className="relative z-10 w-full aspect-[1116/760] will-change-transform"
              >
                {/* Soft Orange Radial Glow behind the floating microphone */}
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute left-[49.5%] top-[17.5%] w-[44%] aspect-square rounded-full bg-[radial-gradient(circle,rgba(255,101,0,0.22)_0%,rgba(255,101,0,0.09)_38%,rgba(255,101,0,0)_72%)] ${styles.micGlow}`}
                />

                {/* Animated Dotted Orange Orbital Path connecting civic locations */}
                <svg
                  viewBox="0 0 1116 760"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 w-full h-full z-10"
                >
                  <path
                    d="M 88 430 C 12 315, 290 250, 560 250 C 835 250, 1110 315, 1028 432"
                    stroke="#FF6500"
                    strokeWidth="2"
                    strokeOpacity="0.62"
                    strokeDasharray="6 8"
                    strokeLinecap="round"
                    className={styles.orbitPath}
                  />
                  <path
                    d="M 88 430 C 145 505, 315 545, 560 545 C 800 545, 970 505, 1028 432"
                    stroke="#FF6500"
                    strokeWidth="1.5"
                    strokeOpacity="0.22"
                    strokeDasharray="5 9"
                    strokeLinecap="round"
                    className={styles.orbitPath}
                  />
                </svg>

                {/* Isolated High-Res Isometric 3D Diorama (WebP with preserved alpha) */}
                <div className="absolute left-0 right-0 bottom-0 z-20">
                  <Image
                    src="/images/hero-diorama.webp"
                    alt="Isometric 3D miniature Indian city diorama featuring a municipal building, garbage collection truck, road maintenance excavator, drainage pipes, and voice-first reporting"
                    width={1116}
                    height={580}
                    priority
                    sizes="(max-width: 1023px) 100vw, 62vw"
                    className="w-full h-auto block object-contain select-none"
                  />
                </div>

                {/* Floating Circular Orange Microphone + Pulsating Sound Waves */}
                <div
                  aria-hidden="true"
                  className={`absolute left-[49.5%] top-[5%] z-30 flex items-center justify-center ${styles.micFloat}`}
                  style={{ width: "12.5%", aspectRatio: "1 / 1" }}
                >
                  {/* 3 Concentric Pulsating Sound Wave Rings */}
                  <span
                    className={`pointer-events-none absolute inset-[-18%] rounded-full border-[1.5px] border-[#FF6500]/55 bg-[#FF6500]/[0.04] ${styles.waveRing}`}
                  />
                  <span
                    className={`pointer-events-none absolute inset-[-18%] rounded-full border border-[#FF6500]/45 ${styles.waveRing} ${styles.waveRingDelay1}`}
                  />
                  <span
                    className={`pointer-events-none absolute inset-[-18%] rounded-full border border-[#FF6500]/35 ${styles.waveRing} ${styles.waveRingDelay2}`}
                  />

                  {/* Curved Left & Right Sound Wave Arcs */}
                  <svg
                    viewBox="0 0 180 96"
                    fill="none"
                    className="pointer-events-none absolute w-[195%] h-auto top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                  >
                    <g stroke="#FF6500" strokeLinecap="round" className={styles.micArcLeft}>
                      <path d="M 38 30 A 26 26 0 0 0 38 66" strokeWidth="4.5" strokeOpacity="0.9" />
                      <path d="M 24 20 A 42 42 0 0 0 24 76" strokeWidth="4" strokeOpacity="0.6" />
                    </g>
                    <g stroke="#FF6500" strokeLinecap="round" className={styles.micArcRight}>
                      <path d="M 142 30 A 26 26 0 0 1 142 66" strokeWidth="4.5" strokeOpacity="0.9" />
                      <path d="M 156 20 A 42 42 0 0 1 156 76" strokeWidth="4" strokeOpacity="0.6" />
                    </g>
                  </svg>

                  {/* Circular Orange Microphone Badge */}
                  <div className="relative w-full h-full rounded-full bg-gradient-to-b from-[#FF7A1F] to-[#FF5A00] border-2 border-white/80 shadow-[0_14px_34px_-6px_rgba(255,101,0,0.6),inset_0_2px_4px_rgba(255,255,255,0.45)] flex items-center justify-center">
                    <Mic className="w-[46%] h-[46%] text-white drop-shadow-xs" strokeWidth={2.4} />
                  </div>
                </div>

                {/* Left Floating Location Marker + "Issue reported" Pill */}
                <div
                  className={`absolute left-[29%] top-[25%] z-30 flex flex-col items-center pointer-events-none ${styles.pinFloatLeft}`}
                >
                  <div className="mb-1.5 sm:mb-2 inline-flex items-center gap-1.5 sm:gap-2 px-2 py-1 sm:px-3 sm:py-1.5 rounded-full bg-white/95 backdrop-blur-xs border border-[#DCE6EA] shadow-[0_12px_28px_-10px_rgba(11,21,37,0.22)] whitespace-nowrap">
                    <span className="w-5 h-5 sm:w-6 sm:h-6 rounded-md bg-[#FFF1E8] border border-[#FFD6BC] text-[#FF6500] flex items-center justify-center shrink-0">
                      <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" strokeWidth={2.2} />
                    </span>
                    <span className="text-[10px] sm:text-xs font-semibold text-[#0B1525] tracking-[-0.01em] pr-0.5">
                      Issue reported
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 32 42"
                    className="w-5 h-7 sm:w-7 sm:h-9 drop-shadow-[0_6px_12px_rgba(255,101,0,0.38)]"
                    aria-hidden="true"
                  >
                    <path
                      d="M16 1C7.716 1 1 7.716 1 16c0 10.6 15 24.5 15 24.5S31 26.6 31 16C31 7.716 24.284 1 16 1z"
                      fill="#FF6500"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                    />
                    <circle cx="16" cy="16" r="5.5" fill="#FFFFFF" />
                  </svg>
                </div>

                {/* Right Floating Location Marker + "Resolved" Pill */}
                <div
                  className={`absolute left-[79%] top-[25%] z-30 flex flex-col items-center pointer-events-none ${styles.pinFloatRight}`}
                >
                  <div className="mb-1.5 sm:mb-2 inline-flex items-center gap-1.5 sm:gap-2 px-2 py-1 sm:px-3 sm:py-1.5 rounded-full bg-white/95 backdrop-blur-xs border border-[#DCE6EA] shadow-[0_12px_28px_-10px_rgba(11,21,37,0.22)] whitespace-nowrap">
                    <span className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-[#16A34A] text-white flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 sm:w-3.5 sm:h-3.5" strokeWidth={2.8} />
                    </span>
                    <span className="text-[10px] sm:text-xs font-semibold text-[#0B1525] tracking-[-0.01em] pr-1">
                      Resolved
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 32 42"
                    className="w-5 h-7 sm:w-7 sm:h-9 drop-shadow-[0_6px_12px_rgba(255,101,0,0.38)]"
                    aria-hidden="true"
                  >
                    <path
                      d="M16 1C7.716 1 1 7.716 1 16c0 10.6 15 24.5 15 24.5S31 26.6 31 16C31 7.716 24.284 1 16 1z"
                      fill="#FF6500"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                    />
                    <circle cx="16" cy="16" r="5.5" fill="#FFFFFF" />
                  </svg>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Minimal Editorial Language Strip */}
      <div className="relative z-20 w-full max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-14 xl:pl-24 xl:pr-14 pb-6 sm:pb-8 pt-2">
        <div
          className={`flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-7 ${styles.reveal} ${styles.delay6}`}
        >
          <span className="text-[10px] sm:text-[11px] font-medium uppercase tracking-[0.24em] text-[#475569] shrink-0">
            One city. Many languages.
          </span>

          <span
            aria-hidden="true"
            className={`hidden sm:block h-px flex-1 bg-[#B8C9D0]/85 ${styles.dividerExpand}`}
          />

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-[13px] font-medium text-[#0B1525] tracking-[0.02em] shrink-0">
            <span>हिन्दी</span>
            <span className="text-[#B8C9D0]" aria-hidden="true">/</span>
            <span>मराठी</span>
            <span className="text-[#B8C9D0]" aria-hidden="true">/</span>
            <span>English</span>
            <span className="text-[#B8C9D0]" aria-hidden="true">/</span>
            <span>বাংলা</span>
            <span className="text-[#B8C9D0]" aria-hidden="true">/</span>
            <span className="text-[#FF6500] font-semibold">+ more</span>
          </div>
        </div>
      </div>
    </section>
  );
}
