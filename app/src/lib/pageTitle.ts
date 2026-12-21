// A web page's title for its tab: without the site's name tacked on the end ("… - Jira",
// "… | GitHub"), which the tab's site icon already shows. The tooltip keeps the full title.

const SEPARATOR = / (?:-|–|—|\||·) /g;

/** "[ABC-1] Fix it - Jira" → "[ABC-1] Fix it". Left as is when what's after the last separator doesn't look like a site's name. */
export function withoutSiteName(title: string): string {
  let last = -1;
  let sepLength = 0;
  for (const m of title.matchAll(SEPARATOR)) {
    last = m.index ?? -1;
    sepLength = m[0].length;
  }
  if (last < 0) return title;
  const head = title.slice(0, last).trim();
  const tail = title.slice(last + sepLength).trim();
  // A site's name is short (a few words); the part kept has to say something.
  if (!tail || tail.length > 25 || tail.split(/\s+/).length > 3 || head.length < 3) return title;
  return head;
}
