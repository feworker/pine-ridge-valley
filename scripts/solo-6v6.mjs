// Deterministic solo-battle rules layered over the immutable original page.
// Every replacement targets exactly one source occurrence so upstream changes
// fail the build instead of silently producing a partial 6v6 roster.

function replaceOnce(html, from, to, label) {
  const occurrences = html.split(from).length - 1;
  if (occurrences !== 1)
    throw new Error(`6v6 patch "${label}" expected exactly one match, got ${occurrences}`);
  return html.replace(from, to);
}

const spawnRows = [
  [
    '  [[0,197,0.04],[0,-196,3.1416],[-38,203,-0.1851],[32,-187,2.9721],[38,199,0.1887],[-32,-187,-2.9721]],',
    '  [[0,197,0.04],[0,-196,3.1416],[-38,203,-0.1851],[32,-187,2.9721],[38,199,0.1887],[-32,-187,-2.9721],[-68,180,-0.3612],[-76,-200,-2.7784],[80,180,0.4182],[80,-200,2.7611],[11.9073,148.5235,0.08],[-11.9073,-148.5235,-3.0616]],',
  ],
  [
    '  [[-2,198,0.09],[-2,-204,-3.1318],[-18,167,-0.1074],[32,-187,2.9721],[44,185,0.2335],[-30,-189,-2.9842]],',
    '  [[-2,198,0.09],[-2,-204,-3.1318],[-18,167,-0.1074],[32,-187,2.9721],[44,185,0.2335],[-30,-189,-2.9842],[-64,184,-0.3347],[-76,-196,-2.7717],[96,180,0.49],[76,-196,2.7717],[-10.5614,150.6302,-0.07],[10.5614,-150.6302,3.0716]],',
  ],
  [
    '  [[0,199,0.04],[0,-196,3.1416],[-42,183,-0.2256],[32,-187,2.9721],[36,201,0.1772],[-34,-187,-2.9617]],',
    '  [[0,199,0.04],[0,-196,3.1416],[-42,183,-0.2256],[32,-187,2.9721],[36,201,0.1772],[-34,-187,-2.9617],[-80,208,-0.3672],[-76,-204,-2.785],[84,200,0.3976],[76,-176,2.734],[16.6863,151.0813,0.11],[-16.6863,-151.0813,-3.0316]],',
  ],
  [
    '  [[1,194,0.19],[0,-196,3.1416],[-32,187,-0.1695],[32,-187,2.9721],[32,189,0.1677],[-32,-187,-2.9721]],',
    '  [[1,194,0.19],[0,-196,3.1416],[-32,187,-0.1695],[32,-187,2.9721],[32,189,0.1677],[-32,-187,-2.9721],[-76,200,-0.3631],[-76,-200,-2.7784],[68,216,0.305],[76,-200,2.7784],[33.7407,144.1026,0.23],[-33.7407,-144.1026,-2.9116]],',
  ],
  [
    '  [[3,195,0.12],[0,-196,3.1416],[-48,205,-0.23],[32,-187,2.9721],[18,193,0.093],[-32,-187,-2.9721]],',
    '  [[3,195,0.12],[0,-196,3.1416],[-48,205,-0.23],[32,-187,2.9721],[18,193,0.093],[-32,-187,-2.9721],[-88,184,-0.4461],[-76,-200,-2.7784],[72,204,0.3393],[76,-200,2.7784],[-23.8977,148.0841,-0.16],[23.8977,-148.0841,2.9816]],',
  ],
  [
    '  [[0,197,0.015],[0,-196,3.1416],[-34,185,-0.1818],[32,-187,2.9721],[34,187,0.1799],[-32,-187,-2.9721]],',
    '  [[0,197,0.015],[0,-196,3.1416],[-34,185,-0.1818],[32,-187,2.9721],[34,187,0.1799],[-32,-187,-2.9721],[-80,196,-0.3875],[-80,-192,-2.7468],[84,200,0.3976],[64,-232,2.8724],[2.5669,150.9782,0.017],[-2.5669,-150.9782,-3.1246]],',
  ],
];

export function patchSolo6v6(source) {
  let html = source;
  for (let map = 0; map < spawnRows.length; map++) {
    const [from, to] = spawnRows[map];
    html = replaceOnce(html, from, to, `spawn row ${map}`);
  }

  html = replaceOnce(html, 'const spawns=spawnRing(6);', 'const spawns=spawnRing(12);', 'local spawn and tag slots');
  html = replaceOnce(html, `function soloRoster(spec){
  const support=spec.kind===0?[1,2]:spec.kind===2?[0,1]:[0,2];
  const line=Math.floor(spec.num/4);
  const kinds=[spec.kind,...support];
  return Array.from({length:6},(_,i)=>({`, `function soloRoster(spec){
  const support=spec.kind===0?[1,2]:spec.kind===2?[0,1]:[0,2];
  const line=Math.floor(spec.num/4);
  const kinds=[spec.kind,...support,spec.kind,...support];
  return Array.from({length:12},(_,i)=>({`, 'solo roster');

  const copy = [
    ['title="3 对 3 团队歼灭 · 与两名电脑车长并肩作战"', 'title="6 对 6 团队歼灭 · 与五名电脑车长并肩作战"', 'garage button title'],
    ['<p>单人 3 对 3，驾驶或开火后开始计时。</p>', '<p>单人 6 对 6，驾驶或开火后开始计时。</p>', 'briefing copy'],
    ['单人 3 对 3，联机房间自动分队', '单人 6 对 6，联机房间自动分队', 'help copy'],
    [":' · 3 对 3'", ":' · 6 对 6'", 'battle mode label'],
    ['<div id="ours">3</div>', '<div id="ours">6</div>', 'initial allied count'],
    ['<div id="theirs">3</div>', '<div id="theirs">6</div>', 'initial enemy count'],
  ];
  for (const [from, to, label] of copy) html = replaceOnce(html, from, to, label);
  return html;
}
