/**
 * A portrait for each person in the demo household, drawn here as flat SVG and
 * saved where every app looks for a person's picture: img/users/<id>.
 *
 * Each is our own drawing of the character as first published: Mickey from
 * Steamboat Willie (1928), Popeye and Olive Oyl from the 1929 comic strip,
 * Winnie the Pooh as a plain teddy bear (1926), Dorothy from the 1900 book,
 * and the older Sherlock Holmes and Robin Hood.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PEOPLE } from './household/people.mjs';

const INK = '#221f29';
const SKIN = '#f2c29b';
const SHADE = '#dc9f77';

const dot = (x, y, r = 6, fill = INK) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const oval = (x, y, rx, ry, fill, extra = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" ${extra}/>`;
const shape = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
const line = (d, width = 5, color = INK) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

const DRAWINGS = {
  // Olive Oyl: a very long neck, a tight black bun, a red blouse.
  [PEOPLE.keeper]: ['Olive Oyl', '#f3c548', [
    shape('M58 256 C60 222 92 210 128 210 C164 210 196 222 198 256Z', '#c93a32'),
    shape('M115 132 H141 V214 Q128 226 115 214Z', SHADE),
    shape('M100 208 Q128 196 156 208 L148 226 Q128 214 108 226Z', '#fff8ea'),
    dot(182, 106, 22), shape('M150 84 L176 94 L170 118 L150 112Z', INK),
    oval(126, 92, 40, 54, SKIN),
    shape('M84 98 C78 44 104 28 128 28 C156 28 176 48 167 104 C162 84 152 66 127 52 C104 64 92 78 84 98Z', INK),
    dot(110, 92, 6.5), dot(140, 92, 6.5),
    line('M102 79 Q110 73 117 78 M133 78 Q140 73 148 79', 4),
    oval(125, 108, 8, 11, SHADE),
    line('M108 126 Q125 138 142 126', 5, '#a8322c'),
  ]],
  // Popeye: one eye shut, a chin like a ship's bow, a cap and a corncob pipe.
  [PEOPLE.rider]: ['Popeye', '#4f93c4', [
    shape('M34 256 C36 214 74 200 128 200 C182 200 220 214 222 256Z', INK),
    shape('M86 200 L128 240 L170 200 L156 190 H100Z', '#c93a32'),
    shape('M98 176 H158 V204 L128 228 L98 204Z', SHADE),
    dot(62, 116, 15, SHADE), dot(190, 116, 15, SHADE),
    shape('M68 74 H184 C188 104 184 122 190 142 C200 184 170 206 128 206 C86 206 56 184 66 142 C72 122 64 104 68 74Z', SKIN),
    shape('M70 150 C84 134 104 146 128 146 C152 146 172 134 186 150 C190 184 162 198 128 198 C94 198 66 184 70 150Z', '#f8d3b2'),
    shape('M58 58 C54 22 92 14 128 14 C164 14 202 22 198 58 C184 70 72 70 58 58Z', '#fffaf0'),
    shape('M62 56 H194 L190 82 C160 74 96 74 66 82Z', '#23415f'),
    line('M82 104 Q95 112 108 104', 6), line('M80 94 L108 98', 5),
    oval(154, 104, 12, 13, '#fff'), dot(152, 106, 6), line('M140 88 Q156 80 170 90', 5),
    oval(126, 126, 15, 13, SHADE),
    line('M96 160 Q124 172 156 156', 6),
    line('M156 158 L204 146', 8, '#8a5a2b'),
    shape('M194 112 H226 L222 152 Q210 158 198 152Z', '#e0ab4c'),
    line('M196 126 H224 M197 139 H223', 3, '#a8742a'),
  ]],
  // Robin Hood: a pointed green cap with a long red feather, and a hood on his shoulders.
  [PEOPLE.giver]: ['Robin Hood', '#e9a662', [
    shape('M44 256 C46 216 82 202 128 202 C174 202 210 216 212 256Z', '#2f6b3c'),
    shape('M68 214 C88 182 168 182 188 214 L128 248Z', '#4c9152'),
    shape('M112 172 H144 V206 Q128 220 112 206Z', SHADE),
    shape('M74 96 C70 152 84 158 88 164 L168 164 C174 156 186 150 182 96Z', '#8b4d22'),
    shape('M84 100 H172 C176 150 156 186 128 186 C100 186 80 150 84 100Z', SKIN),
    shape('M84 98 C98 124 118 116 132 100 C146 118 162 116 172 100 V86 H84Z', '#8b4d22'),
    shape('M36 104 C64 84 92 88 122 86 C160 82 184 66 190 30 C150 22 98 34 78 74 C62 82 46 90 36 104 L120 108 L186 92 L190 30Z', '#3f8347'),
    shape('M36 104 C74 84 142 104 198 82 C202 92 200 100 194 106 C146 124 92 98 36 104Z', '#24552f'),
    shape('M150 88 C164 40 196 14 236 12 C230 52 200 84 160 96Z', '#cf3b32'), line('M156 90 Q184 48 224 22', 4, '#fbe3cf'),
    dot(110, 134, 7), dot(147, 134, 7), oval(128, 148, 7, 6, SHADE),
    line('M108 162 Q130 176 150 158', 5),
  ]],
  // Mickey, 1928: black and white, two round ears, plain oval eyes, a small cap.
  [PEOPLE.saver]: ['Mickey Mouse', '#e8705f', [
    shape('M76 256 C80 222 100 196 128 196 C156 196 176 222 180 256Z', INK),
    dot(50, 76, 42), dot(206, 76, 42), dot(128, 134, 75), oval(128, 74, 46, 16, INK),
    shape('M128 116 C118 82 74 86 76 130 C54 138 52 170 74 184 C92 204 164 204 182 184 C204 170 202 138 180 130 C182 86 138 82 128 116Z', '#fffaf2'),
    oval(107, 122, 9, 20, INK), oval(149, 122, 9, 20, INK),
    oval(128, 151, 18, 12, INK),
    line('M78 158 Q92 180 128 180 Q164 180 178 158', 5), shape('M106 178 Q128 182 150 178 Q146 195 128 195 Q110 195 106 178Z', INK),
    shape('M92 54 C88 22 112 14 132 16 C156 18 168 30 164 54 C146 62 110 62 92 54Z', '#d9d5cd'),
    shape('M88 46 C110 56 146 56 168 46 L172 64 C146 76 108 76 84 64Z', '#77727c'),
  ]],
  // Winnie the Pooh: a plain stuffed bear, seams showing, with a honey jar.
  [PEOPLE.littlest]: ['Winnie the Pooh', '#8cc6d6', [
    shape('M42 256 C44 200 80 176 128 176 C176 176 212 200 214 256Z', '#c98a3f'),
    dot(66, 58, 29, '#c98a3f'), dot(190, 58, 29, '#c98a3f'), dot(66, 60, 15, '#a56b2b'), dot(190, 60, 15, '#a56b2b'),
    oval(128, 114, 80, 76, '#dba052'),
    `<path d="M128 40 V96" fill="none" stroke="#a56b2b" stroke-width="4" stroke-dasharray="9 7"/>`,
    oval(128, 140, 40, 32, '#f3d29b'),
    dot(94, 104, 8), dot(162, 104, 8),
    shape('M112 124 Q128 116 144 124 Q140 142 128 142 Q116 142 112 124Z', INK),
    line('M128 142 V152 M108 152 Q118 164 128 152 Q138 164 148 152', 5),
    shape('M94 206 H162 C172 224 170 244 164 256 H92 C86 244 84 224 94 206Z', '#f6efe0'),
    shape('M88 198 H168 V212 C160 214 160 232 152 232 C144 232 146 216 136 216 C126 216 128 226 120 226 C112 226 112 214 88 212Z', '#f0a81e'),
    oval(80, 234, 20, 17, '#dba052'), oval(176, 234, 20, 17, '#dba052'),
  ]],
  // Sherlock Holmes: a deerstalker, a long face, a caped coat and a magnifying glass.
  [PEOPLE.detective]: ['Sherlock Holmes', '#8d7bb0', [
    shape('M34 256 C38 214 76 198 128 198 C180 198 218 214 222 256Z', '#6e5a43'),
    shape('M76 204 L128 250 L180 204 L164 186 H92Z', '#54432f'), shape('M108 200 L128 236 L148 200Z', '#fffaf0'),
    shape('M112 172 H144 V204 L128 220 L112 204Z', SHADE),
    shape('M82 84 H174 C176 136 160 194 128 196 C96 194 80 136 82 84Z', SKIN),
    shape('M80 88 H96 L90 134 Q82 118 80 88Z', INK), shape('M176 88 H160 L166 134 Q174 118 176 88Z', INK),
    shape('M66 88 C62 34 96 22 128 22 C160 22 194 34 190 88Z', '#a98457'),
    line('M128 24 V84 M96 32 Q86 56 88 84 M160 32 Q170 56 168 84 M72 56 H184', 4, '#7b5c38'),
    shape('M64 78 C52 88 44 102 44 116 C70 100 100 96 128 96 C156 96 186 100 212 116 C212 102 204 88 192 78 C170 86 86 86 64 78Z', '#7b5c38'),
    shape('M128 26 L104 10 V34Z M128 26 L152 10 V34Z', '#54432f'),
    line('M98 116 L118 120 M158 116 L138 120', 6), dot(110, 130, 6),
    shape('M128 118 L140 156 L122 156Z', SHADE), line('M112 174 H142', 5),
    line('M180 170 L206 226', 12, '#54432f'),
    `<circle cx="164" cy="134" r="33" fill="#dff1f4" fill-opacity=".75" stroke="#e2b04a" stroke-width="9"/>`,
    oval(162, 134, 17, 13, '#fff'), dot(160, 135, 8),
  ]],
  // Dorothy Gale: two braids, blue and white gingham, a pink sunbonnet.
  [PEOPLE.visitor]: ['Dorothy Gale', '#5aa777', [
    dot(128, 104, 92, '#f0a3ad'), dot(128, 104, 76, '#d97f8c'),
    `<defs><pattern id="gingham" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#fff"/><path d="M0 0H12V24H0Z M0 0H24V12H0Z" fill="#3f78c0" fill-opacity=".5"/></pattern></defs>`,
    shape('M44 256 C46 216 84 204 128 204 C172 204 210 216 212 256Z', 'url(#gingham)'),
    shape('M112 172 H144 V206 Q128 220 112 206Z', SHADE),
    shape('M94 204 Q128 226 162 204 L170 220 Q128 244 86 220Z', '#fffaf0'),
    shape('M66 110 C60 58 94 40 128 40 C162 40 196 58 190 110 L180 142 H76Z', '#7a4524'),
    oval(128, 118, 50, 60, SKIN),
    shape('M76 116 C76 66 104 52 128 52 C152 52 180 66 180 116 C164 104 142 92 128 66 C114 92 92 104 76 116Z', '#7a4524'),
    ...[66, 190].flatMap((x) => [oval(x, 142, 15, 17, '#7a4524'), oval(x, 166, 14, 16, '#8f5530'), oval(x, 189, 13, 15, '#7a4524'),
      shape(`M${x - 13} 198 H${x + 13} L${x + 9} 208 H${x - 9}Z`, '#3f78c0'), shape(`M${x - 9} 208 H${x + 9} L${x} 232Z`, '#8f5530')]),
    dot(108, 124, 7), dot(148, 124, 7), oval(128, 140, 6, 5, SHADE),
    oval(98, 144, 9, 6, '#ef9f86'), oval(158, 144, 9, 6, '#ef9f86'),
    line('M112 156 Q128 168 144 156', 5, '#a8322c'),
  ]],
};

const svgOf = ([name, background, parts]) => `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" role="img"><title>${name}</title>
<rect width="256" height="256" fill="${background}"/>
${parts.join('\n')}
</svg>
`;

/** The portrait of each person this file can draw, as SVG text by user id. */
export const portraits = Object.fromEntries(Object.entries(DRAWINGS).map(([id, drawing]) => [id, svgOf(drawing)]));

/** Gives each person without a picture their portrait; a picture already there is kept. */
export async function seedPortraits({ mediaDir, users, dryRun = false }) {
  const drawn = users.filter(({ id }) => portraits[id]);
  if (!mediaDir) return { portraits: 0 };
  if (dryRun) return { portraits: drawn.length };
  const folder = path.join(mediaDir, 'img', 'users');
  fs.mkdirSync(folder, { recursive: true });
  const taken = new Set(fs.readdirSync(folder).map((file) => path.parse(file).name));
  for (const { id } of drawn) if (!taken.has(id)) fs.writeFileSync(path.join(folder, `${id}.svg`), portraits[id]);
  return { portraits: drawn.length };
}
