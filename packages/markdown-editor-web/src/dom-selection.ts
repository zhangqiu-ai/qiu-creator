const CONTENT = 'img, video, audio, hr, [data-lexical-decorator]';

/** Whether `range` holds any of `block`'s own content: text, a picture, a divider… */
function holdsContent(range: Range, block: Element): boolean {
  const part = range.cloneRange();
  if (!block.contains(range.startContainer)) part.setStart(block, 0);
  if (!block.contains(range.endContainer)) part.setEndAfter(block);
  const picked = part.cloneContents();
  return picked.textContent.trim() !== '' || picked.querySelector(CONTENT) !== null;
}

/**
 * The first and last of `root`'s children a DOM selection really covers. A triple click ends
 * at offset 0 of the next block, and a drag can start at the very end of the one before:
 * neither block has anything selected, so neither counts. A caret is in its own block.
 */
export function selectedBlocks(root: Element, range: Range): [Element, Element] | null {
  const top = (node: Node): Element | null => {
    let n: Node | null = node;
    while (n !== null && n.parentNode !== root) n = n.parentNode;
    return n instanceof Element ? n : null;
  };
  const wide = !range.collapsed;
  const first =
    wide && range.startContainer === root
      ? (root.children[range.startOffset] ?? null)
      : top(range.startContainer);
  const last =
    wide && range.endContainer === root
      ? (root.children[range.endOffset - 1] ?? null)
      : top(range.endContainer);
  if (first === null || last === null) return null;
  let a = first;
  while (a !== last && !holdsContent(range, a) && a.nextElementSibling !== null)
    a = a.nextElementSibling;
  let b = last;
  while (b !== a && !holdsContent(range, b) && b.previousElementSibling !== null)
    b = b.previousElementSibling;
  // Only the break between two blocks is selected: as a caret at its start.
  return a === b && !holdsContent(range, a) ? [first, first] : [a, b];
}
