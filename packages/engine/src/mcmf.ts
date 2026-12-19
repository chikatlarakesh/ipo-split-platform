/** Minimal min-cost max-flow (successive shortest paths with SPFA). Handles negative edge costs (no negative cycles). */
export class MinCostFlow {
  private readonly head: number[][];
  private readonly to: number[] = [];
  private readonly cap: number[] = [];
  private readonly cost: number[] = [];

  constructor(private readonly n: number) {
    this.head = Array.from({ length: n }, () => []);
  }

  /** Returns the edge id; use flowOn(id) afterwards. */
  addEdge(u: number, v: number, cap: number, cost: number): number {
    const id = this.to.length;
    this.to.push(v);
    this.cap.push(cap);
    this.cost.push(cost);
    this.head[u].push(id);
    this.to.push(u);
    this.cap.push(0);
    this.cost.push(-cost);
    this.head[v].push(id + 1);
    return id;
  }

  flowOn(edgeId: number): number {
    return this.cap[edgeId ^ 1];
  }

  run(s: number, t: number): { flow: number; cost: number } {
    let flow = 0;
    let total = 0;
    for (;;) {
      const dist = new Array<number>(this.n).fill(Infinity);
      const inQ = new Array<boolean>(this.n).fill(false);
      const prevE = new Array<number>(this.n).fill(-1);
      dist[s] = 0;
      const queue: number[] = [s];
      inQ[s] = true;
      for (let qi = 0; qi < queue.length; qi++) {
        const u = queue[qi];
        inQ[u] = false;
        for (const e of this.head[u]) {
          if (this.cap[e] <= 0) continue;
          const v = this.to[e];
          const nd = dist[u] + this.cost[e];
          if (nd < dist[v]) {
            dist[v] = nd;
            prevE[v] = e;
            if (!inQ[v]) {
              inQ[v] = true;
              queue.push(v);
            }
          }
        }
      }
      if (dist[t] === Infinity) break;
      let f = Infinity;
      for (let v = t; v !== s; v = this.to[prevE[v] ^ 1]) f = Math.min(f, this.cap[prevE[v]]);
      for (let v = t; v !== s; v = this.to[prevE[v] ^ 1]) {
        this.cap[prevE[v]] -= f;
        this.cap[prevE[v] ^ 1] += f;
      }
      flow += f;
      total += f * dist[t];
    }
    return { flow, cost: total };
  }
}
