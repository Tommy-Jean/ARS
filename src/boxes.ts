// Which explanation box the drawing goes to. Box 1 is the main explanation; ZOOM opens a
// separate box for a sub-concept (up to 3 boxes), BACK returns to the box it came from.
// The router also remembers what each box is showing, so a follow-up question can KEEP
// the drawings and add to them instead of starting over.
export type Box = 1 | 2 | 3;
export type BoxAction = { box: Box; reset?: string };

export class BoxRouter {
  private stack: Box[] = [1];
  private titles: Record<Box, string | null> = { 1: null, 2: null, 3: null };

  get current(): Box {
    return this.stack[this.stack.length - 1];
  }

  /** A new topic: box 1, wiped. */
  start(title: string): BoxAction {
    this.stack = [1];
    this.titles = { 1: title, 2: null, 3: null };
    return { box: 1, reset: title };
  }

  /** A follow-up: stay on the current box (reopening it if it was closed), nothing wiped. */
  keep(): BoxAction {
    if (this.titles[this.current] === null) this.titles[this.current] = "…";
    return { box: this.current };
  }

  page(title: string): BoxAction {
    this.titles[this.current] = title;
    return { box: this.current, reset: title };
  }

  zoom(title: string): BoxAction {
    const existing = ([1, 2, 3] as Box[]).find(b => this.titles[b]?.trim().toLowerCase() === title.trim().toLowerCase());
    if (existing) return this.focus(existing) ?? { box: this.current };
    const free = ([2, 3] as Box[]).find(b => this.titles[b] === null);
    if (free) this.stack.push(free);
    else if (this.stack.length < 3) this.stack.push(([2, 3] as Box[]).find(b => !this.stack.includes(b))!);
    this.titles[this.current] = title;
    return { box: this.current, reset: title };
  }

  /** The quiz card: always window 3 (the bottom of the right-hand column), so the drawing and the 3D model stay visible. */
  quiz(): BoxAction {
    const reuse = this.titles[3] === "Quiz";
    this.titles[3] = "Quiz";
    this.stack = [...this.stack.filter((b) => b !== 3), 3];
    return reuse ? { box: 3 } : { box: 3, reset: "Quiz" };
  }

  /** Window 2, the 3D model: set up beside the current window without moving to it. */
  side(title: string): BoxAction {
    this.titles[2] = title;
    return { box: 2, reset: title };
  }

  focus(box: Box): BoxAction | null {
    if (this.titles[box] === null) return null;
    const i = this.stack.indexOf(box);
    this.stack = i >= 0 ? this.stack.slice(0, i + 1) : [...this.stack, box];
    return { box };
  }

  slots(): { box: Box; title: string; active: boolean }[] {
    return ([1, 2, 3] as Box[]).flatMap(box => this.titles[box] === null ? [] : [{box, title: this.titles[box]!, active: box === this.current}]);
  }

  back(): BoxAction {
    if (this.stack.length > 1) this.stack.pop();
    return { box: this.current };
  }

  /** The model named what the current box shows. */
  setTitle(t: string): void {
    this.titles[this.current] = t;
  }

  /** A box was closed (closing box 1 closes the whole explanation). */
  closed(box: Box): void {
    if (box === 1) {
      this.stack = [1];
      this.titles = { 1: null, 2: null, 3: null };
      return;
    }
    this.titles[box] = null;
    this.stack = this.stack.filter((b) => b !== box);
  }

  /** Titles of the boxes on screen, box 1 first. Empty when nothing is showing. */
  onScreen(): string[] {
    if (this.titles[1] === null) return [];
    return ([1, 2, 3] as Box[]).map((b) => this.titles[b]).filter((t): t is string => t !== null);
  }
}
