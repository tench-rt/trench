// File type, compact glyph, accent and the comment style used by the line painter.
const languages = new Map();
function language(keys, name, glyph, color, comments = '//') {
  for (const key of keys.split(' ')) languages.set(key, {name, glyph, color, comments});
}

language('rs', 'Rust', 'rs', '#f1986b');
language('c h', 'C', 'C', '#8cacf2');
language('cpp cc cxx hpp hxx hh', 'C++', 'C++', '#7aa9ff');
language('cs', 'C#', 'C#', '#c5a1ff');
language('go', 'Go', 'go', '#62d8ef');
language('zig', 'Zig', 'Z', '#efaa54');
language('swift', 'Swift', 'sw', '#ff9778');
language('java', 'Java', 'J', '#ed8670');
language('kt kts', 'Kotlin', 'Kt', '#bc9ffc');
language('js cjs mjs jsx', 'JavaScript', 'JS', '#edd26f');
language('ts tsx cts mts', 'TypeScript', 'TS', '#71bafe');
language('vue', 'Vue', 'V', '#73cd9d');
language('dart', 'Dart', 'D', '#67d5f5');
language('py pyw pyi', 'Python', 'py', '#f3cd71', '#');
language('php', 'PHP', 'php', '#a8a2f6');
language('rb', 'Ruby', 'rb', '#ef7d8b', '#');
language('lua', 'Lua', 'Lu', '#8e9df7', '--');
language('scala', 'Scala', 'Sc', '#e77b76');
language('html htm xhtml xml svg', 'Markup', '<>', '#f09971', '<!--');
language('css less scss sass', 'CSS', '#', '#85b3f4', '/*');
language('json jsonc jsonl', 'JSON', '{}', '#e3bc66');
language('ini cfg conf', 'Config', 'sliders', '#c49cea', '#');
language('toml', 'TOML', 'sliders', '#c49cea', '#');
language('yml yaml', 'YAML', 'Y', '#f48e91', '#');
language('sql', 'SQL', 'db', '#90cedc', '--');
language('md mdx markdown', 'Markdown', 'M↓', '#8ab9f9', '');
language('sh zsh bash fish ps1 bat cmd', 'Shell', '>_', '#7cd09a', '#');
language('lock', 'Lockfile', 'lock', '#a8b1c2', '#');
language('dockerfile', 'Dockerfile', 'D', '#86b9ff', '#');
language('makefile cmake', 'Make', 'mk', '#c5c58a', '#');
language('gitignore gitattributes gitmodules', 'Git', 'git', '#e8957b', '#');
language('png apng jpg jpeg jfif webp gif ico bmp avif', 'Image', 'image', '#81cba5', '');
language('ttf otf woff woff2', 'Font', 'Aa', '#edb9f4', '');
language('txt', 'Text', 'text', '#b6bfca', '');
language('tess', 'TESSERACT', 'cube', '#77e5d6', '');

const glyphs = {
  sliders: 'M6 9h11M6 13h11M6 17h11M9 8v2m5 2v2m-4 2v2',
  lock: 'M7 12h9v6H7zM9 12V9a2.5 2.5 0 0 1 5 0v3',
  image: 'M6 17l4-5 3 3 2-2 2 3M8 9h1',
  text: 'M7 10h8M7 13h9M7 16h6',
  cube: 'M6 9h8v8H6zM9 7h8v8H9zM6 9l3-2m5 2 3-2m-3 10 3-2M6 17l3-2'
};

function fileType(path) {
  const name = path.split('/').pop().toLowerCase();
  const ext = name.split('.').pop();
  return {...(languages.get(ext) || languages.get('txt')), ext};
}

function fileIcon(type) {
  const {name, glyph, color} = type;
  const inner = glyphs[glyph]
    ? '<path d="' + glyphs[glyph] + '" stroke-width="1.45"/>'
    : '<text x="11.5" y="16.5" font-size="' + (glyph.length > 2 ? 8 : 10) + '">' + escapeHtml(glyph) + '</text>';
  return '<svg class="file-icon" style="color:' + color + '" viewBox="0 0 23 23" aria-hidden="true">'
    + '<title>' + name + '</title><path d="M5 1.5h9L20 7v12.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-16a2 2 0 0 1 2-2z"/>'
    + '<path d="M14 2v5h5"/>' + inner + '</svg>';
}
