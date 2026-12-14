// The DM list SDQL2's parse trees are made of: items in order, any of which (lists included) can carry an associated value
// (node["select"] = ..., node[assignment_list] = ...). Indexes are 1-based, as in DM

export class DMList {
  readonly items: unknown[];
  private readonly assoc = new Map<unknown, unknown>();

  constructor(items: unknown[] = []) {
    this.items = items;
  }

  get len(): number {
    return this.items.length;
  }

  /** L[i], 1-based; null past the end */
  at(i: number): unknown {
    return i >= 1 && i <= this.items.length ? this.items[i - 1] : null;
  }

  /** L += x for a single item, and L[++L.len] = x */
  push(x: unknown) {
    this.items.push(x);
  }

  /** L[key] = value: the key is added if it isn't in the list */
  set(key: unknown, value: unknown) {
    if (!this.items.includes(key)) this.items.push(key);
    this.assoc.set(key, value);
  }

  /** L[key]: the value associated with an item, or null */
  get(key: unknown): unknown {
    return this.assoc.has(key) ? this.assoc.get(key) : null;
  }

  /** key in L */
  has(key: unknown): boolean {
    return this.items.includes(key);
  }

  /** L.Copy(start, end) */
  copy(start: number, end: number): DMList {
    return new DMList(this.items.slice(start - 1, end - 1));
  }
}

/** A type path in a parse tree (text2path), told apart from a variable name */
export class SdqlPath {
  constructor(readonly path: string) {}
  toString() {
    return this.path;
  }
}
