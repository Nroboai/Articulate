export function Landscape() {
    return <svg className="landscape" viewBox="0 0 550 350" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
 <defs><linearGradient id="sky" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#f0f4de"/><stop offset="1" stopColor="#c6e0cb"/></linearGradient><linearGradient id="disk" x1="0" y1="0" x2=".3" y2="1"><stop stopColor="#ffdf86"/><stop offset="1" stopColor="#ffc16d"/></linearGradient>
 <filter id="texture"><feTurbulence type="fractalNoise" baseFrequency=".54" numOctaves="3" stitchTiles="stitch"/></filter></defs>
 <path fill="url(#sky)" d="M0 0H550V350H0z"/><circle cx="338" cy="136" r="84" fill="url(#disk)"/>
 <path d="M0 220Q60 170 120 199T250 207C355 183 429 65 550 118V350H0" fill="#a4c9aa"/>
 <path d="M0 260 Q80 214 177 226 C310 238 380 141 550 137V350H0" fill="#7bb49c"/>
 <path d="M0 295C159 251 178 158 340 223 S480 257 550 192V350H0" fill="#51947e"/>
 <path d="M0 324C236 329 256 242 360 242S456 201 550 184V350H0" fill="#256b5a"/>
 <path d="M0 364Q178 317 317 296 T550 222V350H0" fill="#124a3d"/>
 {Array.from({ length: 20 }, (_, i) => <path key={i} d={'M60 ' + (323 + i * 5) + ' C200 ' + (356 + i * 5) + ' 402 ' + (286 + i * 3) + ' 550 ' + (215 + i * 7)} stroke="#cce7b7" opacity=".34" strokeWidth=".8" fill="none"/>)}
 {[[191, 99, 1], [220, 78, .68], [239, 106, .5]].map(([x, y, s]) => <path key={x} d="M-10 -4 Q-4 -5 0 1Q5 -6 12 -6" fill="none" stroke="#255243" strokeWidth="2.4" strokeLinecap="round" transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}/>)}
 <path filter="url(#texture)" opacity=".115" d="M0 0H550V350H0z"/>
 </svg>;
}
export function Motif({ i }: {
    i: number;
}) {
    return <svg width="54" height="54" viewBox="0 0 54 54" aria-hidden="true" style={{ background: ['#e8e9ff', '#ffe4cf', '#ddf1d8'][i], borderRadius: 15 }}><g stroke={['#6558a4', '#a64c1d', '#2a6549'][i]} fill="none" strokeWidth="1.6">{Array.from({ length: 6 }, (_, j) => i === 0 ? <ellipse key={j} cx={19 + j * 3.2} cy="27" rx="8.5" ry={10 + Math.sin(j * .62) * 6}/> : i === 1 ? <path key={j} d={'M11 ' + (23 + j * 4) + ' L24 ' + (12 + j * 4) + ' L43 ' + (18 + j * 4)}/> : <ellipse key={j} cx="27" cy="27" rx="16" ry="7" transform={'rotate(' + j * 30 + ' 27 27)'}/>)}</g></svg>;
}
