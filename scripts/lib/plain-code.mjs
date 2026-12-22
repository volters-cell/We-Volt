/* The site's own code, without the notes that explain it.
 *
 * The scripts and the stylesheet are written to be read, and two fifths of what
 * a phone downloaded before it could show anything was the explanation. The
 * repository keeps every word of it. The published copy leaves it out, and is
 * the same code otherwise: no name is shortened, no line is joined to another.
 *
 * Anything here that is not sure of what it is looking at hands the file back
 * as it was. A page that loads a little slower is better than one that does
 * not work.
 */
import vm from 'node:vm';

/* A script. Only whole lines go: a note that shares its line with code stays.
   So nothing here has to decide whether two slashes are a note, a web address
   or half of a regular expression — a line cannot begin inside a string, except
   between backticks or after a backslash, and a script that has either is left
   alone. */
export function scriptWithoutNotes(source) {
  const kept = [];
  let inside = false;                 // part of the way through a longer note
  for (const line of source.split('\n')) {
    let rest = line.trim();
    if (inside) {
      const end = rest.indexOf('*/');
      if (end < 0) continue;
      inside = false;
      rest = rest.slice(end + 2).trim();
    }
    while (rest.startsWith('/*')) {
      const end = rest.indexOf('*/', 2);
      inside = end < 0;
      rest = inside ? '' : rest.slice(end + 2).trim();
    }
    if (rest && !rest.startsWith('//')) kept.push(rest);
  }
  const text = kept.join('\n') + '\n';
  if (inside || text.includes('`') || /\\$/m.test(text)) return source;
  try {
    new vm.Script(text);              // read, not run
  } catch (error) {
    return source;
  }
  return text;
}

/* A stylesheet. What stands in quotes, and the inside of url(...), is kept
   whatever it holds. */
export function styleWithoutNotes(source) {
  const text = source.replace(
    /("(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|url\([^)"']*\))|\/\*[\s\S]*?\*\//g,
    (whole, kept) => kept || ' ');
  return text.split('\n').map((line) => line.trim()).filter(Boolean).join('\n') + '\n';
}

/* A page: the notes between its tags, and the ones in the short scripts it
   carries itself. Text whose spacing shows (pre, textarea) is not touched. */
export function pageWithoutNotes(source) {
  return source
    .split(/(<script\b[^>]*>[\s\S]*?<\/script>|<(?:style|pre|textarea)\b[^>]*>[\s\S]*?<\/(?:style|pre|textarea)>)/)
    .map(function (part) {
      const script = /^(<script\b[^>]*>)([\s\S]*)(<\/script>)$/.exec(part);
      if (script) {
        // A script of another type (structured data) is not code.
        if (!script[2].trim() || /\stype=/.test(script[1])) return part;
        return script[1] + '\n' + scriptWithoutNotes(script[2]) + script[3];
      }
      if (/^<(?:style|pre|textarea)\b/.test(part)) return part;
      return part.replace(/<!--[\s\S]*?-->/g, '').replace(/[ \t]*\n\s*\n/g, '\n');
    })
    .join('');
}
