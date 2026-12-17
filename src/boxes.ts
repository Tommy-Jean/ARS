// Which explanation box the drawing goes to. Box 1 is the main explanation; ZOOM opens a
// separate box for a sub-concept (up to 3 boxes), BACK returns to the box it came from.
export type BoxAction = { box: 1 | 2 | 3; reset?: string };

export class BoxRouter {
  private stack: (1 | 2 | 3)[] = [1];

  get current(): 1 | 2 | 3 {
    return this.stack[this.stack.length - 1];
  }

  start(title: string): BoxAction {
    this.stack = [1];
    return { box: 1, reset: title };
  }

  page(title: string): BoxAction {
    return { box: this.current, reset: title };
  }

  zoom(title: string): BoxAction {
    if (this.stack.length < 3) this.stack.push((this.stack.length + 1) as 2 | 3);
    return { box: this.current, reset: title };
  }

  back(): BoxAction {
    if (this.stack.length > 1) this.stack.pop();
    return { box: this.current };
  }
}
