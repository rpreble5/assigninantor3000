/**
 * Min-cost max-flow, successive shortest paths with SPFA (Bellman-Ford queue).
 *
 * Why SPFA rather than Dijkstra with potentials: our costs are negated continuity
 * scores, so edges are routinely negative. The networks we build are small (hundreds
 * of nodes) and acyclic — source -> patient -> intern -> sink — so SPFA is both correct
 * and fast enough, and it saves us the potential-initialisation footgun.
 *
 * Costs are integers on purpose. Continuity scores are scaled to fixed-point before
 * they get here so that "equal" costs really are equal and the result is reproducible
 * rather than dependent on float noise.
 */

export class MinCostFlow {
  private readonly to: number[] = [];
  private readonly cap: number[] = [];
  private readonly cost: number[] = [];
  private readonly initialCap: number[] = [];
  private readonly adj: number[][];

  constructor(private readonly n: number) {
    this.adj = Array.from({ length: n }, () => []);
  }

  /** Returns the index of the forward edge, for reading flow back afterwards. */
  addEdge(u: number, v: number, capacity: number, cost: number): number {
    if (!Number.isInteger(cost)) throw new Error(`Edge cost must be an integer, got ${cost}`);
    const id = this.to.length;

    this.adj[u]!.push(id);
    this.to.push(v);
    this.cap.push(capacity);
    this.initialCap.push(capacity);
    this.cost.push(cost);

    this.adj[v]!.push(id + 1);
    this.to.push(u);
    this.cap.push(0);
    this.initialCap.push(0);
    this.cost.push(-cost);

    return id;
  }

  /** Flow currently pushed along a forward edge. */
  flowOn(edgeId: number): number {
    return this.initialCap[edgeId]! - this.cap[edgeId]!;
  }

  /**
   * Pushes maximum flow from s to t at minimum total cost.
   * Correct in the presence of negative edge costs as long as the graph has no
   * negative cycle, which the layered networks we build never do.
   */
  run(s: number, t: number): { flow: number; cost: number } {
    let totalFlow = 0;
    let totalCost = 0;

    for (;;) {
      const dist = new Array<number>(this.n).fill(Infinity);
      const prevEdge = new Array<number>(this.n).fill(-1);
      const inQueue = new Array<boolean>(this.n).fill(false);

      dist[s] = 0;
      const queue: number[] = [s];
      inQueue[s] = true;

      // SPFA. Deterministic: edges are relaxed in insertion order every time.
      while (queue.length > 0) {
        const u = queue.shift()!;
        inQueue[u] = false;
        for (const e of this.adj[u]!) {
          if (this.cap[e]! <= 0) continue;
          const v = this.to[e]!;
          const next = dist[u]! + this.cost[e]!;
          if (next < dist[v]!) {
            dist[v] = next;
            prevEdge[v] = e;
            if (!inQueue[v]) {
              inQueue[v] = true;
              queue.push(v);
            }
          }
        }
      }

      if (dist[t] === Infinity) break;

      // Bottleneck along the discovered path.
      let push = Infinity;
      for (let v = t; v !== s; v = this.to[prevEdge[v]! ^ 1]!) {
        push = Math.min(push, this.cap[prevEdge[v]!]!);
      }
      for (let v = t; v !== s; v = this.to[prevEdge[v]! ^ 1]!) {
        const e = prevEdge[v]!;
        this.cap[e] = this.cap[e]! - push;
        this.cap[e ^ 1] = this.cap[e ^ 1]! + push;
      }

      totalFlow += push;
      totalCost += push * dist[t]!;
    }

    return { flow: totalFlow, cost: totalCost };
  }
}

/** Continuity scores are floats; the flow network needs integers. */
export const COST_SCALE = 1000;

export function toCost(score: number): number {
  return Math.round(score * COST_SCALE);
}

/**
 * Builds the tiered capacity arcs that make a cap *soft*.
 *
 * Rather than a hard limit, each unit of capacity past `target` costs progressively
 * more. The solver will exceed target when the continuity it buys is worth more than
 * the surcharge, and not otherwise. Because the surcharges are non-decreasing the cost
 * curve stays convex, which is exactly the condition under which min-cost flow finds
 * the true optimum instead of an approximation.
 */
export function addSoftCapacity(
  net: MinCostFlow,
  from: number,
  to: number,
  target: number,
  overageTiers: number[],
  hardMax: number,
): void {
  const free = Math.max(0, Math.min(target, hardMax));
  if (free > 0) net.addEdge(from, to, free, 0);

  let remaining = hardMax - free;
  let tier = 0;
  while (remaining > 0) {
    const surcharge = overageTiers[Math.min(tier, overageTiers.length - 1)] ?? 0;
    net.addEdge(from, to, 1, toCost(surcharge));
    remaining -= 1;
    tier += 1;
  }
}
